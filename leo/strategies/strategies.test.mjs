// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import { presets, frame } from '../orbit.js'
import { descriptions, solve } from './index.js'
import { advantage, price } from './models.js'
import { candidates } from './policies.js'

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' ≠ ' + b)
function graph(n, links) {
  const sats = Array.from({ length: n }, (_, i) => ({
    plane: 0,
    slot: i,
    lat: 0,
    lon: i * 8,
    altitude: 550,
  }))
  const adj = sats.map(() => [])
  for (const [a, b, ms, free = 90, life = 120, queue = 0] of links) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ])
      adj[from].push({
        from,
        to,
        km: ms * 299.792458,
        ms,
        capacity: 100,
        free,
        life,
        util: 1 - free / 100,
        queue,
        risk: 0,
        trend: 0,
      })
  }
  return {
    sats,
    adj,
    src: 0,
    dst: n - 1,
    previous: [],
    priority: true,
    deadline: 80,
    step: 0,
    seed: 42,
    memory: {},
    rate: 20,
    flowId: 0,
  }
}
test('04/05 与 NumPy 独立前向计算一致，包含价格下限', () => {
  const input = Array.from({ length: 65 }, (_, i) => i / 65)
  const output = advantage(input)
  ;[-0.03182696, -0.01806559, -0.03468625, -0.0452352, -0.43876866].forEach((v, j) =>
    close(v, output[j]),
  )
  close(price([5, 0], [0, 1], 1.8), 1e-6)
  close(price([0, 1], [0, 0], 0.2), 0.001577853338)
  close(price([0, 0], [0, 0], 3.1), 1e-6)
})
test('06 保留无环候选，07 在足量时优先最少跳', () => {
  const ctx = graph(4, [
    [0, 1, 1, 3],
    [1, 3, 1],
    [0, 2, 2],
    [2, 3, 1],
    [0, 3, 5],
    [1, 2, 2.5],
  ])
  assert.deepEqual(candidates(ctx.adj, 0, 3), [
    [0, 1, 3],
    [0, 2, 3],
    [0, 1, 2, 3],
    [0, 3],
  ])
  assert.deepEqual(solve('06', ctx), [0, 2, 3])
  assert.deepEqual(solve('07', ctx), [0, 3])
  ctx.adj[0].find((e) => e.to === 3).free = 2
  assert.deepEqual(solve('07', ctx), [0, 2, 3])
})
test('13 换路门限，14 基于利用率的重新选路', () => {
  const ctx = graph(4, [
    [0, 1, 1.1],
    [1, 3, 1],
    [0, 2, 1],
    [2, 3, 1],
  ])
  ctx.previous = [0, 1, 3]
  assert.deepEqual(solve('13', ctx), [0, 1, 3])
  ctx.adj[0][0].util = 0.99
  ctx.step++
  assert.deepEqual(solve('13', ctx), [0, 2, 3])
  assert.deepEqual(solve('14', ctx), [0, 2, 3])
})
test('15 逾期后从当前位置回退，16 预测出距前切换', () => {
  const ctx = graph(5, [
    [0, 1, 1, 90, 120, 50],
    [1, 2, 1, 90, 10],
    [2, 4, 1],
    [1, 3, 5],
    [3, 4, 1],
  ])
  ctx.previous = [0, 1, 2, 4]
  assert.deepEqual(solve('15', ctx), [0, 1, 3, 4])
  assert.deepEqual(solve('16', ctx), [0, 1, 3, 4])
  ctx.adj[0][0].queue = 1
  assert.deepEqual(solve('15', ctx), ctx.previous)
})
test('19 UCB 先探索所有可行下一跳，观测跨时隙保留', () => {
  const ctx = graph(4, [
    [0, 1, 1],
    [1, 3, 1],
    [0, 2, 2],
    [2, 3, 1],
  ])
  assert.deepEqual(solve('19', ctx), [0, 1, 3])
  ctx.step++
  assert.deepEqual(solve('19', ctx), [0, 2, 3])
  ctx.step++
  assert.deepEqual(solve('19', ctx), [0, 1, 3])
})
test('12 个策略均接受孤立节点，起终点重合时返回单节点路径', () => {
  assert.equal(Object.keys(descriptions).length, 12)
  for (const id of Object.keys(descriptions)) {
    const ctx = graph(3, [])
    assert.deepEqual(solve(id, ctx), [], id)
    ctx.dst = ctx.src
    assert.deepEqual(solve(id, ctx), [0], id)
  }
})
test('三种拓扑下路径无环、可执行，04 只在路径节点计算，05 匹配至多四条链路', () => {
  for (const preset of presets) {
    const { sats, links } = frame(preset, 73)
    const ctx = graph(
      sats.length,
      links.map((e) => [e.a, e.b, e.ms]),
    )
    ctx.sats = sats
    ctx.adj.forEach((row) => {
      row.forEach(Object.freeze)
      Object.freeze(row)
    })
    const flows = [2, 8, 11, 30, 60].map((dst, i) => ({
      src: 21,
      dst,
      flowId: i,
      rate: 12 + i,
      priority: i === 0,
    }))
    for (const id of Object.keys(descriptions)) {
      const memory = {}
      for (const flow of flows) {
        const path = solve(id, { ...ctx, ...flow, flows, memory })
        if (!path.length) continue
        assert.equal(path[0], flow.src)
        assert.equal(path.at(-1), flow.dst)
        assert.equal(path.length, new Set(path).size, id)
        for (let j = 1; j < path.length; j++)
          assert.ok(
            ctx.adj[path[j - 1]].some((e) => e.to === path[j]),
            id,
          )
        if (id === '04') assert.ok(path.includes(memory.computeAt[flow.flowId]))
      }
      if (id === '05') assert.ok(memory.matched.graph.every((row) => row.length <= 4))
    }
  }
})
