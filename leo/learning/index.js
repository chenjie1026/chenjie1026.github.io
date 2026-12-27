// SPDX-License-Identifier: AGPL-3.0-only
import { features, hopLevels, potential } from './features.js'
import { models } from './weights.js'

// Compact policies trained for the public synthetic constellations. The
// independent study results are intentionally not used for online decisions.
export const descriptions = {
  '01': '在三种合成星座上预训练共享 Double DQN。多流仿真中，每颗卫星用路径回报独立微调输出层，其余层保持固定。',
  '02': '在合成快照上拟合 8 个排队成本分位数，用对偶乘子约束最高四分之一的平均成本。网页按时隙贪心选路，省略异步事件。',
  '08': '在合成星座上训练的 Double DQN 根据业务优先级、时限和下游拥塞势场逐跳选择。使用两类业务与单个共享网络。',
  '09': '单头图注意力汇总下游信息，微型 LSTM 读取相邻两次负载观测，再由 Double DQN 选路。网络已针对网页星座重训。',
  10: '用第 09 项网页模型的 Q 值指导小型学生网络训练。学生隐藏层仅有 6 个单元，推理时省去图注意力和时序模块。',
  11: '在合成星座上联合训练图注意力策略和集中式价值网络。逐跳选路考虑上个时隙的路径，省略光终端捕获过程。',
  12: '在合成星座上训练共享 Double DQN。每跳读取距离进度等 6 个局部特征，仅模拟路由，省略资源分配和任务卸载。',
}

function dot(weights, input) {
  let v = 0
  for (let i = 0; i < input.length; i++) v += weights[i] * input[i]
  return v
}
const linear = ({ w, b }, x) => w.map((row, i) => b[i] + dot(row, x))
const sigmoid = (x) => 1 / (1 + Math.exp(-x))

// Match the offline graph-attention operator. At most six downstream edges
// (array order), with softmax over present neighbors only.
function graph(m, neighbors) {
  const msg = [0, 0, 0, 0]
  let norm = 0
  for (let k = 0; k < Math.min(6, neighbors.length); k++) {
    const v = neighbors[k]
    const a = Math.exp(m.att.b[0] + dot(m.att.w[0], v))
    norm += a
    for (let j = 0; j < 4; j++) msg[j] += a * Math.tanh(m.msg.b[j] + dot(m.msg.w[j], v))
  }
  return norm > 0 ? msg.map((x) => x / norm) : msg
}
function lstm(m, x) {
  const h = [0, 0, 0],
    c = [0, 0, 0]
  for (const load of [Math.min(1, Math.max(0, x[4] - x[8])), x[4]]) {
    const g = linear(m.gate, [load, ...h])
    for (let j = 0; j < 3; j++) {
      c[j] = sigmoid(g[j + 3]) * c[j] + sigmoid(g[j]) * Math.tanh(g[j + 6])
      h[j] = sigmoid(g[j + 9]) * Math.tanh(c[j])
    }
  }
  return h
}

export function infer(id, { x, neighbors }) {
  const m = models[id]
  const inp = m.indices.map((i) => x[i])
  if (m.att) inp.push(...graph(m, neighbors))
  if (m.gate) inp.push(...lstm(m, x))
  const hidden = linear(m.fc, inp).map((y) => Math.max(0, y))
  const scores = linear(m.out, hidden)
  return { hidden, scores }
}

// Only 01 updates during a run. A bounded gradient step on each satellite's
// linear output layer uses realized returns under the pre-reservation snapshot.
function updateLocal(local, trace) {
  let value = 0
  for (let i = trace.length - 1; i >= 0; i--) {
    const { edge, score, hidden } = trace[i]
    value = edge.reward + 0.91 * value
    const delta = Math.max(-1, Math.min(1, value - score))
    const g = (local[edge.u] ??= new Float64Array(hidden.length))
    const eta = 0.12 / (1 + dot(hidden, hidden))
    for (let j = 0; j < hidden.length; j++)
      g[j] = Math.max(-0.18, Math.min(0.18, 0.999 * g[j] + eta * delta * hidden[j]))
  }
}

export function learned(id, ctx) {
  if (!Object.hasOwn(models, id)) throw RangeError('未知学习策略 ' + id)
  const { src, dst, adj, memory = {} } = ctx
  if (!adj[src] || !adj[dst]) return []
  const level = hopLevels(adj, dst)
  if (level[src] < 0) return []
  const observe = features(ctx, level, id === '08' ? potential(adj, level) : null)
  const local = id === '01' ? (memory.learnedHeads ??= {}) : null
  const graphInput = id === '09' || id === '11'
  const path = [src],
    trace = []
  let sideways = 2,
    u = src
  while (u !== dst) {
    let chosen = null
    for (const edge of adj[u]) {
      const v = edge.to
      if (
        level[v] < 0 ||
        level[v] > level[u] ||
        (level[v] === level[u] && !sideways) ||
        path.includes(v)
      )
        continue
      const sample = observe(edge, graphInput)
      const { hidden, scores } = infer(id, sample)
      let score = scores[0]
      if (id === '02') score -= models[id].multiplier * (scores[7] + scores[8]) * 0.5
      if (local?.[u]) score += dot(local[u], hidden)
      if (!chosen || score > chosen.score) {
        const reward = -(edge.ms + edge.queue + 2) / 25 - 1.5 * sample.x[13] - 0.16 * edge.util
        chosen = { v, edge: { u, reward }, score, hidden }
      }
    }
    if (!chosen) return []
    if (local) trace.push(chosen)
    if (level[chosen.v] === level[u]) sideways--
    u = chosen.v
    path.push(u)
  }
  if (local) updateLocal(local, trace)
  return path
}
