// SPDX-License-Identifier: AGPL-3.0-only
// Inference only. See README.md for the two training runs and the adaptation of network inputs.
import { mission, laser } from './parameters.js'
import { reverseHops, shortest, xyz } from './paths.js'

function linear(model, name, input, slope) {
  const w = model[name + '.weight'],
    b = model[name + '.bias']
  const out = new Float32Array(b.length)
  let k = 0
  for (let i = 0; i < b.length; i++) {
    let x = b[i]
    for (let j = 0; j < input.length; j++) x += w[k++] * input[j]
    out[i] = x >= 0 ? x : x * slope
  }
  return out
}

export function advantage(input) {
  let x = input
  for (const layer of ['input', 'blocks.1', 'blocks.3']) x = linear(mission, layer, x, 0.01)
  // Q=V+A-mean(A). The two scalar terms cannot change the masked argmax.
  return linear(mission, 'adv', x, 1)
}

function aggregate(adj) {
  const data = adj.map((row) => {
    const n = Math.max(1, row.length)
    const cpu = (4 * row.reduce((s, e) => s + e.util, 0)) / n
    const tx = ((row.reduce((s, e) => s + e.queue, 0) / 1000) * 4) / n
    return [+(cpu > 2), 1 - Math.min(0.99, (tx * 1200 + 250 * cpu) / 12000), cpu / 5, tx / 10]
  })
  for (let level = 0; level < 2; level++) {
    adj.forEach((row, i) => {
      for (let j = 0; j < 4; j++) {
        let sum = 0
        for (const e of row) sum += data[e.to][4 * level + j]
        data[i].push(sum / Math.max(1, row.length))
      }
    })
  }
  return data
}

// 04. Dueling DDQN using the seed-17 parameters trained for the earlier 65-state reproduction.
export function computeRoute(ctx) {
  const { adj, src, dst, priority, memory, flowId } = ctx
  const hops = reverseHops(adj, dst)
  if (hops[src] >= adj.length) return []
  const graph = aggregate(adj)
  const path = [src],
    input = new Float32Array(65)
  let processed = false,
    u = src
  const size = 400
  input.set(
    [
      +priority,
      size / 600,
      (size * (priority ? 400 : 200)) / 50000 / 6,
      (priority ? 0.04 : 0.1 * size) / 75,
    ],
    59,
  )
  // The four closest-to-destination neighbours are a fixed-size input to the trained network.
  while (!processed || u !== dst) {
    const row = adj[u]
      .slice()
      .sort((a, b) => hops[a.to] - hops[b.to] || a.km - b.km)
      .slice(0, 4)
    for (let j = 0; j < 4; j++) {
      const e = row[j],
        offset = j * 14
      input.set(graph[e ? e.to : u], offset)
      input[offset + 12] = e ? e.queue / 1000 : 0
      input[offset + 13] = Math.min(1, hops[e ? e.to : u] / 20)
    }
    for (let j = 0; j < 3; j++) input[56 + j] = graph[u][j]
    input[63] = (path.length - 1) / 20
    input[64] = +processed
    const a = advantage(input)
    let selected = processed ? -1 : 4
    for (let k = 0; k < row.length; k++)
      if (hops[row[k].to] < hops[u] && (selected < 0 || a[k] > a[selected])) selected = k
    if (selected < 0) return []
    if (selected === 4) {
      processed = true
      memory.computeAt ??= {}
      memory.computeAt[flowId] = u
    } else {
      u = row[selected].to
      path.push(u)
    }
  }
  return path
}

