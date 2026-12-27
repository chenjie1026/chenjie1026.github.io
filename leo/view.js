// SPDX-License-Identifier: AGPL-3.0-only
// 经纬度与球面投影使用同一正交相机。底图只在视角变化时绘制。
import { position } from './orbit.js'
const TAU = Math.PI * 2,
  D = Math.PI / 180
const cap = (x, min, max) => Math.max(min, Math.min(x, max))
const wrap = (x) => ((((x + 180) % 360) + 360) % 360) - 180
const sky = document.querySelector('#sky'),
  surface = document.querySelector('#earth')
const canvas = document.querySelector('#overlay'),
  ctx = canvas.getContext('2d')
const earth = surface.getContext('2d', { alpha: true })
let w = 0,
  h = 0,
  cx,
  cy,
  R,
  pixel = 1,
  flat = false,
  zoom = 1,
  lon = 103,
  lat = 22
let texture,
  dirty = true,
  pts = [],
  dragging = false,
  hovered = -1,
  repaint = () => {}
let sl, cl, rect
const image = new Image()
image.onload = () => {
  const temp = document.createElement('canvas')
  temp.width = image.width
  temp.height = image.height
  const g = temp.getContext('2d')
  g.drawImage(image, 0, 0)
  texture = g.getImageData(0, 0, temp.width, temp.height).data
  dirty = true
  repaint()
}
image.onerror = () => {
  document.querySelector('#message').hidden = false
  document.querySelector('#message').textContent = '底图未加载，仍可查看卫星位置。'
}
image.src = './earth-blue-marble.jpg'

