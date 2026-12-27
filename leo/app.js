// SPDX-License-Identifier: AGPL-3.0-only
import { frame, period, position, presets } from './orbit.js'
import * as view from './view.js?v=2'
import { methods, name, archive } from './panels.js'
import { instant, descriptions, scenario } from './network.js'
import { lab } from './lab.js'

const $ = (id) => document.getElementById(id)
const put = (id, value) => {
  const e = $(id)
  if (e.textContent !== String(value)) e.textContent = value
}
const icons = {
  lab: 'M4 4V20H21M9 16V11M14 16V5M19 16V8',
  book: 'M5 3H19V21H5ZM9 7H15M9 11H16M9 15H13',
  globe: 'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M2 12H22M12 2Q3 12 12 22Q21 12 12 2Z',
  table: 'M3 4H21V20H3ZM3 9H21M3 14H21M9 4V20',
  info: 'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M12 11V16M12 7V7.3',
  layers: 'M2 8L12 3L22 8L12 13ZM2 12L12 17L22 12M2 16L12 21L22 16',
  plus: 'M5 12H19M12 5V19',
  minus: 'M5 12H19',
  reset: 'M4 10A8 8 0 1 1 6 18M4 4V10H10',
  pause: 'M6 4H10V20H6ZM14 4H18V20H14Z',
  play: 'M6 4L20 12L6 20Z',
  restart: 'M5 5V19M19 5L8 12L19 19Z',
  constellation:
    'M3 7H17M3 17H7M13 17H21M21 7H22M15 7A3 3 0 1 0 21 7A3 3 0 1 0 15 7M7 17A3 3 0 1 0 13 17A3 3 0 1 0 7 17',
  sat: 'M8 10L12 6L18 12L14 16ZM12 5L16 1L22 7L18 11M8 11L4 15L10 21L14 17M11 14L7 18M5 19L3 21M8 7Q3 7 3 12',
  focus:
    'M4 12A8 8 0 1 1 20 12A8 8 0 1 1 4 12M1 12H6M18 12H23M12 1V6M12 18V23M10 12A2 2 0 1 0 14 12A2 2 0 1 0 10 12',
  prev: 'M15 5L8 12L15 19',
  next: 'M9 5L16 12L9 19',
  path: 'M7 6H17Q22 6 22 10T17 14H8Q3 14 3 18T8 22H14M2 6A2.5 2.5 0 1 0 7 6A2.5 2.5 0 1 0 2 6M14 22A2.5 2.5 0 1 1 19 22A2.5 2.5 0 1 1 14 22',
  code: 'M8 6L2 12L8 18M16 6L22 12L16 18M14 3L10 21',
  close: 'M5 5L19 19M5 19L19 5',
}
const svg = (key) =>
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[key] + '"/></svg>'
document
  .querySelectorAll('[data-i]')
  .forEach((e) => e.insertAdjacentHTML('afterbegin', svg(e.dataset.i)))

let pane = 'orbit',
  replay = null,
  incoming = null
let config,
  cycle,
  now = 0,
  selected,
  scene,
  best,
  playing = true,
  table = false,
  flat = false
let lastTime = 0,
  prevTable = -1,
  prevPath = '',
  renderPending = false
const fmt = (v, n = 2) =>
  v.toLocaleString('en-US', { maximumFractionDigits: n, minimumFractionDigits: n })
const clock = (s) =>
  [s / 3600, (s / 60) % 60, s % 60].map((t) => String(Math.floor(t)).padStart(2, '0')).join(':')
