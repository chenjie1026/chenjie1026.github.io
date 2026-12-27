# SPDX-License-Identifier: AGPL-3.0-only
"""Train compact action scorers for the public, uniform synthetic constellation."""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parent
torch.set_num_threads(1)
torch.manual_seed(2512)
raw = subprocess.check_output(["node", str(ROOT / "dataset.mjs")])
data = torch.from_numpy(np.frombuffer(raw, dtype=np.float32).copy().reshape(-1, 58))
src, dst = data[:, 0].long(), data[:, 1].long()
M = len(data)
N = max(src.max(), dst.max()).item() + 1
X = data[:, 4:21]
Z = data[:, 22:].reshape(M, 6, 6)
count = data[:, 21]
terminal = X[:, 5]
alive = 1 - terminal
all_ids = torch.arange(M)
# Terminal destinations have no outgoing actions. Remove the destination
# continuation value explicitly below.
nact = torch.bincount(src, minlength=N).float()
states = torch.where(nact > 0)[0]
print("states", len(states), "actions", M, flush=True)


def grouped_max(a):
    return a.new_full((N,), -1.0e8).scatter_reduce_(0, src, a, reduce="amax")


def best(a):
    values = grouped_max(a)
    return (
        torch.full((N,), M, dtype=torch.long)
        .scatter_reduce_(
            0, src, torch.where(a == values[src], all_ids, M), reduce="amin"
        )
        .clamp_max(M - 1)
    )


def log_policy(q):
    stable = q - grouped_max(q.detach())[src]
    total = q.new_zeros(N).index_add_(0, src, stable.exp())
    return stable - torch.log(total[src])


class Model(nn.Module):
    def __init__(self, tag):
        super().__init__()
        self.tag = tag
        sets = {
            "01": [0, 1, 2, 3, 4, 5, 13, 15, 16],
            "12": [0, 1, 2, 3, 4, 5],
            "08": [0, 1, 2, 3, 4, 5, 6, 9, 10, 13, 14, 15, 16],
            "10": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 15, 16],
        }
        self.indices = sets.get(
            tag, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16]
        )
        self.graph = tag in ("09", "11")
        size = len(self.indices)
        if self.graph:
            self.att = nn.Linear(6, 1)
            self.msg = nn.Linear(6, 4)
            size += 4
        if tag == "09":
            self.gate = nn.Linear(4, 12)
            size += 3
        self.fc = nn.Linear(size, 12 if tag != "10" else 6)
        self.out = nn.Linear(self.fc.out_features, 9 if tag == "02" else 1)
        self.multiplier = 0.35

    def forward(self, ids):
        x = X[ids]
        pieces = [x[:, self.indices]]
        if self.graph:
            z = Z[ids]
            valid = torch.arange(6) < count[ids, None]
            alpha = (
                self.att(z).squeeze(-1).masked_fill(~valid, -1e6).softmax(-1) * valid
            )
            pieces.append((alpha[:, :, None] * torch.tanh(self.msg(z))).sum(dim=1))
        if self.tag == "09":
            h = c = torch.zeros(len(ids), 3)
            for load in ((x[:, 4] - x[:, 8]).clamp(0, 1), x[:, 4]):
                i, f, g, o = self.gate(torch.cat([load[:, None], h], 1)).chunk(4, dim=1)
                c = torch.sigmoid(f) * c + torch.sigmoid(i) * torch.tanh(g)
                h = torch.sigmoid(o) * torch.tanh(c)
            pieces.append(h)
        return self.out(torch.relu(self.fc(torch.cat(pieces, dim=1))))


# Positive costs, in units of 25 ms. A demand shortfall represents retransmission.
delay = (X[:, 2] * 16 + data[:, 3] + 2) / 25
short = X[:, 13]
risks = X[:, 6]
reward = {
    "01": -(delay + 1.5 * short + 0.16 * X[:, 4]),
    "02": -(X[:, 2] * 0.64 + 0.08 + 2 * short),
    "08": -(
        delay * (0.75 + X[:, 9] * X[:, 10]) + 2.8 * short + 0.8 * X[:, 14] + 0.6 * risks
    ),
    "09": -(
        delay + 2.4 * short + 1.5 * risks + 0.65 * (X[:, 4] + X[:, 8]).clamp(0, 1) ** 2
    ),
    "11": -(
        delay * 0.5 + 3 * short + 1.25 * risks + 0.75 * (1 - X[:, 11]) + 0.6 * X[:, 7]
    ),
    "12": -(0.8 * X[:, 2] + 0.35 * X[:, 3] + 0.22 * X[:, 4] + 0.1),
}
reward["10"] = reward["09"]


