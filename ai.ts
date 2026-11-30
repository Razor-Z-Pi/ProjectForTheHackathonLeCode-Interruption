import { CFG } from "./config"
import { Cell } from "./gen"

export const findPath = (data: number[], n: number, from: Cell, to: Cell, extra?: Map<number, number>, pass?: Set<number>): Cell[] | null => {
  const idx = (c: Cell) => c.y * n + c.x
  const h = (c: Cell) => Math.abs(c.x - to.x) + Math.abs(c.y - to.y)
  const g = new Map<number, number>([[idx(from), 0]])
  const prev = new Map<number, number>()
  const closed = new Set<number>()
  const open: { c: Cell; f: number }[] = [{ c: from, f: h(from) }]
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]
  while (open.length) {
    let bi = 0
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i
    const cur = open.splice(bi, 1)[0].c
    const ck = idx(cur)
    if (closed.has(ck)) continue
    closed.add(ck)
    if (cur.x === to.x && cur.y === to.y) {
      const path: Cell[] = []
      let k: number | undefined = ck
      while (k !== undefined) {
        path.push({ x: k % n, y: Math.floor(k / n) })
        k = prev.get(k)
      }
      return path.reverse()
    }
    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx
      const ny = cur.y + dy
      if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue
      const nk = ny * n + nx
      const canPass = pass !== undefined && pass.has(nk)
      if ((data[nk] !== CFG.tileFloor && !canPass) || closed.has(nk)) continue
      const ng = (g.get(ck) ?? 0) + 1 + (extra !== undefined ? (extra.get(nk) ?? 0) : 0)
      if (ng < (g.get(nk) ?? Infinity)) {
        g.set(nk, ng)
        prev.set(nk, ck)
        open.push({ c: { x: nx, y: ny }, f: ng + h({ x: nx, y: ny }) })
      }
    }
  }
  return null
}

export const cellCenter = (c: Cell): [number, number] => [
  (c.x + 0.5) * CFG.tile,
  (CFG.grid - 1 - c.y + 0.5) * CFG.tile,
]

export class Walker extends Aspect<"walker", Node2D> {
  path: Cell[] = []
  onArrive!: () => void
  blocked!: (c: Cell) => boolean
  blockedBy: Cell | null = null
  speedMul = 1
  stuck = 0
  private idx = 0
  private t = 0
  done = false

  private stepSec() {
    return CFG.stepSec * this.speedMul
  }

  onAttach() {
    this.node.position = cellCenter(this.path[0])
  }

  update(dt: number) {
    if (this.stuck > 0) {
      this.stuck -= dt
      return
    }
    if (this.done) return
    if (this.path.length < 2) {
      this.finish()
      return
    }
    let rem = dt
    for (let guard = 0; guard < 8; guard++) {
      if (this.t === 0) {
        if (this.idx >= this.path.length - 1) {
          this.node.position = cellCenter(this.path[this.path.length - 1])
          this.finish()
          return
        }
        const next = this.path[this.idx + 1]
        if (this.blocked(next)) {
          this.blockedBy = next
          this.node.position = cellCenter(this.path[this.idx])
          return
        }
        this.blockedBy = null
      }
      const need = (1 - this.t) * this.stepSec()
      if (rem < need) {
        this.t += rem / this.stepSec()
        break
      }
      rem -= need
      this.t = 0
      this.idx++
    }
    if (this.t > 0) {
      const a = cellCenter(this.path[this.idx])
      const b = cellCenter(this.path[this.idx + 1])
      this.node.position = [a[0] + (b[0] - a[0]) * this.t, a[1] + (b[1] - a[1]) * this.t]
    } else {
      this.node.position = cellCenter(this.path[this.idx])
    }
  }

  nearCell(): Cell {
    if (this.path.length < 2) return this.path[0]
    return this.t < 0.5 || this.idx + 1 >= this.path.length ? this.path[this.idx] : this.path[this.idx + 1]
  }

  baseCell(): Cell {
    if (this.t > 0 && this.idx + 1 < this.path.length) return this.path[this.idx + 1]
    return this.path[this.idx]
  }

  reroute(rest: Cell[]) {
    if (this.done || rest.length < 1) return
    if (this.t > 0 && this.idx + 1 < this.path.length) this.path = [this.path[this.idx], ...rest]
    else this.path = rest
    this.idx = 0
  }

  stop() {
    this.done = true
  }

  restart(path: Cell[]) {
    this.path = path
    this.idx = 0
    this.t = 0
    this.done = false
    this.blockedBy = null
    this.node.position = cellCenter(path[0])
  }

  private finish() {
    this.done = true
    this.onArrive()
  }
}
