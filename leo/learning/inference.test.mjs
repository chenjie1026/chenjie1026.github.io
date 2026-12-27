// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import { models } from './weights.js'
import { learned, infer, descriptions } from './index.js'
import { frame, presets } from '../orbit.js'
import { hopLevels, potential } from './features.js'

const ids = Object.keys(descriptions)
function context(config, t, src, dst) {
  const { sats, links } = frame(config, t)
  const adj = sats.map(() => [])
  for (const { a, b, km, ms } of links) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      const util = 0.49 + 0.48 * Math.sin(3.4 * from + 0.23 * to + t / 50)
      const queue = (1.5 * util) / (1 - util)
      const risk = 0.15 * (1 + Math.cos(from + to))
      adj[from].push({
        from,
        to,
        km,
        ms,
        util,
        queue,
        risk,
        free: 100 * (1 - util),
        capacity: 100,
        life: 120 - 300 * risk,
        trend: 0.2 * Math.cos(to / 2),
      })
    }
  }
  return {
    sats,
    adj,
    src,
    dst,
    previous: [],
    priority: true,
    deadline: 80,
    step: 0,
    rate: 25,
    memory: {},
  }
}

test('JS 与 Python 的 14 组网络探针结果一致', () => {
  assert.equal(ids.length, 7)
  for (const id of ids) {
    for (const p of models[id].probes) {
      const { scores } = infer(id, p)
      assert.equal(scores.length, p.expected.length)
      for (let j = 0; j < scores.length; j++) assert.ok(Math.abs(scores[j] - p.expected[j]) < 1e-5, id)
    }
  }
})
test('连通、不可达、单节点及有向图', () => {
  const ctx = context(presets[0], 13, 0, 51)
  for (const id of ids) {
    assert.deepEqual(learned(id, { ...ctx, src: 51 }), [51])
    assert.deepEqual(learned(id, { ...ctx, adj: ctx.adj.map(() => []) }), [])
    const adj = ctx.adj.map((row, i) => row.filter((e) => e.to > i))
    assert.deepEqual(learned(id, { ...ctx, adj, src: 51, dst: 0 }), [])
    assert.throws(() => learned('99', ctx), RangeError)
  }
})
test('7 个模型在 3 种星座中生成可行且可复现的不同路由', () => {
  const choices = Object.fromEntries(ids.map((i) => [i, []]))
  for (const c of presets) {
    const n = c.planes * c.perPlane
    for (let k = 0; k < 15; k++) {
      const ctx = context(c, k * 191 + 3, (k * 11) % n, (k * 7 + 45) % n)
      const level = hopLevels(ctx.adj, ctx.dst)
      const snapshot = JSON.stringify(ctx.adj)
      for (const id of ids) {
        const path = learned(id, { ...ctx, memory: {} })
        assert.deepEqual(path, learned(id, { ...ctx, memory: {} }))
        if (level[ctx.src] === -1) {
          assert.deepEqual(path, [])
          continue
        }
        assert.equal(path[0], ctx.src)
        assert.equal(path.at(-1), ctx.dst)
        assert.ok(path.length <= level[ctx.src] + 3)
        assert.equal(path.length, new Set(path).size)
        for (let i = 1; i < path.length; i++)
          assert.ok(ctx.adj[path[i - 1]].some((e) => e.to === path[i]))
        choices[id].push(path.join(','))
      }
      assert.equal(JSON.stringify(ctx.adj), snapshot)
    }
  }
  assert.equal(new Set(ids.map((i) => JSON.stringify(choices[i]))).size, ids.length)
})
test('在线局部更新仅改变该次实验的策略记忆', () => {
  const ctx = context(presets[0], 7, 13, 68)
  for (const id of ids.filter((id) => id !== '01')) learned(id, ctx)
  assert.deepEqual(ctx.memory, {})
  learned('01', ctx)
  const first = structuredClone(ctx.memory)
  assert.ok(first.learnedHeads[13].some((x) => x !== 0))
  learned('01', ctx)
  assert.notDeepEqual(ctx.memory, first)
})

test('折扣势场跳过相同层级的反向边，只沿更接近终点的链路递推', () => {
  const adj = [
    [
      { to: 1, util: 0.1 },
      { to: 2, util: 0.8 },
    ],
    [
      { to: 2, util: 0 },
      { to: 3, util: 0.5 },
    ],
    [{ to: 3, util: 0.25 }],
    [],
  ]
  const field = potential(adj, hopLevels(adj, 3))
  assert.deepEqual([...field], [0.8, 1, 0.5, 0])
  assert.ok(models['02'].multiplier > 0)
  assert.equal(models['02'].out.b.length, 9)
})
