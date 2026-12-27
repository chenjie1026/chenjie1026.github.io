// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import { defaults, validate, dt, descriptions, run, scenario, instant } from './network.js'
import { frame, presets, route } from './orbit.js'
const ids = Array.from({ length: 20 }, (_, i) => String(i).padStart(2, '0'))
const close = (x, y, eps = 1e-7) => assert.ok(Math.abs(x - y) < eps, [x, y].join(' vs '))

test('20 种策略在三个星座共享需求与故障，所有回放路径都避开已断链路', () => {
  assert.deepEqual(Object.keys(descriptions).sort(), ids)
  for (const config of presets) {
    const p = { ...defaults, preset: presets.indexOf(config), steps: 4, count: 8, failure: 25 }
    const samples = Array.from({ length: p.steps }, (_, i) => scenario(p, i))
    const outputs = run(p, ids)
    assert.equal(outputs.length, 20)
    for (const out of outputs) {
      let offer = 0,
        delivered = 0
      assert.equal(out.series.length, p.steps)
      out.series.forEach((v, j) => {
        const { t, active, failed, flows } = samples[j]
        const { path, km, amount, delay, rate } = v.focus
        assert.equal(v.t, t)
        assert.equal(t, p.start + dt * j)
        assert.equal(v.failed, failed)
        assert.equal(v.active, active.length)
        assert.equal(rate, flows[0].rate)
        close(
          v.offered,
          flows.reduce((s, f) => s + f.rate, 0),
        )
        assert.ok(amount >= 0 && amount <= rate)
        if (path.length) {
          assert.equal(path[0], p.src)
          assert.equal(path.at(-1), p.dst)
          assert.equal(new Set(path).size, path.length)
          let length = 0
          for (let k = 1; k < path.length; k++) {
            const [a, b] = [path[k - 1], path[k]].sort((x, y) => x - y)
            const link = active.find((e) => e.a === a && e.b === b)
            assert.ok(link)
            length += link.km
          }
          close(length, km)
          if (out.id === '04') assert.ok(path.includes(v.focus.computeAt))
        } else assert.equal(amount, 0)
        if (amount === 0) assert.equal(delay, null)
        else assert.ok(delay >= km / 299.792458 - 1e-8)
        assert.ok(v.timely <= v.delivery + 1e-9 && v.priority <= 100 + 1e-9)
        assert.ok(v.throughput <= v.offered + 1e-9)
        delivered += v.throughput
        offer += v.offered
      })
      close(out.summary.delivery, (delivered * 100) / offer)
      close(out.summary.throughput, delivered / p.steps)
    }
  }
})
test('单流带宽受最小剩余容量约束，时延按预留后利用率计算', () => {
  const p = { ...defaults, count: 1, steps: 1, load: 210 }
  const net = scenario(p, 0),
    [baseline] = run(p, ['00'])
  const focus = baseline.series[0].focus
  const { path } = route({ sats: net.sats, links: net.active }, p.src, p.dst)
  assert.deepEqual(focus.path, path)
  const edges = path.slice(1).map((v, i) => net.edges.find((e) => e.from === path[i] && e.to === v))
  const amount = Math.min(net.flows[0].rate, ...edges.map((e) => e.free))
  close(amount, focus.amount)
  close(
    focus.delay,
    edges.reduce((t, e) => {
      const u = e.util + amount / e.capacity
      return t + e.ms + Math.min(80, (1.5 * u) / Math.max(0.01, 1 - u))
    }, 0),
  )
  close(baseline.summary.p95, focus.delay)
  close(baseline.summary.delivery, baseline.summary.priority)
})
test('算法顺序独立，重复运行重置学习记忆，改变种子改变流量', () => {
  const p = { ...defaults, steps: 3, count: 6 }
  const a = run(p, ids),
    b = run(p, [...ids].reverse()).reverse()
  assert.deepEqual(a, b)
  assert.notDeepEqual(a[0], run({ ...p, seed: p.seed + 1 }, ['00'])[0])
})
test('单流即时模式与无故障实验的第一步相同', () => {
  const p = { ...defaults, steps: 1, count: 1, failure: 0 }
  const raw = frame(presets[0], 0)
  for (const out of run(p, ids)) {
    const preview = instant(out.id, 0, 0, raw, p.src, p.dst)
    assert.deepEqual(preview.path, out.series[0].focus.path)
    close(preview.ms, out.series[0].focus.propagation)
  }
})
test('无交付时保留空时延，不将失败算作零时延', () => {
  const [r] = run({ ...defaults, steps: 1, count: 1 }, ['18'])
  assert.equal(r.summary.delivery, 0)
  for (const k of ['p95', 'delay', 'hops']) assert.equal(r.summary[k], null)
})
test('拒绝同起终点、负概率、无效参数及未知策略', () => {
  for (const v of [
    { dst: defaults.src },
    { failure: -1 },
    { load: 0 },
    { steps: 0 },
    { seed: NaN },
    { count: 37 },
  ])
    assert.throws(() => validate({ ...defaults, ...v }))
  assert.throws(() => run(defaults, ['20']))
  assert.throws(() => run(defaults, ['00', '00']))
})
