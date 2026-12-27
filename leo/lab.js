// SPDX-License-Identifier: AGPL-3.0-only
import { defaults, descriptions, dt, validate, run } from './network.js'
import { presets, frame } from './orbit.js'
import { methods, $, fmt, name, bars, colors, download, safe } from './panels.js'
import { labLayout } from './lab-layout.js'

export const metrics = {
  delivery: ['交付率', '%', false],
  throughput: ['吞吐量', 'Mbps', false],
  delay: ['平均时延', 'ms', true],
  p95: ['P95 时延', 'ms', true],
  timely: ['按时率', '%', false],
  priority: ['优先交付率', '%', false],
  hops: ['平均跳数', '跳', true],
  changes: ['换路次数', '次', true],
}
const titles = (k) => metrics[k][0] + ' (' + metrics[k][1] + ')'
const initial = ['00', '13', '15', '08', '06']
const sets = {
  all: methods.slice(1).map((m) => m.number),
  learn: ['01', '02', '08', '09', '10', '11', '12'],
  stable: ['03', '13', '15', '16', '18'],
  traffic: ['04', '05', '06', '07', '14', '17', '19'],
  empty: [],
}
let ids = [...initial],
  result,
  chosen = '13',
  index = 0,
  worker,
  busy = false,
  sortKey = 'delivery',
  asc = false,
  showReplay
const code = {
  preset: 'networkPick',
  src: 'originPick',
  dst: 'destPick',
  load: 'load',
  failure: 'failure',
  deadline: 'deadline',
  start: 'startLab',
  steps: 'duration',
  count: 'flowCount',
  seed: 'seed',
}
const readParams = () =>
  Object.fromEntries(Object.entries(code).map(([k, v]) => [k, Number($(v).value)]))