const latText = (s) => fmt(Math.abs(s.lat)) + '° ' + (s.lat < 0 ? 'S' : 'N')
const lonText = (s) => fmt(Math.abs(s.lon)) + '° ' + (s.lon < 0 ? 'W' : 'E')
const pressed = (id, v) => $(id).setAttribute('aria-pressed', v)
const layers = () => ({
  tracks: $('tracks').checked,
  links: $('links').checked,
  names: $('names').checked,
})
function redraw() {
  if (pane === 'orbit' && scene && best)
    view.draw(config, now, scene, selected, best.path, layers(), replay?.base.path)
}
function schedule() {
  if (renderPending) return
  renderPending = true
  requestAnimationFrame(() => {
    renderPending = false
    redraw()
  })
}
function updateScene() {
  scene = frame(config, now)
  const id = $('algorithm').value
  if (replay) {
    scene.links = replay.active
    best = { ...replay.focus, ms: replay.focus.propagation }
  } else best = instant(id, +$('preset').value, now, scene, selected, +$('target').value)
  $('legendRef').hidden = !(
    replay &&
    id !== '00' &&
    replay.base.path.length &&
    replay.base.path.join() !== best.path.join()
  )
  put('legendRoute', id === '00' ? '最短路径' : '所选路径')
  const s = scene.sats[selected]
  put('edgeCount', scene.links.length)
  put('elapsed', clock(now))
  $('time').value = now % cycle
  $('time').style.setProperty('--pos', (100 * (now % cycle)) / cycle + '%')
  $('time').setAttribute('aria-valuetext', clock(now))
  put('current', s.id)
  put('lat', latText(s))
  put('lon', lonText(s))
  const x = 3 + (294 * (now % cycle)) / cycle,
    y = 39 - (32 * s.lat) / config.inclination
  $('guide').setAttribute('d', 'M' + x + ' 3V75')
  $('cursor').setAttribute('cx', x)
  $('cursor').setAttribute('cy', y)
  const available = best.path.length > 1
  $('legendRoute').hidden = !available
  put(
    'pathSummary',
    available
      ? best.path.length - 1 + ' 跳 · ' + fmt(best.km, 0) + ' km · ' + fmt(best.ms) + ' ms'
      : '当前无可达路径',
  )
  const signature = best.path.join('-')
  if (prevPath !== signature) {
    $('pathList').innerHTML = best.path.map((n) => '<span>' + scene.sats[n].id + '</span>').join(' → ')
    prevPath = signature
  }
  if (table && performance.now() - prevTable > 350) updateTable()
  redraw()
}
function chart() {
  const s = scene.sats[selected]
  let path = ''
  for (let i = 0; i <= 120; i++) {
    const { lat } = position(config, s.plane, s.slot, (i * cycle) / 120)
    path +=
      (i ? 'L' : 'M') +
      (3 + (294 * i) / 120).toFixed(2) +
      ' ' +
      (39 - (32 * lat) / config.inclination).toFixed(2)
  }
  $('curve').setAttribute('d', path)
  $('under').setAttribute('d', path + 'V77H3Z')
}
function select(i) {
  leaveReplay()
  if (i === +$('target').value) $('target').value = String(selected)
  selected = i
  for (const opt of $('target').options) opt.disabled = +opt.value === selected
  chart()
  updateScene()
  if (table) updateTable()
}
function setConfig(i) {
  leaveReplay()
  config = presets[i]
  now = 0
  cycle = period(config)
  scene = frame(config, now)
  $('time').max = cycle
  $('time').step = 'any'
  $('ticks').innerHTML = Array.from(
    { length: 5 },
    (_, j) => '<span>' + clock((cycle * j) / 4) + '</span>',
  ).join('')
  put('count', scene.sats.length)
  put('planes', config.planes)
  put('alt', config.altitude + ' km')
  put('inc', config.inclination + '°')
  put('cycle', '周期 ' + fmt(cycle / 60, 1) + ' 分钟')
  $('target').replaceChildren(...scene.sats.map((s, j) => new Option(s.id, j)))
  $('target').value = '2'
  $('filter').value = ''
  makeRows()
  select(Math.round(config.planes / 4) * config.perPlane + 1)
  if (i === 0) view.reset()
  else view.focus(scene.sats[selected])
}
const body = document.querySelector('tbody')
function makeRows() {
  body.innerHTML = scene.sats
    .map(
      (s, i) =>
        '<tr><td><button data-id="' +
        i +
        '">' +
        s.id +
        '</button></td><td>' +
        String(s.plane + 1).padStart(2, '0') +
        '</td><td></td><td></td><td>' +
        s.altitude +
        ' km</td><td></td></tr>',
    )
    .join('')
}
function updateTable() {
  prevTable = performance.now()
  let count = 0
  const degrees = Array(scene.sats.length).fill(0)
  for (const link of scene.links) {
    degrees[link.a]++
    degrees[link.b]++
  }
  const term = $('filter').value.trim().toUpperCase()
  scene.sats.forEach((s, i) => {
    const row = body.rows[i]
    row.hidden = !s.id.includes(term)
    if (row.hidden) return
    count++
    row.classList.toggle('chosen', i === selected)
    row.cells[2].textContent = latText(s)
    row.cells[3].textContent = lonText(s)
    row.cells[5].textContent = degrees[i]
  })
  put('total', count + ' 颗')
  $('noResults').hidden = count !== 0
}
function showList(v) {
  table = v
  $('catalog').hidden = !v
  $('sky').hidden = v
  pressed('mainView', !v)
  pressed('listView', v)
  if (v) updateTable()
  else schedule()
}
function mode(v) {
  flat = v
  pressed('flat', v)
  pressed('sphere', !v)
  $('camera').hidden = v
  view.setFlat(v)
}
function locate() {
  if (pane !== 'orbit') go('orbit')
  mode(false)
  view.focus(scene.sats[selected])
  if ($('sky').getBoundingClientRect().top < 0) window.scrollTo({ top: 0, behavior: 'smooth' })
}
function play() {
  leaveReplay()
  playing = !playing
  $('play').title = playing ? '暂停' : '播放'
  $('play').setAttribute('aria-label', $('play').title)
  $('play').innerHTML = svg(playing ? 'pause' : 'play')
  lastTime = performance.now()
}
function layerMenu(visible) {
  $('layerMenu').hidden = !visible
  $('layers').setAttribute('aria-expanded', visible)
}
methods.forEach((s) =>
  $('algorithm').add(
    new Option(s.number === '00' ? 'Dijkstra · 最短距离' : s.number + ' · ' + s.title, s.number),
  ),
)
$('algorithm').value = '00'
$('algorithm').onchange = () => {
  leaveReplay()
  updateScene()
}
$('policyBtn').onclick = () => {
  const id = $('algorithm').value
  put('policyName', name(id) + ' · 网页策略')
  put('policyContent', descriptions[id])
  $('relatedStudy').hidden = id === '00'
  $('relatedStudy').href = '#results/' + id
  $('policyInfo').showModal()
}
$('policyClose').onclick = $('relatedStudy').onclick = () => $('policyInfo').close()
presets.forEach((c, i) => $('preset').add(new Option(c.name, i)))
$('preset').onchange = (e) => setConfig(+e.target.value)
$('target').onchange = () => {
  leaveReplay()
  updateScene()
}
$('play').onclick = play
$('rewind').onclick = () => {
  leaveReplay()
  now = 0
  updateScene()
}
$('time').oninput = (e) => {
  leaveReplay()
  now = Number(e.target.value)
  lastTime = performance.now()
  updateScene()
}
$('focus').onclick = locate
$('prev').onclick = () => {
  select((selected + scene.sats.length - 1) % scene.sats.length)
  if (!table && !flat) view.focus(scene.sats[selected])
}
$('next').onclick = () => {
  select((selected + 1) % scene.sats.length)
  if (!table && !flat) view.focus(scene.sats[selected])
}
$('about').onclick = () => $('help').showModal()
$('close').onclick = () => $('help').close()
$('help').onclick = (e) => {
  if (e.target !== $('help')) return
  const box = e.target.getBoundingClientRect()
  if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
    e.target.close()
}
function leaveReplay() {
  if (!replay) return
  replay = null
  now = now % cycle
  $('previewState').hidden = true
  $('legendRef').hidden = true
  put('toLab', '加入对比 →')
  $('quickLab').innerHTML = svg('lab') + '对比算法'
  put('pathUnit', '即时 · 传播时延')
}
function openReplay(p, index, row, base) {
  if (playing) play()
  leaveReplay()
  $('preset').value = p.preset
  $('algorithm').value = row.id
  setConfig(p.preset)
  selected = p.src
  $('target').value = p.dst
  for (const opt of $('target').options) opt.disabled = +opt.value === selected
  const net = scenario(p, index)
  now = net.t
  replay = { active: net.active, focus: row.series[index].focus, base: base.series[index].focus }
  $('previewState').hidden = false
  const f = replay.focus
  put('pathUnit', '回放 · 传播时延')
  put(
    'previewState',
    '实验回放 · T + ' +
      (net.t - p.start).toFixed(0) +
      ' s · ' +
      fmt(f.amount, 1) +
      ' Mbps' +
      (f.delay == null ? ' · 未交付' : ' · 含排队 ' + fmt(f.delay) + ' ms') +
      '。播放或更改选路将退出回放。',
  )
  put('toLab', '返回对比 →')
  $('quickLab').innerHTML = svg('lab') + '返回对比'
  chart()
  updateScene()
  mode(true)
  go('orbit')
}
function go(page) {
  if (location.hash !== '#' + page) history.pushState(null, '', '#' + page)
  navigate()
}
function navigate() {
  const [part, id] = location.hash.slice(1).split('/')
  pane = ['lab', 'results', 'list'].includes(part) ? part : 'orbit'
  const orbit = pane === 'orbit' || pane === 'list'
  $('orbital').hidden = !orbit
  $('lab').hidden = pane !== 'lab'
  $('results').hidden = pane !== 'results'
  for (const [btn, part] of [
    ['main', 'orbit'],
    ['list', 'list'],
    ['lab', 'lab'],
    ['results', 'results'],
  ])
    pressed(btn + 'View', pane === part)
  if (orbit) showList(pane === 'list')
  if (pane === 'lab') {
    lab(openReplay, incoming ?? (id === 'all' ? { all: true } : null))
    incoming = null
  }
  if (pane === 'results')
    archive(id, (method) => {
      incoming = { id: method }
      go('lab')
    })
  lastTime = performance.now()
  window.scrollTo(0, 0)
}
$('quickLab').onclick = $('toLab').onclick = () => {
  if (!replay)
    incoming = {
      id: $('algorithm').value,
      p: { start: +now.toFixed(3), preset: +$('preset').value, src: selected, dst: +$('target').value },
    }
  go('lab')
}
$('mainView').onclick = () => go('orbit')
$('listView').onclick = () => go('list')
$('labView').onclick = () => go('lab')
$('resultsView').onclick = () => go('results/' + ($('projectPick')?.value || '13'))
window.addEventListener('hashchange', navigate)

