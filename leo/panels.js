// SPDX-License-Identifier: AGPL-3.0-only
import { studies } from './studies/data.js'
import { descriptions } from './network.js'

export const $ = (id) => document.getElementById(id)
export const methods = [{ number: '00', title: 'Dijkstra', topic: '最短距离基线' }, ...studies]
export const name = (id) => methods[+id].title
export const fmt = (n, digits = 2) =>
  n == null
    ? '—'
    : n.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const safe = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x],
  )
export const colors = [
  '#839bc5',
  '#68e6d1',
  '#fbb16c',
  '#b79bff',
  '#74b5ff',
  '#ee81ad',
  '#d2dc7b',
  '#5bd3f4',
  '#ff9b7b',
  '#adbcff',
  '#71dac0',
  '#9fd68a',
  '#8bceff',
  '#efab52',
  '#ef88ad',
  '#b1a7ff',
  '#d4d584',
  '#54d6e8',
  '#ff9681',
  '#81caae',
]
export function download(filename, rows) {
  const csv = rows
    .map((row) => row.map((cell) => '"' + String(cell ?? '').replaceAll('"', '""') + '"').join(','))
    .join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
export function bars(items, percent = false, digits = 2, clickable = false) {
  const max = percent ? 100 : Math.max(0.000001, ...items.map((v) => Math.abs(v.value || 0)))
  const tag = clickable ? 'button' : 'div'
  return items
    .map(
      ({
        id,
        label,
        value,
        color,
        active,
      }) => `<${tag} class="meter" ${clickable ? 'data-method="' + id + '" aria-pressed="' + active + '"' : ''}>
    <span>${safe(label)}</span><i><b style="width:${Math.min((Math.abs(value || 0) / max) * 100, 100)}%;background:${color}"></b></i><strong>${fmt(value, digits)}</strong>
  </${tag}>`,
    )
    .join('')
}
export function archive(id, onCompare) {
  const s = studies.find((v) => v.number === id) || studies[0]
  if (!$('projectLinks')) {
    $('results').innerHTML = `
    <div class="projectIndex card">
      <div class="row"><h2>复现项目</h2><small>19 项</small></div>
      <input type="search" aria-label="搜索项目" placeholder="搜索项目或研究方向" id="projectFilter">
      <div id="projectLinks">${studies.map((v) => `<a href="#results/${v.number}" data-n="${v.number}"><b>${v.number}</b><span>${safe(v.title)}<small>${safe(v.topic)}</small></span></a>`).join('')}</div>
      <p hidden id="emptySearch">没有匹配的项目</p>
    </div>
    <div class="projectPage">
     <select id="projectPick" aria-label="选择复现项目">${studies.map((v) => `<option value="${v.number}">${v.number} · ${safe(v.title)}</option>`).join('')}</select>
     <div id="studyBody"></div>
    </div>`
    $('projectFilter').oninput = () => {
      const query = $('projectFilter').value.trim().toLowerCase()
      let match = 0
      for (const a of $('projectLinks').children) {
        a.hidden = !a.textContent.toLowerCase().includes(query)
        if (!a.hidden) match++
      }
      $('emptySearch').hidden = match > 0
    }
    $('projectPick').onchange = () => {
      location.hash = 'results/' + $('projectPick').value
    }
  }
  for (const link of $('projectLinks').children)
    link.setAttribute('aria-current', link.dataset.n === s.number ? 'page' : 'false')
  const active = $('projectLinks').querySelector('[aria-current=page]')
  if (active.hidden) {
    $('projectFilter').value = ''
    $('projectFilter').oninput()
  }
  const box = $('projectLinks')
  if (
    active.offsetTop < box.scrollTop ||
    active.offsetTop + active.offsetHeight > box.scrollTop + box.clientHeight
  )
    box.scrollTop = active.offsetTop - box.clientHeight / 2
  $('projectPick').value = s.number
  $('studyBody').innerHTML = `
    <div class="row titleRow">
      <div><div class="eyebrow">项目 ${s.number} &nbsp; / &nbsp; ${safe(s.topic)}</div><h1>${safe(s.title)}</h1></div>
      <button class="primary" id="compareProject">加入统一仿真 <span aria-hidden="true">→</span></button>
    </div>
    <div class="card studyChart">
     <div class="row"><h2>${safe(s.question)}</h2><select aria-label="切换实验图表" id="chartPick">${s.charts.map((c, i) => `<option value="${i}">${safe(c.name)}</option>`).join('')}</select></div>
     <p class="caption">${safe(s.setup)}</p>
     <div class="row chartHead"><h3 id="chartTitle"></h3><button class="textLink" id="exportChart">导出 CSV ↓</button></div>
     <div id="studyBars"></div>
     <p id="chartContext" class="caption"></p>
    </div>
    <div class="studyGrid">
      <section class="card"><h2>主图解读</h2><p>${safe(s.insight)}</p><p>${safe(s.detail)}</p><p class="caption">${safe(s.limits)}</p></section>
      <section class="card"><h2>实现范围</h2><p>${safe(s.mode)}。${safe(s.explanation)}</p><h3>网页仿真版</h3><p>${safe(descriptions[s.number])}</p></section>
    </div>
    <div class="studyFoot">
      <a href="${safe(s.source)}" rel="noopener" target="_blank">GitHub · ${s.version.slice(0, 9)} ↗</a>
      <a href="./studies/report.pdf#page=${Number(s.number) + 2}" rel="noopener" target="_blank">查看分析报告 ↗</a>
      <a href="./studies/metrics.csv" download>下载 19 项主图数据 ↓</a>
    </div>
    <p class="caption archiveNote">本页展示此前复现的实验记录。不同项目的输入和统计窗口各异，跨项目比较请使用统一仿真。</p>`
  const draw = () => {
    const chart = s.charts[+$('chartPick').value]
    $('chartTitle').textContent = chart.metric + (chart.lower ? ' ↓' : ' ↑')
    $('chartContext').textContent = chart.note
    $('studyBars').innerHTML = bars(
      chart.labels.map((label, j) => ({
        label,
        value: chart.values[j],
        color: colors[j === 0 ? 0 : 1],
      })),
      chart.metric.includes('%'),
      s.number === '18' || Math.max(...chart.values) < 2 ? 3 : 2,
    )
    $('exportChart').onclick = () =>
      download('leo-' + s.number + '-chart-' + $('chartPick').value + '.csv', [
        ['项目', '场景', '指标', '策略', '数值', '统计说明', '来源'],
        ...chart.labels.map((l, j) => [
          s.title,
          chart.name,
          chart.metric,
          l,
          chart.values[j],
          chart.note,
          s.source,
        ]),
      ])
  }
  $('chartPick').onchange = draw
  draw()
  $('compareProject').onclick = () => onCompare(s.number)
}