const entries = () => result.rows
const selected = () => entries().find((v) => v.id === chosen)
const key = () => $('metric').value
const mono = (n, k = key()) => fmt(n, k === 'changes' ? 0 : 2)
const setText = (id, txt) => {
  $(id).textContent = txt
}
const chartColor = (id) => colors[entries().findIndex((v) => v.id === id) % colors.length]
const starLabel = (n) => result.sats[n].id
function status(text, error = false) {
  const e = $('statusLab')
  e.textContent = text
  e.classList.toggle('error', error)
}
function dirty() {
  setText('loadValue', fmt(+$('load').value / 100, 1) + '×')
  setText('failureValue', $('failure').value + '%')
  if (busy) return
  const changed =
    result &&
    (JSON.stringify(readParams()) !== JSON.stringify(result.p) ||
      ids.join() !== result.rows.map((v) => v.id).join())
  status(
    changed
      ? '参数已变动，下方结果仍为上次运行。'
      : result
        ? '已完成 · ' + result.p.steps + ' 个时隙'
        : '',
  )
}
function pair() {
  for (const opt of $('destPick').options) opt.disabled = opt.value === $('originPick').value
  if ($('destPick').value === $('originPick').value)
    $('destPick').selectedIndex = (+$('originPick').value + 1) % $('destPick').length
}
function setNetwork() {
  const config = presets[+$('networkPick').value]
  const sats = frame(config, 0).sats
  for (const id of ['originPick', 'destPick'])
    $(id).replaceChildren(...sats.map((s, i) => new Option(s.id, i)))
  $('originPick').value = Math.round(config.planes / 4) * config.perPlane + 1
  $('destPick').value = '2'
  pair()
}
function fill(p) {
  $('networkPick').value = p.preset
  setNetwork()
  for (const [k, v] of Object.entries(code)) $(v).value = p[k]
  pair()
  chips()
  dirty()
}
function chips() {
  setText('pickedCount', ids.length)
  $('chosen').innerHTML = ids
    .map((id) =>
      id === '00'
        ? '<span>Dijkstra</span>'
        : `<button type="button" data-id="${id}" title="移除 ${name(id)}">${name(id)} ×</button>`,
    )
    .join('')
  $('runBtn').disabled = ids.length < 2
}
function showChoices() {
  for (const box of $('choices').querySelectorAll('input')) box.checked = ids.includes(box.value)
  checkCount()
  $('chooseDialog').showModal()
}
function checked() {
  return Array.from($('choices').querySelectorAll('input:checked')).map((el) => el.value)
}
function checkCount() {
  const count = checked().length
  setText('selectionCount', 'Dijkstra ＋ ' + count + ' 项')
  $('applyChoice').disabled = !count
}
function setRunning(state) {
  busy = state
  for (const el of $('runForm').elements) el.disabled = state
  $('resetLab').disabled = state
  $('allNow').disabled = state
  $('runBtn').disabled = !state && ids.length < 2
  $('runBtn').textContent = state ? '停止运行' : '运行仿真'
  $('exportRun').disabled = state || !result
}
function cancel() {
  worker?.terminate()
  worker = null
  setRunning(false)
}
function start(prefer) {
  if (busy) {
    cancel()
    status('已停止，本次计算未替换上次结果。')
    return
  }
  if (!$('runForm').reportValidity()) return
  const p = readParams()
  try {
    validate(p)
  } catch (e) {
    status(e.message, true)
    return
  }
  if (ids.length < 2) {
    showChoices()
    return
  }
  const activeIds = ids.slice()
  const failure = (err) => {
    cancel()
    status('运行失败 · ' + err, true)
    if (!result) setText('introLab', '未能生成实验结果。请检查算法或重试。')
  }
  const finish = (rows) => {
    result = { p, rows, sats: frame(presets[p.preset], 0).sats }
    index = 0
    chosen = activeIds.includes(prefer) ? prefer : activeIds.includes(chosen) ? chosen : activeIds[1]
    cancel()
    $('introLab').hidden = true
    $('plots').hidden = false
    setText(
      'summaryConfig',
      presets[p.preset].name +
        ' · ' +
        result.sats.length +
        ' 星 · ' +
        p.count +
        ' 条流 · ' +
        p.steps * dt +
        ' s · ' +
        fmt(p.load / 100, 1) +
        '× 负载 · 断链 ' +
        p.failure +
        '% · 时限 ' +
        p.deadline +
        ' ms · 种子 ' +
        p.seed +
        ' · T₀ ' +
        p.start +
        ' s',
    )
    for (const e of ['slot', 'replaySlider']) $(e).max = p.steps - 1
    $('replayMethod').replaceChildren(...rows.map((r) => new Option(name(r.id), r.id)))
    dirty()
    paint()
    if (window.innerWidth <= 740 && !$('lab').hidden && document.activeElement === $('runBtn'))
      $('visuals').scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  setRunning(true)
  status('正在计算 ' + ids.length + ' 种算法…')
  if (!result) setText('introLab', '正在生成相同负载下的对照组…')
  // Dedicated worker keeps the globe and controls usable even when all methods are selected.
  const runInPage = () => {
    try {
      finish(run(p, activeIds))
    } catch (e) {
      failure(e.message)
    }
  }
  try {
    const w = (worker = new Worker(new URL('./runner.js', import.meta.url), { type: 'module' }))
    w.onmessage = ({ data }) => {
      if (worker !== w) return
      if (data.error) failure(data.error)
      else if (data.results) finish(data.results)
      else status('计算中 · ' + data.step + ' / ' + data.total + ' 个时隙')
    }
    w.onerror = (e) => {
      e.preventDefault()
      if (worker === w) runInPage()
    }
    w.postMessage({ p, ids: activeIds })
  } catch {
    runInPage()
  }
}

function paint() {
  if (!result) return
  $('replayMethod').value = chosen
  const m = key(),
    [label, unit, lower] = metrics[m]
  setText(
    'barHelp',
    entries().length > 5 ? '滚动选择 · 共 ' + entries().length + ' 组' : '点选算法查看详情',
  )
  setText('metricTitle', label + ' (' + unit + ') ' + (lower ? '↓' : '↑'))
  const rows = entries()
  const base = rows[0].summary[m],
    active = selected().summary[m]
  $('labBars').innerHTML = bars(
    rows.map((r) => ({
      id: r.id,
      label: name(r.id),
      value: r.summary[m],
      active: r.id === chosen,
      color: chartColor(r.id),
    })),
    unit === '%',
    m === 'changes' ? 0 : 2,
    true,
  )
  const selectedBar = $('labBars').querySelector('[aria-pressed=true]'),
    track = $('labBars')
  if (
    selectedBar.offsetTop < track.scrollTop ||
    selectedBar.offsetTop + selectedBar.offsetHeight > track.scrollTop + track.clientHeight
  )
    track.scrollTop = selectedBar.offsetTop - track.clientHeight / 2
  const delta = active - base
  const desc =
    active == null || base == null
      ? '有一组未交付，暂无可比数据。'
      : chosen === '00'
        ? '已选中参照算法。点击其他算法查看相对差值。'
        : Math.abs(delta) < 0.00001
          ? '两组的' + label + '相同。'
          : label +
            '比 Dijkstra ' +
            (delta > 0 ? '高 ' : '低 ') +
            mono(Math.abs(delta)) +
            ' ' +
            (unit === '%' ? '个百分点' : unit) +
            '。'
  setText(
    'comparison',
    name(chosen) +
      ' · ' +
      desc +
      (m === 'delay' || m === 'p95' ? ' 仅统计已交付流量，需结合交付率解读。' : ''),
  )
  setText('methodName', name(chosen) + ' · 网页实现')
  setText('methodText', descriptions[chosen])
  $('paperLink').hidden = chosen === '00'
  $('paperLink').href = '#results/' + chosen
  renderTable()
  drawTrace()
  setStep(index)
}
function renderTable() {
  const keys = Object.keys(metrics)
  $('scoreHead').innerHTML =
    '<tr><th>算法</th>' +
    keys
      .map(
        (k) =>
          `<th><button data-key="${k}">${titles(k)}${sortKey === k ? (asc ? ' ↑' : ' ↓') : ''}</button></th>`,
      )
      .join('') +
    '</tr>'
  const sorted = entries()
    .slice()
    .sort((a, b) => {
      const x = a.summary[sortKey],
        y = b.summary[sortKey]
      return x == null ? (y == null ? 0 : 1) : y == null ? -1 : (x - y) * (asc ? 1 : -1)
    })
  $('scoreBody').innerHTML = sorted
    .map(
      ({ id, summary }) =>
        `<tr class="${id === chosen ? 'active' : ''}"><td><button data-method="${id}">${name(id)}</button></td>` +
        keys.map((k) => '<td>' + mono(summary[k], k) + '</td>').join('') +
        '</tr>',
    )
    .join('')
}
function drawTrace() {
  const m = key(),
    n = result.p.steps
  // Show all curves for a short list, otherwise keep baseline and selection legible.
  const rows = entries().filter(
    (r, j) => entries().length <= 5 || r.id === chosen || r.id === '00' || (chosen === '00' && j === 1),
  )
  const all = rows.flatMap((r) => r.series.map((s) => s[m])).filter((v) => v != null)
  const cap = metrics[m][1] === '%' ? 100 : Math.max(1, Math.ceil(Math.max(0, ...all) * 1.06))
  const grid = [0, 0.5, 1]
    .map((f) => `<path d="M0 ${150 - 146 * f} H400" stroke="#344253" stroke-dasharray="4 4"/>`)
    .join('')
  const series = rows
    .map((r) => {
      let open = false
      const d = r.series
        .map((s, i) => {
          if (s[m] == null) {
            open = false
            return ''
          }
          const cmd = open ? 'L' : 'M'
          open = true
          return cmd + (400 * i) / (n - 1) + ' ' + (150 - (146 * s[m]) / cap)
        })
        .join(' ')
      return `<path d="${d}" stroke="${chartColor(r.id)}" stroke-linejoin="round" vector-effect="non-scaling-stroke" stroke-width="${r.id === chosen ? 2.7 : 1.7}" opacity="${r.id === chosen || r.id === '00' ? 1 : 0.65}"/>`
    })
    .join('')
  $('trace').innerHTML =
    `<div class="axis"><span>${cap}</span><span>${fmt(cap / 2, cap % 2 ? 1 : 0)}</span><span>0</span></div>
    <svg role="img" aria-label="全网${metrics[m][0]}随时间变化" viewBox="0 0 400 154" preserveAspectRatio="none" fill="none">${grid}${series}<path id="guideTime" stroke="#cad6e6" stroke-dasharray="3 3"/></svg>`
  $('traceLegend').innerHTML = rows
    .map(
      (r) =>
        `<button data-method="${r.id}" aria-pressed="${r.id === chosen}"><i style="background:${chartColor(r.id)}"></i>${name(r.id)} <b id="value${r.id}"></b></button>`,
    )
    .join('')
  const chart = $('trace').querySelector('svg')
  const seek = (e) => {
    const rect = chart.getBoundingClientRect()
    setStep(Math.round(((e.clientX - rect.left) / rect.width) * (n - 1)))
  }
  chart.onpointerdown = (e) => {
    chart.setPointerCapture(e.pointerId)
    seek(e)
  }
  chart.onpointermove = (e) => {
    if (e.buttons) seek(e)
  }
}
function setStep(i) {
  index = Math.max(0, Math.min(result.p.steps - 1, i))
  const s = selected().series[index],
    f = s.focus
  for (const x of ['slot', 'replaySlider']) $(x).value = index
  $('prevStep').disabled = index === 0
  $('nextStep').disabled = index === result.p.steps - 1
  $('guideTime').setAttribute('d', 'M' + (400 * index) / (result.p.steps - 1) + ' 0 V154')
  setText('tickLabel', 'T + ' + index * dt + ' s · ' + metrics[key()][1])
  for (const row of entries())
    if ($('value' + row.id)) setText('value' + row.id, mono(row.series[index][key()]))
  setText('timeLabel', 'T + ' + index * dt + ' s')
  const chain = f.path.length ? f.path : [result.p.src, result.p.dst]
  $('focusRow').innerHTML = chain
    .map((a, k) => `<span class="${!k || k === chain.length - 1 ? 'end' : ''}">${starLabel(a)}</span>`)
    .join(f.path.length ? '<i>→</i>' : '<i>不可达</i>')
  setText(
    'focusStats',
    '已断开 ' +
      s.failed +
      ' 条链路 · 本流需求 ' +
      fmt(f.rate, 1) +
      ' Mbps · 已交付 ' +
      fmt(f.amount, 1) +
      ' Mbps' +
      (f.delay != null ? ' · 时延 ' + fmt(f.delay) + ' ms' : '') +
      (f.computeAt != null ? ' · 计算节点 ' + starLabel(f.computeAt) : ''),
  )
}
function exportRun() {
  const columns = Object.keys(metrics),
    p = result.p
  const records = [
    [
      '类型',
      '策略编号',
      '算法',
      '星座',
      '起点',
      '终点',
      '起始秒',
      '时隙数',
      '时隙秒',
      '流数',
      '负载百分比',
      '平均断链百分比',
      '时限ms',
      '种子',
      '相对时间s',
      ...columns.map(titles),
      '全网需求Mbps',
      '断链数',
      '首流路径',
      '首流需求Mbps',
      '首流交付Mbps',
      '首流时延ms',
    ],
  ]
  for (const row of entries()) {
    for (const [j, data] of [row.summary, ...row.series].entries()) {
      const f = data.focus
      records.push([
        j ? '时隙' : '汇总',
        row.id,
        name(row.id),
        presets[p.preset].name,
        starLabel(p.src),
        starLabel(p.dst),
        p.start,
        p.steps,
        dt,
        p.count,
        p.load,
        p.failure,
        p.deadline,
        p.seed,
        j ? (j - 1) * dt : null,
        ...columns.map((k) => data[k]),
        data.offered,
        data.failed,
        f?.path.map(starLabel).join(' > '),
        f?.rate,
        f?.amount,
        f?.delay,
      ])
    }
  }
  download('leo-benchmark-' + p.seed + '.csv', records)
}
function init() {
  $('lab').innerHTML = labLayout
  presets.forEach((c, i) =>
    $('networkPick').add(new Option(c.name + ' · ' + c.planes * c.perPlane + ' 星', i)),
  )
  for (const k of Object.keys(metrics)) $('metric').add(new Option(titles(k), k))
  $('choices').innerHTML = methods
    .slice(1)
    .map(
      (s) =>
        `<label><input type="checkbox" value="${s.number}"><span>${s.number}　${safe(s.title)}<small>${safe(s.topic)}</small></span></label>`,
    )
    .join('')
  for (const el of $('lab').querySelectorAll('[data-dismiss]'))
    el.onclick = () => el.closest('dialog').close()
  $('networkPick').onchange = () => {
    setNetwork()
    dirty()
  }
  $('originPick').onchange = () => {
    pair()
    dirty()
  }
  $('runForm').oninput = dirty
  $('runForm').onsubmit = (e) => {
    e.preventDefault()
    start()
  }
  $('resetLab').onclick = () => {
    ids = initial.slice()
    fill(defaults)
    start('13')
  }
  $('choose').onclick = showChoices
  $('choices').onchange = checkCount
  $('chosen').onclick = (e) => {
    const id = e.target.dataset.id
    if (id) {
      ids = ids.filter((v) => v !== id)
      chips()
      dirty()
    }
  }
  for (const e of $('lab').querySelectorAll('[data-set]'))
    e.onclick = () => {
      for (const box of $('choices').querySelectorAll('input'))
        box.checked = sets[e.dataset.set].includes(box.value)
      checkCount()
    }
  $('allNow').onclick = () => {
    ids = ['00', ...sets.all]
    chips()
    dirty()
    start('13')
  }
  $('applyChoice').onclick = () => {
    ids = ['00', ...checked()]
    chips()
    $('chooseDialog').close()
    dirty()
    start()
  }
  $('rulesBtn').onclick = () => $('labNotes').showModal()
  $('metric').onchange = paint
  $('scoreHead').onclick = (e) => {
    const k = e.target.dataset.key
    if (k) {
      asc = k === sortKey ? !asc : metrics[k][2]
      sortKey = k
      renderTable()
    }
  }
  for (const id of ['traceLegend', 'scoreBody', 'labBars'])
    $(id).onclick = (e) => {
      const method = e.target.closest('[data-method]')?.dataset.method
      if (method) {
        chosen = method
        paint()
      }
    }
  for (const id of ['slot', 'replaySlider']) $(id).oninput = (e) => setStep(+e.target.value)
  $('replayMethod').onchange = (e) => {
    chosen = e.target.value
    paint()
  }
  $('prevStep').onclick = () => setStep(index - 1)
  $('nextStep').onclick = () => setStep(index + 1)
  $('exportRun').onclick = exportRun
  $('replayGlobe').onclick = () => showReplay(result.p, index, selected(), entries()[0])
  fill(defaults)
}
export function lab(openReplay, options) {
  showReplay = openReplay
  if (!$('controlsLab')) init()
  if (options) {
    cancel()
    if (options.all) {
      ids = ['00', ...sets.all]
      fill(defaults)
      start('13')
      return
    }
    if (options.p) fill({ ...readParams(), ...options.p })
    const id = options.id || '00'
    if (!ids.includes(id)) ids.push(id)
    if (ids.length === 1) ids.push('13')
    chips()
    start(id)
  } else if (!result && !busy) start()
}
