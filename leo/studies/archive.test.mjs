// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { studies } from './data.js'

test('所有 19 项档案均有基础图和扩展图，图表标签、数据、来源有效', () => {
  assert.equal(studies.length, 19)
  let n = 0
  for (const [index, study] of studies.entries()) {
    assert.equal(study.number, String(index + 1).padStart(2, '0'))
    assert.match(study.source, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/tree\/[0-9a-f]{40}$/)
    assert.ok(study.source.endsWith('/' + study.version))
    const { charts } = study
    assert.ok(charts.length >= 3)
    assert.equal(charts.length, new Set(charts.map((c) => c.name)).size)
    for (const field of ['metric', 'labels', 'values']) assert.deepEqual(charts[0][field], study[field])
    for (const c of charts) {
      assert.ok(c.metric && c.name && c.note)
      assert.equal(typeof c.lower, 'boolean')
      assert.equal(c.values.length, c.labels.length)
      assert.equal(c.labels.length, new Set(c.labels).size)
      assert.ok(c.values.every((v) => Number.isFinite(v) && v >= 0 && (!c.metric.includes('%') || v <= 100)))
      n += c.values.length
    }
  }
  assert.equal(n, 510)
})

// Every row of this export is a single line. Some fields include quoted commas.
function fields(line) {
  return [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map(([, f]) =>
    f.startsWith('"') ? f.slice(1, -1).replaceAll('""', '"') : f,
  )
}

test('97 个主图数值与下载的 CSV 逐项一致，包含场景、方法、单位和源版本', () => {
  const lines = readFileSync(new URL('./metrics.csv', import.meta.url), 'utf8').trim().split(/\r?\n/).slice(1)
  assert.equal(lines.length, 97)
  const expected = studies.flatMap((study) =>
    study.values.map((v, j) => [
      study.number, study.title, study.setup, study.metric, study.labels[j], v, study.mode, study.source,
    ]),
  )
  const records = lines.map((line) => {
    const row = fields(line)
    row[5] = Number(row[5])
    return row
  })
  assert.deepEqual(records, expected)
})

test('跨工况守恒检查与主图之外的独立结果', () => {
  const get = (n, name) => studies[n - 1].charts.find((c) => c.name === name).values
  for (const key of [2, 10]) {
    const combined = get(key, '综合交付')
    const low = get(key, '低载交付')
    const high = get(key, '高载交付')
    combined.forEach((v, i) => assert.ok(Math.abs(v - (low[i] + high[i]) / 2) < 1e-8))
  }
  assert.equal(get(11, '切换')[4], 480)
  assert.equal(get(12, '资源分配').length, 2)
  assert.equal(get(13, '受限交付').at(-1).toFixed(2), '21.85')
  assert.equal(get(15, '变慢交付')[2], 100)
  assert.equal(get(18, '网格可达')[3].toFixed(2), '75.56')
  assert.equal(get(19, '双倍丢弃')[2].toFixed(2), '35.66')
})
