import { CFG } from "./config"

export type Cell = { x: number; y: number }
export type Level = { size: number; data: number[]; start: Cell; exit: Cell; doors: Cell[][]; chests: Cell[] }

type Room = { x0: number; y0: number; w: number; h: number; cx: number; cy: number }

const rng = (seed: number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DIRS: Cell[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
]

export const bfs = (data: number[], n: number, from: Cell): number[] => {
  const dist = new Array<number>(n * n).fill(-1)
  const queue: Cell[] = [from]
  dist[from.y * n + from.x] = 0
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]
    for (const d of DIRS) {
      const x = c.x + d.x
      const y = c.y + d.y
      if (x < 0 || y < 0 || x >= n || y >= n) continue
      const k = y * n + x
      if (data[k] !== CFG.tileFloor || dist[k] >= 0) continue
      dist[k] = dist[c.y * n + c.x] + 1
      queue.push({ x, y })
    }
  }
  return dist
}

export const generate = (seed: number, chestAvail = CFG.chestMax): Level => {
  const n = CFG.grid
  const rnd = rng(seed)
  const pick = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1))
  const data = new Array<number>(n * n).fill(CFG.tileWall)
  const open = (x: number, y: number) => {
    if (x >= 1 && y >= 1 && x <= n - 2 && y <= n - 2) data[y * n + x] = CFG.tileFloor
  }
  const brush = (x: number, y: number) => {
    open(x, y)
    open(x + 1, y)
    open(x, y + 1)
    open(x + 1, y + 1)
  }

  const L = CFG.lattice
  const rooms: Room[][] = []
  for (let j = 0; j < L; j++) {
    const row: Room[] = []
    for (let i = 0; i < L; i++) {
      const w = pick(CFG.roomMin, CFG.roomMax)
      const h = pick(CFG.roomMin, CFG.roomMax)
      const x0 = 1 + i * CFG.cellSpan + pick(0, CFG.roomMax - w)
      const y0 = 1 + j * CFG.cellSpan + pick(0, CFG.roomMax - h)
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) open(x, y)
      row.push({ x0, y0, w, h, cx: x0 + Math.floor(w / 2) - 1, cy: y0 + Math.floor(h / 2) - 1 })
    }
    rooms.push(row)
  }

  const inRoom = (x: number, y: number) =>
    rooms.some((r) => r.some((q) => x >= q.x0 && x < q.x0 + q.w && y >= q.y0 && y < q.y0 + q.h))

  type Edge = { a: Room; b: Room; horizontal: boolean; i1: number; j1: number; i2: number; j2: number }
  const seen = new Set<string>(["0,0"])
  const stack: [number, number][] = [[0, 0]]
  const edges: Edge[] = []
  while (stack.length) {
    const [i, j] = stack[stack.length - 1]
    const next = DIRS.map((d) => [i + d.x, j + d.y] as [number, number])
      .filter(([a, b]) => a >= 0 && b >= 0 && a < L && b < L && !seen.has(`${a},${b}`))
    if (!next.length) {
      stack.pop()
      continue
    }
    const [a, b] = next[Math.floor(rnd() * next.length)]
    seen.add(`${a},${b}`)
    edges.push({ a: rooms[j][i], b: rooms[b][a], horizontal: b === j, i1: i, j1: j, i2: a, j2: b })
    stack.push([a, b])
  }

  const carveEdge = (a: Room, b: Room, horizontal: boolean) => {
    if (horizontal) {
      for (let x = Math.min(a.cx, b.cx); x <= Math.max(a.cx, b.cx); x++) brush(x, a.cy)
      for (let y = Math.min(a.cy, b.cy); y <= Math.max(a.cy, b.cy); y++) brush(b.cx, y)
    } else {
      for (let y = Math.min(a.cy, b.cy); y <= Math.max(a.cy, b.cy); y++) brush(a.cx, y)
      for (let x = Math.min(a.cx, b.cx); x <= Math.max(a.cx, b.cx); x++) brush(x, b.cy)
    }
  }

  for (const e of edges) carveEdge(e.a, e.b, e.horizontal)

  // развилки: часть оставшихся связей между соседними комнатами — петли и обходы
  const pairKey = (i1: number, j1: number, i2: number, j2: number) => {
    const p = `${i1},${j1}`
    const q = `${i2},${j2}`
    return p < q ? `${p}|${q}` : `${q}|${p}`
  }
  const used = new Set<string>()
  for (const e of edges) used.add(pairKey(e.i1, e.j1, e.i2, e.j2))
  for (let j = 0; j < L; j++) {
    for (let i = 0; i < L; i++) {
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const i2 = i + di
        const j2 = j + dj
        if (i2 >= L || j2 >= L) continue
        const k = pairKey(i, j, i2, j2)
        if (used.has(k)) continue
        if (rnd() > CFG.forkChance) continue
        used.add(k)
        carveEdge(rooms[j][i], rooms[j2][i2], dj === 0)
      }
    }
  }

  // тупики: короткие ветки вглубь стены, чтобы были настоящие развилки
  const stubEnds: Cell[] = []
  const wantStubs = pick(CFG.stubMin, CFG.stubMax)
  for (let s = 0; s < 200 && stubEnds.length < wantStubs; s++) {
    const x = pick(2, n - 3)
    const y = pick(2, n - 3)
    if (data[y * n + x] !== CFG.tileFloor) continue
    const d = DIRS[Math.floor(rnd() * DIRS.length)]
    const len = pick(CFG.stubLenMin, CFG.stubLenMax)
    let ok = true
    for (let t = 1; t <= len; t++) {
      const xx = x + d.x * t
      const yy = y + d.y * t
      if (xx < 2 || yy < 2 || xx > n - 3 || yy > n - 3) {
        ok = false
        break
      }
      if (data[yy * n + xx] === CFG.tileFloor) {
        ok = false
        break
      }
    }
    if (!ok) continue
    for (let t = 1; t <= len; t++) brush(x + d.x * t, y + d.y * t)
    stubEnds.push({ x: x + d.x * len, y: y + d.y * len })
  }

  const want = pick(CFG.chokeMin, CFG.chokeMax)
  let made = 0
  const order = edges.map((e) => ({ e, k: rnd() })).sort((p, q) => p.k - q.k)
  for (const { e } of order) {
    if (made >= want) break
    const { a, b } = e
    const lo = e.horizontal ? Math.min(a.cx, b.cx) : Math.min(a.cy, b.cy)
    const hi = e.horizontal ? Math.max(a.cx, b.cx) : Math.max(a.cy, b.cy)
    const mid = Math.floor((lo + hi) / 2)
    for (let off = 0; off <= hi - lo; off++) {
      const t = mid + (off % 2 ? -1 : 1) * Math.ceil(off / 2)
      if (t < lo || t > hi) continue
      const x = e.horizontal ? t : a.cx + 1
      const y = e.horizontal ? a.cy + 1 : t
      const ox = e.horizontal ? t : a.cx
      const oy = e.horizontal ? a.cy : t
      if (inRoom(x, y) || inRoom(ox, oy)) continue
      if (data[y * n + x] !== CFG.tileFloor || data[oy * n + ox] !== CFG.tileFloor) continue
      const outer = e.horizontal ? data[(y + 1) * n + x] : data[y * n + x + 1]
      const far = e.horizontal ? data[(oy - 1) * n + ox] : data[oy * n + ox - 1]
      if (outer !== CFG.tileWall || far !== CFG.tileWall) continue
      data[y * n + x] = CFG.tileWall
      made++
      break
    }
  }

  const sr = rooms[0][0]
  const start: Cell = { x: sr.cx, y: sr.cy }
  let dist = bfs(data, n, start)
  for (let k = 0; k < data.length; k++) if (data[k] === CFG.tileFloor && dist[k] < 0) data[k] = CFG.tileWall
  dist = bfs(data, n, start)
  let best = 0
  for (let k = 0; k < dist.length; k++) if (dist[k] > dist[best]) best = k
  const exit: Cell = { x: best % n, y: Math.floor(best / n) }

  const walk: Cell[] = [exit]
  let cur = exit
  while (cur.x !== start.x || cur.y !== start.y) {
    let nxt: Cell | null = null
    for (const d of DIRS) {
      const x = cur.x + d.x
      const y = cur.y + d.y
      if (x < 0 || y < 0 || x >= n || y >= n) continue
      if (dist[y * n + x] === dist[cur.y * n + cur.x] - 1) {
        nxt = { x, y }
        break
      }
    }
    if (!nxt) break
    walk.push(nxt)
    cur = nxt
  }
  walk.reverse()

  const isFloor = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && data[y * n + x] === CFG.tileFloor
  const near = (c: Cell, list: Cell[], r: number) => list.some((q) => Math.abs(q.x - c.x) + Math.abs(q.y - c.y) < r)

  const doors: Cell[][] = []
  const wantDoors = pick(CFG.doorMin, CFG.doorMax)
  for (let di = 0; di < wantDoors; di++) {
    const target = Math.floor((walk.length * (di + 1)) / (wantDoors + 1))
    for (let off = 0; off < walk.length; off++) {
      const idx = target + (off % 2 ? -1 : 1) * Math.ceil(off / 2)
      if (idx < 4 || idx > walk.length - 4) continue
      const prev = walk[idx - 1]
      const c = walk[idx]
      const next = walk[idx + 1]
      const ddx = next.x - prev.x
      const ddy = next.y - prev.y
      if (ddx !== 0 && ddy !== 0) continue
      const px = ddx !== 0 ? 0 : 1
      const py = ddx !== 0 ? 1 : 0
      const S: Cell[] = [c]
      for (const sgn of [1, -1]) {
        let k = 1
        while (isFloor(c.x + px * sgn * k, c.y + py * sgn * k) && S.length <= 2) {
          S.push({ x: c.x + px * sgn * k, y: c.y + py * sgn * k })
          k++
        }
      }
      if (S.length > 2) continue
      if (doors.some((d) => d.some((q) => near(q, S, 6)))) continue
      const copy = data.slice()
      for (const s of S) copy[s.y * n + s.x] = CFG.tileWall
      if (bfs(copy, n, start)[exit.y * n + exit.x] >= 0) continue
      doors.push(S)
      break
    }
  }
  const doorCells: Cell[] = []
  for (const d of doors) for (const c of d) doorCells.push(c)

  const deg = new Map<Room, number>()
  for (const e of edges) {
    deg.set(e.a, (deg.get(e.a) ?? 0) + 1)
    deg.set(e.b, (deg.get(e.b) ?? 0) + 1)
  }
  const leaves: Room[] = []
  for (const row of rooms) for (const r of row) if (deg.get(r) === 1 && r !== sr) leaves.push(r)
  const shuffled = leaves.map((r) => ({ r, k: rnd() })).sort((p, q) => p.k - q.k).map((p) => p.r)
  const wantChests = Math.floor(rnd() * (Math.min(chestAvail, CFG.chestMax) + 1))
  const chests: Cell[] = []
  const okSpot = (c: Cell, gap: number) =>
    !near(c, [exit], 3) && !near(c, [start], 4) && !near(c, doorCells, 3) && !near(c, chests, gap)
  for (const r of shuffled) {
    if (chests.length >= wantChests) break
    const cells: Cell[] = []
    for (let y = r.y0; y < r.y0 + r.h; y++) for (let x = r.x0; x < r.x0 + r.w; x++) if (dist[y * n + x] >= 0) cells.push({ x, y })
    cells.sort((p, q) => dist[q.y * n + q.x] - dist[p.y * n + p.x])
    const spot = cells.find((c) => okSpot(c, 3))
    if (spot) chests.push(spot)
  }
  for (const c of stubEnds) {
    if (chests.length >= wantChests) break
    if (okSpot(c, 3)) chests.push(c)
  }
  if (chests.length < wantChests) {
    const all: Cell[] = []
    for (let k = 0; k < dist.length; k++) if (dist[k] >= 0) all.push({ x: k % n, y: Math.floor(k / n) })
    all.sort((p, q) => dist[q.y * n + q.x] - dist[p.y * n + p.x])
    for (const c of all) {
      if (chests.length >= wantChests) break
      if (okSpot(c, 5)) chests.push(c)
    }
  }
  return { size: n, data, start, exit, doors, chests }
}