$('filter').oninput = updateTable
body.onclick = (e) => {
  const b = e.target.closest('button')
  if (b) {
    select(+b.dataset.id)
    locate()
  }
}
$('sphere').onclick = () => mode(false)
$('flat').onclick = () => mode(true)
$('plus').onclick = () => view.scale(1.2)
$('minus').onclick = () => view.scale(1 / 1.2)
$('home').onclick = view.reset
$('layers').onclick = () => layerMenu($('layerMenu').hidden)
$('layerMenu').onchange = schedule
document.addEventListener('click', (e) => {
  if (!e.target.closest('#mapTools')) layerMenu(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') layerMenu(false)
  if (
    (pane === 'orbit' || pane === 'list') &&
    !document.querySelector('dialog[open]') &&
    e.code === 'Space' &&
    !$('help').open &&
    !e.target.closest('button,select,input,a')
  ) {
    e.preventDefault()
    if (!e.repeat) play()
  }
})
document.addEventListener('visibilitychange', () => {
  lastTime = performance.now()
})
function tick(ts) {
  const elapsed = ts - lastTime
  if ((pane === 'orbit' || pane === 'list') && playing && elapsed >= 50 && !document.hidden) {
    now = (now + (Math.min(elapsed, 500) * Number($('speed').value)) / 1000) % cycle
    lastTime = ts
    updateScene()
  }
  requestAnimationFrame(tick)
}
setConfig(0)
view.connect(schedule, select)
navigate()
lastTime = performance.now()
requestAnimationFrame(tick)
