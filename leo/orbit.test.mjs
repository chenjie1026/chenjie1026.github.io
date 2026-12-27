// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import { presets, period, position, frame, route } from './orbit.js'

const close = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) < tol, a + ' ≠ ' + b)
const standard = presets[0]

test('初始相位、四分之一圈最大纬度与 J₂ 节点漂移', () => {
  assert.equal(presets.length, 3)
  close(period(standard), 5730.1270893346)
  assert.deepEqual(position(standard, 0, 0, 0), { lat: 0, lon: 0 })
  assert.deepEqual(position(standard, 1, 0, 0), { lat: 0, lon: 45 })
  const quarter = position(standard, 0, 0, period(standard) / 4)
  close(quarter.lat, 55)
  close(quarter.lon, 89.92896354062)
  const full = position(standard, 0, 0, period(standard))
  close(full.lat, 0)
  close(full.lon, -0.2841458375)
})

test('标准帧的编号、数量与确定性', () => {
  const f = frame(standard, 0)
  assert.equal(f.sats.length, 80)
  assert.equal(f.links.length, 352)
  assert.equal(f.sats[0].id, 'LEO-01-01')
  assert.equal(f.sats.at(-1).id, 'LEO-08-10')
  assert.deepEqual(f, frame(standard, 0))
  assert.equal(
    f.links.some(({ a, b }) => a === 0 && b === 45),
    false,
  )
})

test('多时刻重建三维坐标，独立验证所有链路的距离、传播时间与地球遮挡', () => {
  const rad = Math.PI / 180
  for (const cfg of presets) {
    for (const t of [-86400, 0, 1538.3, 86400]) {
      const f = frame(cfg, t)
      assert.equal(f.sats.length, cfg.planes * cfg.perPlane)
      const points = f.sats.map(({ plane, slot, lat, lon, altitude }, i) => {
        assert.equal(i, plane * cfg.perPlane + slot)
        assert.deepEqual(position(cfg, plane, slot, t), { lat, lon })
        assert.ok(Math.abs(lat) <= cfg.inclination + 1e-8)
        assert.ok(lon >= -180 && lon < 180)
        const r = altitude + 6371
        const xy = r * Math.cos(lat * rad)
        return [xy * Math.cos(lon * rad), xy * Math.sin(lon * rad), r * Math.sin(lat * rad)]
      })
      const pairs = new Map(f.links.map((l) => [l.a + ',' + l.b, l]))
      assert.equal(pairs.size, f.links.length)
      for (let a = 0; a < points.length; a++) {
        for (let b = a + 1; b < points.length; b++) {
          const d = Math.hypot(...points[a].map((x, i) => x - points[b][i]))
          const clearance = Math.hypot(...points[a].map((x, i) => (x + points[b][i]) / 2)) - 6371
          const l = pairs.get(a + ',' + b)
          assert.equal(Boolean(l), d >= 1e-6 && d < 4500 && clearance > 0)
          if (l) {
            close(l.km, d)
            close(l.ms, d / 299.792458)
          }
        }
      }
    }
  }
})

test('200 km 低轨的相邻两星虽然距离小于 4500 km，地球仍遮挡链路', () => {
  const cfg = { ...standard, planes: 1, altitude: 200 }
  const chord = 2 * 6571 * Math.sin(Math.PI / 10)
  assert.ok(chord < 4500)
  assert.equal(frame(cfg, 0).links.length, 0)
})

test('Dijkstra 会绕过高成本边，反向可达，处理孤立节点及越界输入', () => {
  const f = {
    sats: Array(4),
    links: [
      { a: 0, b: 2, km: 10 },
      { a: 0, b: 1, km: 3 },
      { a: 1, b: 2, km: 2 },
    ],
  }
  const r = route(f, 0, 2)
  assert.deepEqual(r.path, [0, 1, 2])
  assert.equal(r.km, 5)
  close(r.ms, 5 / 299.792458)
  assert.deepEqual(route(f, 2, 0).path, [2, 1, 0])
  assert.deepEqual(route(f, 3, 3).path, [3])
  assert.deepEqual(route(f, 0, 3).path, [])
  assert.deepEqual(route(f, -1, 3).path, [])
  assert.deepEqual(route(f, 0, 4).path, [])
})

test('三个星座的端到端路径与逐跳记录吻合', () => {
  for (const cfg of presets) {
    const f = frame(cfg, 1800)
    const end = f.sats.length - 1
    const r = route(f, 0, end)
    assert.equal(r.path[0], 0)
    assert.equal(r.path.at(-1), end)
    let km = 0
    for (let i = 1; i < r.path.length; i++) {
      const a = Math.min(r.path[i - 1], r.path[i])
      const b = Math.max(r.path[i - 1], r.path[i])
      const link = f.links.find((l) => l.a === a && l.b === b)
      assert.ok(link)
      km += link.km
    }
    close(r.km, km)
    close(r.ms, km / 299.792458)
    close(route(f, end, 0).km, km)
  }
})