function backdrop() {
  const mobile = w < 560
  cx = w / 2
  cy = h / 2 + (mobile ? 8 : 5)
  sl = Math.sin(lat * D)
  cl = Math.cos(lat * D)
  R = Math.min(w * (mobile ? 0.384 : 0.414), (h - (mobile ? 80 : 36)) * 0.404) * zoom
  const mw = Math.min(w - 14, (h - 116) * 2)
  rect = { left: cx - mw / 2, top: cy - mw / 4, width: mw, height: mw / 2 }
  earth.clearRect(0, 0, w, h)
  let seed = 724
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 0; i < (w * h) / 660; i++) {
    const size = 0.4 + random() ** 3 * 1.4
    earth.fillStyle = 'rgba(180,209,251,' + (0.15 + random() ** 2 * 0.67) + ')'
    earth.fillRect(random() * w, random() * h, size, size)
  }
  if (flat) {
    const { left, top, width, height } = rect
    if (texture) earth.drawImage(image, left, top, width, height)
    earth.fillStyle = 'rgba(2,16,38,.31)'
    earth.fillRect(left, top, width, height)
    earth.strokeStyle = '#b4d3ff26'
    earth.lineWidth = 0.7
    earth.beginPath()
    for (let k = 0; k <= 12; k++) {
      let x = left + (width * k) / 12
      earth.moveTo(x, top)
      earth.lineTo(x, top + height)
    }
    for (let k = 0; k <= 6; k++) {
      let y = top + (height * k) / 6
      earth.moveTo(left, y)
      earth.lineTo(left + width, y)
    }
    earth.stroke()
    return
  }
  let halo = earth.createRadialGradient(cx, cy, R * 0.995, cx, cy, R * 1.25)
  for (let [stop, c] of [
    [0, '#a6dcff'],
    [0.04, '#4a99f999'],
    [0.14, '#2088ee48'],
    [0.55, '#1261ab12'],
    [1, '#136ed700'],
  ])
    halo.addColorStop(stop, c)
  earth.fillStyle = halo
  earth.fillRect(0, 0, w, h)
  // 直接求视线与单位球面交点，再按反旋转矩阵定位 NASA 等距圆柱影像。
  // 拖动时降低贴图采样分辨率，松手回到屏幕分辨率。
  const f = Math.min(pixel, dragging ? 0.75 : 2, 1700 / (2 * R))
  const n = Math.max(2, Math.round(2 * R * f))
  const tile = document.createElement('canvas')
  tile.width = tile.height = n
  const t = tile.getContext('2d'),
    rgb = t.createImageData(n, n),
    buf = rgb.data
  const W = image.naturalWidth,
    H = image.naturalHeight
  for (let j = 0; j < n; j++) {
    const y = 1 - ((j + 0.5) * 2) / n,
      r2 = 1 - y * y
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) * 2) / n - 1
      if (x * x > r2) continue
      const z = Math.sqrt(r2 - x * x)
      const latitude = Math.asin(cap(y * cl + z * sl, -1, 1))
      const longitude = Math.atan2(x, z * cl - y * sl) + lon * D
      const u = Math.floor((longitude / TAU + 1.5) * W) % W,
        v = cap(Math.floor((0.5 - latitude / Math.PI) * H), 0, H - 1)
      const src = (v * W + u) * 4,
        p = (j * n + i) * 4
      const light = 0.43 + 0.59 * Math.max(0, -0.52 * x + 0.63 * y + 0.59 * z)
      const edge = (1 - z) ** 3
      const r = texture ? texture[src] : 17,
        g = texture ? texture[src + 1] : 56,
        b = texture ? texture[src + 2] : 91
      buf[p] = r * light * 0.88 + edge * 96
      buf[p + 1] = g * light + edge * 160 + 4
      buf[p + 2] = b * light + edge * 225 + 16
      buf[p + 3] = 255
    }
  }
  t.putImageData(rgb, 0, 0)
  earth.drawImage(tile, cx - R, cy - R, 2 * R, 2 * R)
}
function project(p, alt) {
  if (flat)
    return {
      x: rect.left + ((p.lon + 180) / 360) * rect.width,
      y: rect.top + (0.5 - p.lat / 180) * rect.height,
      z: 1,
      visible: true,
    }
  const a = p.lat * D,
    b = (p.lon - lon) * D,
    r = 1 + alt / 6371
  const X = Math.cos(a) * Math.sin(b),
    Z = Math.cos(a) * Math.cos(b),
    Y = Math.sin(a)
  const x = r * X,
    y = r * (cl * Y - sl * Z),
    z = r * (sl * Y + cl * Z)
  return { x: cx + x * R, y: cy - y * R, z, visible: z >= 0 || x * x + y * y > 1 }
}
function segment(p, q) {
  if (flat && Math.abs(p.x - q.x) > rect.width / 2) {
    if (p.x > q.x) [p, q] = [q, p]
    const distance = p.x + rect.width - q.x
    if (distance <= 0) return
    const y = p.y + ((q.y - p.y) * (p.x - rect.left)) / distance
    ctx.moveTo(p.x, p.y)
    ctx.lineTo(rect.left, y)
    ctx.moveTo(rect.left + rect.width, y)
    ctx.lineTo(q.x, q.y)
  } else if (p.visible && q.visible) {
    // 检查线段中间点，避免在球体背面穿透显示。
    if (!flat && p.z + q.z < 0 && ((p.x + q.x) / 2 - cx) ** 2 + ((p.y + q.y) / 2 - cy) ** 2 < R * R)
      return
    ctx.moveTo(p.x, p.y)
    ctx.lineTo(q.x, q.y)
  }
}
function dot(p, size, color) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(p.x, p.y, size, 0, TAU)
  ctx.fill()
}
function tag(p, text, active) {
  ctx.font = 'bold 12px monospace'
  const width = ctx.measureText(text).width + 16
  let x = cap(p.x + 13, 4, w - width - 5),
    y = cap(p.y - 33, 4, h - 30)
  ctx.fillStyle = '#08121af2'
  ctx.strokeStyle = active ? '#ffb766aa' : '#9aebfb77'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(x, y, width, 24, 5)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = active ? '#ffc787' : '#c8f5ff'
  ctx.fillText(text, x + 8, y + 16)
}
export function draw(config, t, frame, selected, path, layers, reference) {
  if (!w || !h || sky.hidden) return
  if (dirty) {
    backdrop()
    dirty = false
  }
  ctx.clearRect(0, 0, w, h)
  if (layers.tracks) {
    for (let plane = 0; plane < config.planes; plane++) {
      const active = frame.sats[selected].plane === plane
      ctx.beginPath()
      let last
      for (let k = 0; k <= 180; k++) {
        const now = project(position(config, plane, (k * config.perPlane) / 180, t), config.altitude)
        if (last) segment(last, now)
        last = now
      }
      ctx.lineWidth = active ? 1.35 : 0.9
      ctx.strokeStyle = active ? '#ffb664bd' : '#95daff68'
      ctx.stroke()
    }
  }
  pts = frame.sats.map((s) => project(s, s.altitude))
  if (layers.links) {
    ctx.beginPath()
    for (let e of frame.links) segment(pts[e.a], pts[e.b])
    ctx.strokeStyle = '#58f4d965'
    ctx.lineWidth = 0.85
    ctx.stroke()
  }
  if (reference?.length && reference.join() !== path.join()) {
    ctx.save()
    ctx.setLineDash([7, 5])
    ctx.strokeStyle = '#bad0ff'
    ctx.lineWidth = 2.3
    ctx.beginPath()
    for (let i = 1; i < reference.length; i++) segment(pts[reference[i - 1]], pts[reference[i]])
    ctx.stroke()
    ctx.restore()
  }
  ctx.lineWidth = 2.4
  ctx.strokeStyle = '#ffb662'
  ctx.beginPath()
  for (let i = 1; i < path.length; i++) segment(pts[path[i - 1]], pts[path[i]])
  ctx.stroke()
  pts.forEach((p, i) => {
    if (!p.visible) return
    const route = path.includes(i),
      active = i === selected || i === hovered
    dot(p, active ? 11 : 5, route ? '#ffb36044' : '#44cdff46')
    dot(p, active ? 6.4 : 3.5, '#06182b')
    dot(p, active ? 5 : 2.55, route ? '#ffb664' : '#92edff')
    if (active) {
      ctx.strokeStyle = route ? '#ffbf76' : '#a1faff'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(p.x, p.y, 10, 0, TAU)
      ctx.stroke()
    }
    if (layers.names && !active) {
      ctx.fillStyle = '#d0f2ff'
      ctx.font = '11px monospace'
      ctx.fillText(frame.sats[i].id.slice(4), p.x + 6, p.y - 6)
    }
  })
  for (let i of [selected, hovered === selected ? -1 : hovered]) {
    if (pts[i]?.visible) tag(pts[i], frame.sats[i].id, i === selected)
  }
}
function change() {
  dirty = true
  repaint()
}
export function focus(p) {
  lon = p.lon
  lat = p.lat
  zoom = 1
  change()
}
export function reset() {
  zoom = 1
  lon = 103
  lat = 22
  change()
}
export function scale(ratio) {
  zoom = cap(zoom * ratio, 0.64, 2.35)
  change()
}
export function setFlat(state) {
  flat = state
  hovered = -1
  change()
}
export function connect(render, pick) {
  repaint = render
  new ResizeObserver(() => {
    const a = sky.getBoundingClientRect()
    if (!a.width || !a.height) return
    w = a.width
    h = a.height
    pixel = Math.min(window.devicePixelRatio || 1, 2)
    for (let c of [canvas, surface]) {
      c.width = Math.round(w * pixel)
      c.height = Math.round(h * pixel)
      c.getContext('2d').setTransform(pixel, 0, 0, pixel, 0, 0)
    }
    change()
  }).observe(sky)
  const touches = new Map()
  let origin,
    move = false
  function nearest(e) {
    let best = e.pointerType === 'touch' ? 20 : 12,
      id = -1
    const r = canvas.getBoundingClientRect()
    pts.forEach((p, i) => {
      const d = Math.hypot(e.clientX - r.left - p.x, e.clientY - r.top - p.y)
      if (p.visible && d < best) {
        best = d
        id = i
      }
    })
    return id
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    touches.set(e.pointerId, e)
    origin = e
    move = touches.size > 1
    hovered = -1
  }
  canvas.onpointermove = (e) => {
    const prev = touches.get(e.pointerId)
    if (!prev) {
      const id = nearest(e)
      if (id !== hovered) {
        hovered = id
        canvas.style.cursor = id < 0 ? 'grab' : 'pointer'
        repaint()
      }
      return
    }
    touches.set(e.pointerId, e)
    if (Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) > 4) move = true
    if (!move || flat) return
    dragging = true
    if (touches.size > 1) {
      const next = [...touches.values()].find((v) => v.pointerId !== e.pointerId)
      const distance = (p) => Math.hypot(p.clientX - next.clientX, p.clientY - next.clientY)
      scale(distance(e) / Math.max(1, distance(prev)))
    } else {
      lon = wrap(lon - ((e.clientX - prev.clientX) * 60) / R)
      lat = cap(lat + ((e.clientY - prev.clientY) * 60) / R, -89, 89)
      change()
    }
  }
  canvas.onpointerleave = () => {
    hovered = -1
    repaint()
  }
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    touches.delete(e.pointerId)
    if (!touches.size) {
      if (!move && e.type === 'pointerup') {
        const n = nearest(e)
        if (n >= 0) pick(n)
      }
      if (dragging) {
        dragging = false
        change()
      }
    }
  }
  canvas.onwheel = (e) => {
    if (flat) return
    e.preventDefault()
    scale(Math.exp(-e.deltaY * 0.0012))
  }
  canvas.onkeydown = (e) => {
    if (flat || !e.key.startsWith('Arrow')) return
    e.preventDefault()
    lon = wrap(lon + (e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0))
    lat = cap(lat + (e.key === 'ArrowUp' ? 10 : e.key === 'ArrowDown' ? -10 : 0), -89, 89)
    change()
  }
}