// 05. Independently trained two-encoder price MLP, matching the original zero-message-pass variant.
// Encoder and initial decoder are affine; collapse this composition to a 5-to-24
// matrix once, instead of allocating 76 features per direction for every edge.
function projection(a, b, c, d, z) {
  const x = linear(laser, 'enc', [a, b], 1),
    y = linear(laser, 'enc', [c, d], 1)
  const channel = linear(laser, 'link', [z], 1)
  const features = [...x, a, b, ...y, c, d, ...channel]
  const W = laser['decoder.0.weight'],
    b0 = laser['decoder.0.bias']
  return Float64Array.from(b0, (bias, i) => {
    let sum = bias
    for (let j = 0; j < 76; j++) sum += W[i * 76 + j] * features[j]
    return sum
  })
}
const bias = projection(0, 0, 0, 0, 0)
const [A, B, C, D, E] = Array.from({ length: 5 }, (_, i) => {
  const unit = [0, 0, 0, 0, 0]
  unit[i] = 1
  return projection(...unit).map((v, j) => v - bias[j])
})
const W2 = laser['decoder.2.weight'],
  b2 = laser['decoder.2.bias']
const W4 = laser['decoder.4.weight'],
  b4 = laser['decoder.4.bias'][0]
export function price(x, y, z) {
  const f = new Float32Array(24)
  for (let i = 0; i < 24; i++) {
    f[i] = Math.max(0, A[i] * x[0] + B[i] * x[1] + C[i] * y[0] + D[i] * y[1] + E[i] * z + bias[i])
  }
  let result = b4
  for (let i = 0; i < 24; i++) {
    let value = b2[i]
    for (let j = 0; j < 24; j++) value += W2[i * 24 + j] * f[j]
    if (value > 0) result += W4[i] * value
  }
  return Math.max(1e-6, 1 / (1 + Math.exp(-result)))
}

function capacity(km) {
  const z = 1000 * km,
    beam = (1.55e-6 / (Math.PI * 50e-6)) ** 2 + (50e-6 * z) ** 2
  const radius2 = -2 * Math.log(0.001) * (1e-5 * z) ** 2
  const peak = (40 * Math.exp((-2 * radius2) / beam)) / (Math.PI * beam)
  const snr = ((peak * 0.005) / 3e-7) ** 2 / (2 * Math.PI * Math.E)
  return 0.4995 * Math.log2(1 + snr)
}
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x]
const dot = ([a, b, c], [x, y, z]) => a * x + b * y + c * z
function port(frames, i, p) {
  const [a, b] = frames[i]
  const forward = dot(a, p),
    lateral = dot(b, p)
  const index = Math.abs(forward) >= Math.abs(lateral) ? (forward >= 0 ? 0 : 1) : lateral >= 0 ? 2 : 3
  return 4 * i + index
}
function match(ctx) {
  const { sats, adj } = ctx
  const coords = sats.map(xyz),
    fields = sats.map(() => [0, 0])
  const frames = sats.map((s, i) => {
    const next = sats.findIndex((t) => t.plane === s.plane && t.slot === s.slot + 1)
    const j = next < 0 ? sats.findIndex((t) => t.plane === s.plane && t.slot === 0) : next
    const b = cross(coords[i], coords[j < 0 ? i : j])
    return [cross(b, coords[i]), b]
  })
  for (const f of ctx.flows ?? [ctx]) {
    fields[f.src][0] += f.rate / 1000
    fields[f.dst][1] += f.rate / 1000
  }
  const candidates = []
  for (let i = 0; i < adj.length; i++)
    for (const { to: j, km } of adj[i]) {
      if (i >= j) continue
      const cap = capacity(km)
      const x = price(fields[i], fields[j], cap),
        y = price(fields[j], fields[i], cap)
      candidates.push({
        i,
        j,
        a: port(frames, i, coords[j]),
        b: port(frames, j, coords[i]),
        score: +(cap * (x + y)).toFixed(11),
        x,
        y,
      })
    }
  candidates.sort((a, b) => b.score - a.score)
  const taken = new Uint8Array(sats.length * 4),
    graph = sats.map(() => [])
  for (const { i, j, a, b, x, y } of candidates)
    if (!taken[a] && !taken[b]) {
      taken[a] = taken[b] = 1
      graph[i].push({ to: j, price: x })
      graph[j].push({ to: i, price: y })
    }
  return graph
}

export function optical(ctx) {
  const { memory, step, src, dst } = ctx
  if (memory.matched?.step !== step || !memory.matched) memory.matched = { step, graph: match(ctx) }
  return shortest(memory.matched.graph, src, dst, (e) => e.price)
}