def train_q(tag, teacher=None):
    q = Model(tag)
    target = Model(tag)
    opt = torch.optim.Adam(q.parameters(), lr=0.012)
    tau = (torch.arange(8) + 0.5) / 8
    for outer in range(22):
        if outer % 2 == 0:
            target.load_state_dict(q.state_dict())
        with torch.no_grad():
            ahead = q(all_ids)
            # Reward Q minus an upper-tail queue cost. Costs are normalized
            # by 25 ms. The uniform grid has 8 midpoints; use the top two.
            if tag == "02":
                tail = ahead[:, -2:].mean(1)
                action = best(ahead[:, 0] - q.multiplier * tail)
                if outer >= 6:
                    excess = float(tail[action[states]].mean()) - 0.4
                    q.multiplier = max(0.0, min(3.0, q.multiplier + 0.10 * excess))
            else:
                action = best(ahead[:, 0])
            continuation = target(all_ids)[action[dst]] * alive[:, None]
        for _ in range(32):
            ids = torch.randint(M, (192,))
            truth = reward[tag][ids, None] + 0.91 * continuation[ids]
            pred = q(ids)
            if tag == "02":
                rloss = F.smooth_l1_loss(pred[:, 0], truth[:, 0])
                # Re-queue after a disruption. Train distributionally from
                # independent Bernoulli samples for a common transition.
                truth = data[ids, 3:4] / 25 + 0.97 * continuation[ids, 1:]
                truth = truth + (torch.rand(192, 8) < risks[ids, None]).float() * 1.6
                pred = pred[:, 1:]
                err = truth[:, None, :] - pred[:, :, None]
                abs_err = err.abs()
                huber = torch.where(abs_err < 1, 0.5 * err**2, abs_err - 0.5)
                loss = (
                    rloss
                    + (
                        (tau[None, :, None] - (err.detach() < 0).float()).abs() * huber
                    ).mean()
                )
            else:
                loss = F.smooth_l1_loss(pred, truth)
            if teacher is not None:
                loss = 0.3 * loss + 0.7 * F.mse_loss(pred, teacher[ids])
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(q.parameters(), 3)
            opt.step()
    print(tag, "last minibatch loss", round(float(loss.detach()), 5), flush=True)
    return q


def train_actor():
    # Each node acts for its current destination. The shared critic sees
    # snapshot load plus the mean features of all admissible actions.
    actor = Model("11")
    critic = nn.Sequential(nn.Linear(18, 24), nn.Tanh(), nn.Linear(24, 1))
    opt = torch.optim.Adam(actor.parameters(), lr=0.012)
    opt_v = torch.optim.Adam(critic.parameters(), lr=0.02)
    obs = torch.cat((X, data[:, 2:3]), dim=1)
    state = torch.zeros(N, 18).index_add_(0, src, obs) / nact.clamp_min(1)[:, None]
    for _ in range(24):
        with torch.no_grad():
            old = log_policy(actor(all_ids)[:, 0])
            sampled = best(old - torch.empty(M).exponential_().log())
            taken = sampled[states]
            value = critic(state).flatten() * (nact > 0)
            advantage = torch.zeros(N)
            delta = reward["11"][taken] + 0.91 * value[dst[taken]] - value[states]
            for _ in range(6):
                advantage[states] = delta + 0.91 * 0.9 * advantage[dst[taken]]
            returns = value[states] + advantage[states]
            a = advantage[states]
            a = (a - a.mean()) / (a.std() + 1e-6)
        for _ in range(3):
            ratio = (log_policy(actor(all_ids)[:, 0])[taken] - old[taken]).exp()
            loss = -torch.min(a * ratio, a * ratio.clamp(0.8, 1.2)).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            vloss = F.mse_loss(critic(state[states]).flatten(), returns)
            opt_v.zero_grad()
            vloss.backward()
            opt_v.step()
    print("11 last clipped loss", round(float(loss.detach()), 5), flush=True)
    return actor


def export(model):
    def vals(x):
        return np.round(x.detach().numpy().astype(float), 7).tolist()

    with torch.no_grad():
        # Two numerical probes with their expected raw scores.
        probes = []
        for j in (1011, 7119):
            probes.append(
                {
                    "x": vals(X[j]),
                    "neighbors": vals(Z[j, : int(count[j])]),
                    "expected": vals(model(torch.tensor([j]))[0]),
                }
            )
    dual = {"multiplier": model.multiplier} if model.tag == "02" else {}
    return dict(
        indices=model.indices,
        probes=probes,
        **dual,
        **{
            name: {"w": vals(layer.weight), "b": vals(layer.bias)}
            for name, layer in model.named_children()
        },
    )


if __name__ == "__main__":
    models = {}
    teacher = None
    for tag in ("01", "02", "08", "09", "10", "11", "12"):
        model = (
            train_actor()
            if tag == "11"
            else train_q(tag, teacher if tag == "10" else None)
        )
        models[tag] = export(model)
        if tag == "09":
            with torch.no_grad():
                teacher = model(all_ids)
    source = (
        "// SPDX-License-Identifier: AGPL-3.0-only\n// Generated by train.py\nexport const models = "
        + json.dumps(models, separators=(",", ":"))
        + "\n"
    )

    output = ROOT / "weights.js"
    if "--verify" in sys.argv:
        if source != output.read_text(encoding="utf8"):
            raise SystemExit("Weights differ from the published training run")
        print("All weights and probes match the published training run.")
    else:
        output.write_text(source, encoding="utf8")
