import { CFG } from "./config"
import { generate, Level, Cell } from "./gen"
import { findPath, cellCenter, Walker } from "./ai"
import { buildAtlas, autoIndex, torchCells, setFrame, F, COLS } from "./art"

type Fx = { s: Sprite; vx: number; vy: number; life: number; max: number; orb: boolean }

type Item = "wall" | "spike" | "monster" | "totem"
type Card = { id: number; kind: Item }
type MonsterKind = "slime" | "skeleton" | "wraith"

interface Monster {
  name: string
  hp: number
  atkDice: [number, number]
  defense: number
  cost: number
  specialEffect: string
  moves: boolean
  ghost: boolean
  parry: number
}

const BESTIARY: Record<MonsterKind, Monster> = {
  slime: {
    name: "Слизень",
    hp: 3,
    atkDice: [1, 4],
    defense: 5,
    cost: 60,
    specialEffect: "после смерти оставляет лужу",
    moves: true,
    ghost: false,
    parry: 0,
  },
  skeleton: {
    name: "Скелет",
    hp: 3,
    atkDice: [1, 4],
    defense: 9,
    cost: 90,
    specialEffect: "парирует 30% ударов",
    moves: false,
    ghost: false,
    parry: 0.3,
  },
  wraith: {
    name: "Призрак",
    hp: 2,
    atkDice: [2, 4],
    defense: 7,
    cost: 80,
    specialEffect: "ходит сквозь стены",
    moves: true,
    ghost: true,
    parry: 0,
  },
}

const makeMonster = (kind: MonsterKind): Monster => BESTIARY[kind]

type Mob = {
  s: Sprite
  kind: MonsterKind
  hp: number
  def: number
  parry: number
  atk: [number, number]
  moves: boolean
  ghost: boolean
  cell: Cell
  next: Cell | null
  prev: Cell | null
  hint: Cell | null
  hintT: number
  t: number
  think: number
  touch: boolean
  cd: number
  dodges: number
  fight: boolean
  fightT: number
  npcTurn: boolean
  memory: Set<string>
}
type Kind = "wall" | "door"
type Dot = { x: number; y: number; c: string }

const keyOf = (x: number, y: number) => `${x},${y}`
const DIRS4: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const parse = (k: string): Cell => {
  const [x, y] = k.split(",").map(Number)
  return { x, y }
}
const cheb = (a: Cell, b: Cell) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
const d20 = () => 1 + Math.floor(Math.random() * CFG.d20)
const haptics = signal(true)
const buzz = (p: string) => {
  if (!haptics.value) return
  try { (device as any).vibrate(p) } catch {}
}

class Brain extends Aspect<"brain", Node2D> {
  think!: (dt: number) => void
  update(dt: number) {
    this.think(dt)
  }
}

class RunClock extends Aspect<"runclock", Node2D> {
  updateWhilePaused = true
  step!: (dt: number) => void
  update(dt: number) {
    this.step(dt)
  }
}

const TOTAL_LEVELS = CFG.totalLevels
const TUTORIAL = [
  "Выбери карточку и тапни по полу, чтобы поставить ловушку",
  "Поставь вторую — ловушки работают в связке",
  "Если путь закрыт, NPC бросает кубик",
  "",
]
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`

class Game extends System<"game", Scene2D> {
  updateWhilePaused = true
  runSeed = signal(CFG.seed)
  intro = signal(0)
  runEnd = signal<"" | "defeat" | "victory">("")
  runTime = signal(0)
  endReason = signal("")
  endStats = signal("")
  private dmg = 0
  private prevHp = CFG.npcHp
  cell = signal("клетка: -")
  hp = signal(CFG.npcHp)
  xp = signal(0)
  won = signal(false)
  dead = signal(false)
  essence = signal(CFG.essenceStart)
  wallCount = signal(0)
  levelNo = signal(1)
  invHeal = signal(0)
  invPick = signal(0)
  invPower = signal(0)
  item = signal<Item | null>(null)
  monsterKind = signal<MonsterKind>("slime")
  selId = signal<number | null>(null)
  hand = signal<Card[]>([])
  nextCard = signal<Card | null>(null)
  private queue: Card[] = []
  private cardSeq = 0
  msg = signal("")
  flash = signal(0)
  phase = signal<"idle" | "rolling" | "success" | "fail">("idle")
  rollKind = signal<Kind>("wall")
  rollLabel = signal("")
  rollBig = signal("")
  rollNote = signal("")
  private rollKey = ""
  private rollMod = 0
  private rollDc = CFG.dc
  private rollFinal = 1
  private rollClock = 0
  private tickClock = 0
  private holdClock = 0
  private retry = 0
  private bonus = new Map<string, number>()
  private distExit = 0
  private chestBudget = CFG.chestMaxRun
  private seen = new Set<number>()
  prep = signal(0)
  paused = signal(false)
  private prepLeft = 0
  private running = false
  private pending: Cell[] = []
  private lureT = 0
  private fury = 0
  private levelIdx = 0
  private level!: Level
  private grid: number[] = []
  private tex!: Texture2D
  private npc!: Sprite
  private mapNode: Tilemap | null = null
  private exitNode: Sprite | null = null
  private goal: Cell = { x: 0, y: 0 }
  private walls = new Map<string, Sprite>()
  private spikes = new Map<string, Sprite>()
  private monsters: Mob[] = []
  private totems = new Map<string, Sprite>()
  private puddles = new Map<string, Sprite>()
  private lureCell: Cell | null = null
  private lureKey = ""
  private totemActive = false
  private doorOf = new Map<string, string>()
  private doorSprites = new Map<string, Sprite[]>()
  private chests = new Map<string, { s: Sprite; opened: boolean }>()
  private flashes: { s: Sprite; left: number }[] = []
  private onSpike = new Set<string>()
  private shake = 0
  private center: [number, number] = [0, 0]

  onAttach() {
    const T = CFG.tile
    const N = CFG.grid

    this.tex = buildAtlas()
    this.shuffleDeck()

    const first: Cell = { x: 1, y: 1 }
    const npc = new Sprite({ size: [CFG.npcSize * 1.4, CFG.npcSize * 1.4] })
    setFrame(npc, this.tex, F.npcA)
    npc.z = 2
    this.npc = npc
    this.scene.add(npc)
    npc.aspect(Walker, {
      path: [first, { x: 2, y: 1 }],
      onArrive: () => this.arrived(),
      blocked: (c: Cell) => {
        const k = keyOf(c.x, c.y)
        return this.walls.has(k) || this.monsterAt(c) !== undefined || this.doorOf.has(k)
      },
    })

    this.center = [(N * T) / 2, (N * T) / 2]
    this.scene.camera.zoom = device.width / (CFG.visibleCells * T)

    this.scene.addEventListener("click", (ev: ClickEvent) => {
      const cx = Math.floor(ev.worldX / T)
      const cy = N - 1 - Math.floor(ev.worldY / T)
      if (this.moved > 10) return
      if (cx < 0 || cy < 0 || cx >= N || cy >= N) return
      this.cell.value = `клетка: ${cx},${cy}`
      this.tap(cx, cy)
    })

    npc.aspect(Brain, { think: (dt: number) => this.tick(dt) })
    this.setupView()
    this.scene.widgets(this.buildTop(), ...this.buildRunUi())
    this.trackStats()
    npc.aspect(RunClock, { step: (dt: number) => this.runStep(dt) })
    effect(() => {
      const h = this.hp.value
      if (h < this.prevHp) this.dmg += this.prevHp - h
      this.prevHp = h
    })
    this.begin(0)
  }

  private begin(i: number) {
    this.loadLevel(i)
    this.intro.value = i + 1
    this.prepLeft = i === CFG.tutorialLevel ? CFG.prepTutorialSec : CFG.prepSec
    this.prep.value = Math.ceil(this.prepLeft)
    this.running = false
    if (i === 0) this.tut.value = 0
  }

  tut = signal(0)

  startRun() {
    if (this.running) return
    this.running = true
    this.prepLeft = 0
    this.prep.value = 0
    this.walker().speedMul = 1
    const p = this.computeKnown(this.walker().baseCell(), this.goal)
    if (p && p.length > 1) {
      this.pending = p
      this.walker().restart(p)
    } else if (this.pending.length > 1) {
      this.walker().restart(this.pending)
    }
  }

  private runStep(dt: number) {
    this.artStep(dt)
    if (this.levelIdx === CFG.tutorialLevel) {
      const s = this.tut.peek()
      const rolling = this.phase.peek() !== "idle"
      const placed = this.walls.size + this.spikes.size + this.totems.size + this.monsters.length
      if (s === 0 && placed > 0) this.tut.value = 1
      else if (s === 1 && placed > 1) this.tut.value = 2
      else if (s === 2 && rolling) this.tut.value = 3
      else if (s === 3 && !rolling) this.tut.value = 4
    }
    if (this.runEnd.value !== "") return
    if (!this.running) {
      this.prepLeft -= dt
      const left = Math.max(0, Math.ceil(this.prepLeft))
      if (left !== this.prep.value) this.prep.value = left
      if (this.prepLeft <= 0) this.startRun()
      return
    }
    this.runTime.value += dt
    if (this.dead.value) {
      this.finish("victory", "NPC погиб — вы победили")
    } else if (this.won.value) {
      if (this.levelIdx < TOTAL_LEVELS - 1) this.begin(this.levelIdx + 1)
      else this.finish("defeat", "NPC дошёл до выхода на 5-м уровне")
    }
  }

  private finish(kind: "defeat" | "victory", reason: string) {
    this.endReason.value = reason
    this.endStats.value = `Урон NPC: ${this.dmg}\nУровни NPC: ${1 + this.levelsGained}\nВремя: ${fmtTime(this.runTime.value)}`
    this.runEnd.value = kind
    Time.paused = true
  }

  private buildRunUi() {
    const banner = (show: () => boolean, ...kids: (ReturnType<typeof UIText> | ReturnType<typeof UIButton>)[]) =>
      UIWidget(...kids).style({
        top: 110,
        left: 24,
        right: 24,
        alignItems: "center",
        gap: 6,
        py: 12,
        borderRadius: 14,
        bgColor: "#0e1018d0",
        display: () => (show() ? "flex" : "none"),
      })
    const big = { fontSize: 34, fontWeight: 700, color: "#ffffff", textAlign: "center" } as const
    const mid = { fontSize: 18, color: "#c8ccd8", textAlign: "center" } as const
    const btn = (label: string, name: string, fn: () => void) =>
      UIButton(UIText(label).style({ fontSize: 18, color: "#ffffff" }))
        .style({ height: 52, px: 32, borderRadius: 12, bgColor: CFG.buttonBg, $pressed: { opacity: 0.8 } })
        .onClick(fn)
        .named(name)
    const introUi = banner(
      () => !this.running && this.runEnd.value === "",
      UIText(() => `Уровень ${this.intro.value}/${TOTAL_LEVELS}`).style(big),
      UIText(() => (this.prep.value > 0 ? `Расставляй ловушки: ${this.prep.value}` : "Поставь ловушки на его пути")).style(mid),
      btn("Готов", "ready", () => this.startRun()),
    )
    const hintUi = UIWidget(UIText(() => TUTORIAL[Math.min(this.tut.value, TUTORIAL.length - 1)]).style({ fontSize: 15, color: "#ffffff", textAlign: "center" })).style({
      top: 260,
      left: 24,
      right: 24,
      py: 10,
      px: 12,
      borderRadius: 12,
      bgColor: "#0e1018d0",
      display: () => (this.levelIdx === CFG.tutorialLevel && this.tut.value < 3 && this.runEnd.value === "" ? "flex" : "none"),
    })
    const fade = (edge: "top" | "left" | "right", dir: string) =>
      UIWidget().style({
        [edge]: 0,
        ...(edge === "top" ? { left: 0, right: 0, height: 70 } : { top: 0, bottom: 0, width: 50 }),
        bgGradient: `linear-gradient(${dir}, #000000b0, #00000000)`,
      })
    return [fade("top", "to bottom"), fade("left", "to right"), fade("right", "to left"), introUi, hintUi]
  }

  private over() {
    return this.won.value || this.dead.value
  }

  private walker(): Walker {
    return this.npc.get(Walker)!
  }

  private monsterAt(c: Cell): Mob | undefined {
    return this.monsters.find(
      (m) => (m.cell.x === c.x && m.cell.y === c.y) || (m.next !== null && m.next.x === c.x && m.next.y === c.y),
    )
  }

  private monsterNav(avoid?: Cell, ghost = false): number[] {
    const N = CFG.grid
    const nav = ghost ? new Array<number>(N * N).fill(CFG.tileFloor) : this.grid.slice()
    for (const k of this.doorOf.keys()) {
      const c = parse(k)
      nav[c.y * N + c.x] = CFG.tileWall
    }
    nav[this.level.exit.y * N + this.level.exit.x] = CFG.tileWall
    if (avoid) nav[avoid.y * N + avoid.x] = CFG.tileWall
    return nav
  }

  private monsterHint(npc: Cell): Cell {
    const N = CFG.grid
    for (let i = 0; i < 16; i++) {
      const x = npc.x + Math.round((Math.random() * 2 - 1) * CFG.monsterHintNoise)
      const y = npc.y + Math.round((Math.random() * 2 - 1) * CFG.monsterHintNoise)
      if (Math.abs(x - npc.x) + Math.abs(y - npc.y) < 2) continue
      if (x < 0 || y < 0 || x >= N || y >= N) continue
      if (this.grid[y * N + x] !== CFG.tileFloor) continue
      if (this.doorOf.has(keyOf(x, y))) continue
      if (x === this.level.exit.x && y === this.level.exit.y) continue
      return { x, y }
    }
    for (const [dx, dy] of DIRS4) {
      const x = npc.x + dx * 2
      const y = npc.y + dy * 2
      if (x < 0 || y < 0 || x >= N || y >= N) continue
      if (this.grid[y * N + x] !== CFG.tileFloor) continue
      return { x, y }
    }
    return { x: npc.x, y: npc.y }
  }

  private stepMonsters(dt: number) {
    const npc = this.walker().baseCell()
    for (const m of this.monsters) {
      if (!m.moves) continue
      if (m.hintT > 0) m.hintT -= dt
      if (m.next) {
        m.t += dt / CFG.monsterStepSec
        if (m.t < 1) {
          const a = cellCenter(m.cell)
          const b = cellCenter(m.next)
          m.s.position = [a[0] + (b[0] - a[0]) * m.t, a[1] + (b[1] - a[1]) * m.t]
          continue
        }
        m.prev = m.cell
        m.cell = m.next
        m.next = null
        m.t = 0
        m.think = 0
        m.memory.add(keyOf(m.cell.x, m.cell.y))
        m.s.position = cellCenter(m.cell)
      }
      m.think -= dt
      if (m.think > 0) continue
      m.think = CFG.monsterThinkSec

      const canSee = cheb(m.cell, npc) <= CFG.monsterAggro && this.hasLOS(m.cell, npc)
      if (canSee) {
        m.hint = { x: npc.x, y: npc.y }
        m.hintT = CFG.monsterHintSec
        const p = findPath(this.monsterNav(undefined, m.ghost), CFG.grid, m.cell, npc)
        if (p && p.length > 2) {
          m.next = p[1]
          m.t = 0
        }
        continue
      }

      if (!m.hint || m.hintT <= 0) {
        m.hint = this.monsterHint(npc)
        m.hintT = CFG.monsterHintSec
      }
      const toHint = m.hint ? findPath(this.monsterNav(npc, m.ghost), CFG.grid, m.cell, m.hint) : null
      const minLen = m.hint && m.hint.x === npc.x && m.hint.y === npc.y ? 3 : 2
      if (toHint && toHint.length >= minLen) {
        m.next = toHint[1]
        m.t = 0
        continue
      }
      m.hint = null
      m.hintT = 0

      const N = CFG.grid
      const opts: Cell[] = []
      for (const [dx, dy] of DIRS4) {
        const x = m.cell.x + dx
        const y = m.cell.y + dy
        if (x < 0 || y < 0 || x >= N || y >= N) continue
        if (this.grid[y * N + x] !== CFG.tileFloor) continue
        if (this.doorOf.has(keyOf(x, y))) continue
        if (x === npc.x && y === npc.y) continue
        if (x === this.level.exit.x && y === this.level.exit.y) continue
        if (this.monsterAt({ x, y })) continue
        opts.push({ x, y })
      }
      if (opts.length) {
        const fresh = opts.filter((c) => !m.memory.has(keyOf(c.x, c.y)))
        const base = fresh.length ? fresh : opts
        const fwd = m.prev ? base.filter((c) => c.x !== m.prev!.x || c.y !== m.prev!.y) : base
        const pool = fwd.length ? fwd : base
        m.next = pool[Math.floor(Math.random() * pool.length)]
        m.t = 0
      }
    }
  }

  private clearLevel() {
    this.mapNode?.destroy()
    this.exitNode?.destroy()
    this.mapNode = null
    this.exitNode = null
    this.walls.forEach((s) => s.destroy())
    this.walls.clear()
    this.spikes.forEach((s) => s.destroy())
    this.spikes.clear()
    this.monsters.forEach((m) => m.s.destroy())
    this.monsters = []
    this.totems.forEach((s) => s.destroy())
    this.totems.clear()
    this.puddles.forEach((s) => s.destroy())
    this.puddles.clear()
    this.doorSprites.forEach((list) => list.forEach((s) => s.destroy()))
    this.doorSprites.clear()
    this.doorOf.clear()
    this.chests.forEach((c) => c.s.destroy())
    this.chests.clear()
    this.flashes.forEach((f) => f.s.destroy())
    this.flashes = []
    this.torches.forEach((t) => { t.glow.destroy(); t.torch.destroy() })
    this.torches = []
    this.fx.forEach((f) => f.s.destroy())
    this.fx = []
    this.chestShown.clear()
    this.prevWalls = new Set()
  }

  private torches: { glow: Sprite; torch: Sprite; ph: number }[] = []
  private fx: Fx[] = []
  private chestShown = new Set<string>()
  private skinned = new WeakSet<Sprite>()
  private prevWalls = new Set<string>()
  private stamp = -1
  private artT = 0
  private artPhase = "idle"
  private artHp = CFG.npcHp
  private lastNpc: [number, number] = [0, 0]

  private burst(x: number, y: number, n: number, orb: boolean) {
    for (let i = 0; i < n; i++) {
      const s = new Sprite({ size: [orb ? 12 : 16, orb ? 12 : 16], position: [x, y] })
      setFrame(s, this.tex, orb ? F.orb : F.dust)
      s.z = 5
      this.scene.add(s)
      const a = Math.random() * Math.PI * 2
      const v = (orb ? 60 : 40) * (0.5 + Math.random())
      this.fx.push({ s, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: orb ? CFG.fxOrbSec : CFG.fxDustSec, orb })
    }
  }

  private artStep(dt: number) {
    const T = CFG.tile
    this.artT += dt
    const t = this.artT
    const stamp = this.runSeed.peek() * 10 + this.levelIdx
    const fresh = stamp !== this.stamp
    this.stamp = stamp

    for (const tr of this.torches) {
      tr.glow.opacity = 0.75 + 0.25 * Math.sin(t * 9 + tr.ph) * Math.sin(t * 5.3 + tr.ph)
    }

    const skin = (s: Sprite, i: number) => {
      if (this.skinned.has(s)) return
      this.skinned.add(s)
      setFrame(s, this.tex, i)
    }
    this.walls.forEach((s) => skin(s, F.pwall))
    this.spikes.forEach((s) => skin(s, F.spike))
    let k = 0
    this.monsters.forEach((m) => {
      skin(m.s, F.slimeA)
      m.s.setFramePx((Math.sin(t * 4 + k) > 0 ? F.slimeA : F.slimeB) * T, 0, T, T)
      m.s.scale = [1 + 0.05 * Math.sin(t * 4 + k + 1.5), 1 + 0.08 * Math.sin(t * 4 + k)]
      k++
    })
    this.chests.forEach((c, key) => {
      if (c.opened && !this.chestShown.has(key)) {
        this.chestShown.add(key)
        c.s.setFramePx(F.chestOpen * T, 0, T, T)
        this.burst(c.s.position.x, c.s.position.y, 5, true)
      }
    })

    const px = this.npc.position.x
    const py = this.npc.position.y
    const moving = Math.hypot(px - this.lastNpc[0], py - this.lastNpc[1]) > 0.02
    this.lastNpc = [px, py]
    this.npc.setFramePx((moving && Math.sin(t * 16) > 0 ? F.npcB : F.npcA) * T, 0, T, T)
    this.npc.scale = moving ? [1, 1 + 0.07 * Math.sin(t * 32)] : [1, 1]

    const cur = new Set<string>(this.walls.keys())
    if (!fresh) {
      for (const key of this.prevWalls) {
        if (cur.has(key)) continue
        const c = cellCenter(parse(key))
        this.burst(c[0], c[1], 6, false)
        this.burst(c[0], c[1], 1, true)
      }
      if (this.hp.peek() < this.artHp) {
        this.burst(px, py, 2, true)
        buzz("heavy")
      }
    }
    const ph = this.phase.peek()
    if (ph === "fail" && this.artPhase !== "fail") buzz("error")
    this.artPhase = ph
    this.prevWalls = cur
    this.artHp = this.hp.peek()

    const cam = this.scene.camera
    const z = cam.zoom
    const tx = cam.position.x + (device.width * 0.28 - device.width / 2) / z
    const ty = cam.position.y - (device.height - 130 - device.height / 2) / z
    const keep: Fx[] = []
    for (const f of this.fx) {
      f.life += dt
      if (f.life >= f.max) {
        f.s.destroy()
        continue
      }
      const u = f.life / f.max
      if (f.orb) {
        const sx = f.s.position.x
        const sy = f.s.position.y
        const w = Math.min(1, u * u * 2.2 + dt * 2)
        f.s.position = [sx + f.vx * dt * (1 - u) + (tx - sx) * w * Math.min(1, dt * 8), sy + f.vy * dt * (1 - u) + (ty - sy) * w * Math.min(1, dt * 8)]
        f.s.scale = [1 / z, 1 / z]
      } else {
        f.s.position = [f.s.position.x + f.vx * dt, f.s.position.y + f.vy * dt]
        f.s.opacity = 1 - u
        f.s.scale = [1 + u, 1 + u]
      }
      keep.push(f)
    }
    this.fx = keep
  }

  private loadLevel(i: number) {
    this.clearLevel()
    const T = CFG.tile
    const N = CFG.grid
    this.levelIdx = i
    this.levelNo.value = i + 1
    const level = generate(this.runSeed.peek() + i, Math.min(CFG.chestMax, this.chestBudget))
    this.chestBudget = Math.max(0, this.chestBudget - level.chests.length)
    this.level = level
    this.grid = level.data.slice()
    this.mapRev.value++
    this.snap = true
    this.panX = 0
    this.panY = 0

    const map = new Tilemap({ texture: this.tex, cols: N, rows: N, tile: T, atlas: [COLS, 1], data: autoIndex(level.data, N) })
    map.position = [0, 0]
    map.z = -1
    this.scene.add(map)
    this.mapNode = map

    const exit = new Sprite({ size: [T, T], position: cellCenter(level.exit) })
    setFrame(exit, this.tex, F.exit)
    this.scene.add(exit)
    this.exitNode = exit

    for (const tc of torchCells(level.data, N)) {
      const p = cellCenter(tc)
      const glow = new Sprite({ size: [T * 4, T * 4], position: [p[0], p[1] - T] })
      setFrame(glow, this.tex, F.glow)
      glow.z = 0.2
      const torch = new Sprite({ size: [T, T], position: p })
      setFrame(torch, this.tex, F.torch)
      torch.z = 0.3
      this.scene.add(glow, torch)
      this.torches.push({ glow, torch, ph: tc.x * 1.7 + tc.y })
    }

    level.doors.forEach((cells, d) => {
      if (Math.random() < CFG.doorOpenChance) return
      const id = `d${d}`
      const list: Sprite[] = []
      for (const c of cells) {
        const s = new Sprite({ size: [T, T], position: cellCenter(c) })
        setFrame(s, this.tex, F.door)
        s.z = 1
        this.scene.add(s)
        list.push(s)
        this.doorOf.set(keyOf(c.x, c.y), id)
      }
      this.doorSprites.set(id, list)
    })
    for (const c of level.chests) {
      const s = new Sprite({ size: [T, T], position: cellCenter(c) })
      setFrame(s, this.tex, F.chest)
      s.z = 1
      this.scene.add(s)
      this.chests.set(keyOf(c.x, c.y), { s, opened: false })
    }

    this.wallCount.value = 0
    this.won.value = false
    this.dead.value = false
    this.onSpike.clear()
    this.bonus.clear()
    this.retry = 0
    this.lureT = 0
    this.lureCell = null
    this.lureKey = ""
    this.totemActive = false
    this.fury = 0
    this.shake = 0
    this.flash.value = 0
    this.phase.value = "idle"
    Time.paused = false
    this.msg.value = ""
    this.cell.value = "клетка: -"
    this.scene.camera.position = this.center

    this.thinkClock = 0
    this.seen.clear()
    this.reveal(level.start)
    this.goal = { x: -1, y: -1 }
    this.goal = this.pickGoal(level.start)
    const p = this.computeKnown(level.start, this.goal) ?? [level.start]
    this.pending = p
    this.walker().speedMul = 1
    this.walker().stuck = 0
    this.walker().restart(p)
    this.walker().stop()
    this.measureDist()
  }

  private measureDist() {
    const p = this.computePath(this.walker().baseCell(), this.level.exit)
    this.distExit = p ? Math.max(0, p.length - 1) : 0
  }

  restart() {
    this.paused.value = false
    this.runSeed.value = 1 + Math.floor(Math.random() * 999999)
    this.runEnd.value = ""
    this.runTime.value = 0
    this.dmg = 0
    this.hp.value = CFG.npcHp
    this.xp.value = 0
    this.invHeal.value = 0
    this.invPick.value = 0
    this.invPower.value = 0
    this.essence.value = CFG.essenceStart
    this.chestBudget = CFG.chestMaxRun
    CFG.npcStr = CFG.strStart
    CFG.npcDex = CFG.dexStart
    this.levelsGained = 0
    this.failStr = 0
    this.failDex = 0
    this.lastFail = null
    this.item.value = null
    this.selId.value = null
    this.shuffleDeck()
    this.begin(0)
  }

  nextLevel() {
    if (!this.won.value || this.levelIdx >= TOTAL_LEVELS - 1) return
    this.begin(this.levelIdx + 1)
  }

  pause() {
    if (this.over() || this.paused.value) return
    this.paused.value = true
    Time.paused = true
  }

  resume() {
    this.paused.value = false
    Time.paused = false
  }

  toMenu() {
    this.paused.value = false
    Time.paused = false
  }

  private pathMaps(aware: boolean) {
    const N = CFG.grid
    const extra = new Map<number, number>()
    const pass = new Set<number>()
    const know = (c: Cell) => !aware || this.seen.has(c.y * N + c.x)
    const bump = (k: number, v: number) => extra.set(k, (extra.get(k) ?? 0) + v)
    const aura = new Set<number>()
    for (const k of this.spikes.keys()) {
      const c = parse(k)
      if (!know(c)) continue
      aura.add(c.y * N + c.x)
    }
    for (const k of this.doorOf.keys()) bump(parse(k).y * N + parse(k).x, CFG.pathDoor)
    for (const k of this.walls.keys()) {
      const c = parse(k)
      if (!know(c)) continue
      const i = c.y * N + c.x
      pass.add(i)
      let danger = false
      for (const [dx, dy] of DIRS4) {
        const x = c.x + dx
        const y = c.y + dy
        if (x < 0 || y < 0 || x >= N || y >= N) continue
        if (aura.has(y * N + x)) danger = true
      }
      bump(i, danger ? CFG.pathWallDanger : CFG.softCost)
    }
    for (const m of this.monsters) {
      if (!know(m.cell)) continue
      if (m.fight) continue
      bump(m.cell.y * N + m.cell.x, CFG.pathMonster)
    }
    for (const i of aura) bump(i, CFG.pathSpike)
    return { extra, pass }
  }

  private computePath(from: Cell, to: Cell): Cell[] | null {
    const { extra, pass } = this.pathMaps(false)
    return findPath(this.grid, CFG.grid, from, to, extra, pass)
  }

  private navFor(aware: boolean): number[] {
    const nav = this.level.data.slice()
    if (aware) for (let k = 0; k < nav.length; k++) if (!this.seen.has(k)) nav[k] = CFG.tileWall
    return nav
  }

  private computeKnown(from: Cell, to: Cell): Cell[] | null {
    const { extra, pass } = this.pathMaps(true)
    return findPath(this.navFor(true), CFG.grid, from, to, extra, pass)
  }

  private hasLOS(a: Cell, b: Cell): boolean {
    const N = CFG.grid
    let x = a.x
    let y = a.y
    const dx = Math.abs(b.x - x)
    const dy = Math.abs(b.y - y)
    const sx = x < b.x ? 1 : -1
    const sy = y < b.y ? 1 : -1
    let err = dx - dy
    for (let guard = 0; guard < N * 2; guard++) {
      if (x === b.x && y === b.y) return true
      const e2 = 2 * err
      if (e2 > -dy) {
        err -= dy
        x += sx
      }
      if (e2 < dx) {
        err += dx
        y += sy
      }
      if (x === b.x && y === b.y) return true
      if (this.grid[y * N + x] === CFG.tileWall) return false
    }
    return false
  }

  private reveal(c: Cell) {
    const N = CFG.grid
    const r = CFG.sight
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > r) continue
        const x = c.x + dx
        const y = c.y + dy
        if (x < 0 || y < 0 || x >= N || y >= N) continue
        if (this.hasLOS(c, { x, y })) this.seen.add(y * N + x)
      }
    }
  }

  private isFrontier(c: Cell): boolean {
    const N = CFG.grid
    if (c.x < 0 || c.y < 0 || c.x >= N || c.y >= N) return false
    const k = c.y * N + c.x
    if (this.level.data[k] !== CFG.tileFloor || !this.seen.has(k)) return false
    for (const [dx, dy] of DIRS4) {
      const x = c.x + dx
      const y = c.y + dy
      if (x < 0 || y < 0 || x >= N || y >= N) continue
      if (!this.seen.has(y * N + x)) return true
    }
    return false
  }

  private bfsKnown(nav: number[], from: Cell, pass: Set<number>): number[] {
    const N = CFG.grid
    const dist = new Array<number>(N * N).fill(-1)
    const q: Cell[] = [from]
    dist[from.y * N + from.x] = 0
    for (let i = 0; i < q.length; i++) {
      const c = q[i]
      for (const [dx, dy] of DIRS4) {
        const x = c.x + dx
        const y = c.y + dy
        if (x < 0 || y < 0 || x >= N || y >= N) continue
        const k = y * N + x
        if ((nav[k] !== CFG.tileFloor && !pass.has(k)) || dist[k] >= 0) continue
        dist[k] = dist[c.y * N + c.x] + 1
        q.push({ x, y })
      }
    }
    return dist
  }

  private thinkClock = 0
  private failStr = 0
  private failDex = 0
  private lastFail: "str" | "dex" | null = null
  private levelsGained = 0

  private pickGoal(from: Cell): Cell {
    if (this.totemActive && this.lureCell) return this.lureCell
    const N = CFG.grid
    const { pass } = this.pathMaps(true)
    const dist = this.bfsKnown(this.navFor(true), from, pass)
    const fear = this.hp.value <= CFG.fearHp
    const idxE = this.level.exit.y * N + this.level.exit.x
    const dExit = dist[idxE]

    if (dExit < 0) {
      let best: Cell | null = null
      let bestScore = -1
      if (!fear) {
        for (const [k, ch] of this.chests) {
          if (ch.opened) continue
          const c = parse(k)
          if (!this.seen.has(c.y * N + c.x)) continue
          const d = dist[c.y * N + c.x]
          if (d < 0 || d > CFG.lootRange) continue
          const threat = this.monsters.some((m) => cheb(m.cell, c) <= CFG.threatRange)
          const s = (threat ? CFG.lootScoreThreat : CFG.lootScore) - d * 0.5
          if (s > bestScore) {
            bestScore = s
            best = c
          }
        }
      }
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const d = dist[y * N + x]
          if (d <= 0) continue
          if (!this.isFrontier({ x, y })) continue
          const s = CFG.frontierScore - d * 0.5
          if (s > bestScore) {
            bestScore = s
            best = { x, y }
          }
        }
      }
      if (best) return best
      let far: Cell = from
      let farD = 0
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const d = dist[y * N + x]
          if (d > farD) {
            farD = d
            far = { x, y }
          }
        }
      }
      return far
    }

    let best: Cell = this.level.exit
    let bestScore = fear ? CFG.fearScore : Math.max(20, 100 - dExit * 2)
    if (!fear) {
      for (const [k, ch] of this.chests) {
        if (ch.opened) continue
        const c = parse(k)
        if (!this.seen.has(c.y * N + c.x)) continue
        const d = dist[c.y * N + c.x]
        if (d < 0 || d > CFG.lootRange) continue
        const threat = this.monsters.some((m) => cheb(m.cell, c) <= CFG.threatRange)
        const score = (threat ? CFG.lootScoreThreat : CFG.lootScore) - d * 0.5
        if (score > bestScore) {
          bestScore = score
          best = c
        }
      }
    }
    return best
  }

  private think(dt: number) {
    this.thinkClock += dt
    if (this.thinkClock < CFG.thinkSec) return
    this.thinkClock = 0
    this.measureDist()
    if (this.over() || this.phase.value !== "idle") return
    if (this.hp.value <= CFG.lowHp && this.invHeal.value > 0 && this.hp.value < CFG.npcHp) {
      this.invHeal.value = 0
      this.hp.value = Math.min(CFG.npcHp, this.hp.value + CFG.healAmount)
      this.msg.value = "NPC пьёт зелье: HP +1"
    }
    const w = this.walker()
    this.reveal(w.baseCell())
    this.lootHere(w.baseCell())
    if (w.done) {
      if (this.running && !this.won.value) {
        const q = this.computeKnown(w.baseCell(), this.goal)
        if (q && q.length > 1) w.restart(q)
      }
      return
    }
    const g = this.pickGoal(w.baseCell())
    const N = CFG.grid
    let blocker: Mob | null = null
    for (const m of this.monsters) {
      if (!this.seen.has(m.cell.y * N + m.cell.x)) continue
      if (w.path.some((c) => c.x === m.cell.x && c.y === m.cell.y)) {
        blocker = m
        break
      }
    }
    if (blocker && !blocker.fight) {
      blocker.dodges++
      if (blocker.dodges >= CFG.dodgeLimit) blocker.fight = true
    }
    if (g.x !== this.goal.x || g.y !== this.goal.y || blocker !== null) {
      this.goal = g
      this.repath()
    }
  }

  showAll = signal(false)
  hint = signal("")
  mapRev = signal(0)
  miniDots = signal<Dot[]>([])
  npcMini = signal<[number, number]>([0, 0])
  rollPos = signal<[number, number]>([0, 0])
  npcRollT = signal(0)
  npcRollText = signal("")
  npcRollPos = signal<[number, number]>([0, 0])
  mobRollT = signal(0)
  mobRollText = signal("")
  mobRollPos = signal<[number, number]>([0, 0])
  private mobRef: Mob | null = null
  private zoomT = 1
  private zoomNow = 1
  private camX = 0
  private camY = 0
  private panX = 0
  private panY = 0
  private moved = 0
  private snap = true
  private slow = 0
  private dotsSig = ""
  private hlSig = ""
  private hl: (Sprite | null)[] = []

  private zMin() {
    return device.width / (CFG.grid * CFG.tile)
  }

  private zMax() {
    return device.width / (CFG.visibleCells * CFG.tile)
  }

  toggleAll() {
    this.showAll.value = !this.showAll.value
    this.panX = 0
    this.panY = 0
  }

  private setupView() {
    const N = CFG.grid
    const T = CFG.tile
    this.zoomT = this.zMax()
    this.zoomNow = this.zoomT
    this.camX = (N * T) / 2
    this.camY = (N * T) / 2
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const s = new Sprite({ size: [T, T], color: CFG.okCellColor, position: cellCenter({ x, y }) })
        s.z = 0.5
        s.visible = false
        this.scene.add(s)
        this.hl.push(s)
      }
    }
    trackGesture(this.scene, {
      claim: false,
      onStart: () => {
        this.moved = 0
      },
      onMove: (g) => {
        this.moved += Math.abs(g.deltaX) + Math.abs(g.deltaY) + Math.abs(g.scale - 1) * 300
        if (g.scale !== 1) {
          if (this.showAll.value) this.zoomT = this.zMin()
          this.showAll.value = false
          this.zoomT = Math.min(this.zMax(), Math.max(this.zMin(), this.zoomT * g.scale))
        }
        if (!this.showAll.value && this.moved > 6) {
          this.panX -= g.deltaX / this.zoomNow
          this.panY += g.deltaY / this.zoomNow
        }
      },
    })
  }

  private buildTop() {
    const N = CFG.grid
    const cs = CFG.miniCell
    const rows: UIRow[] = []
    for (let y = N - 1; y >= 0; y--) {
      rows.push(
        UIRow(() => {
          this.mapRev.value
          const out: UIColumn[] = []
          let x = 0
          while (x < N) {
            const t = this.grid[y * N + x]
            let e = x
            while (e < N && this.grid[y * N + e] === t) e++
            out.push(UIColumn().style({ width: (e - x) * cs, height: cs, bgColor: t === CFG.tileWall ? CFG.wallColor : CFG.floorColor }))
            x = e
          }
          return out
        }).style({ height: cs, flexShrink: 0 }),
      )
    }
    const dots = UIColumn(() =>
      this.miniDots.value.map((d) =>
        UIColumn().style({ position: "absolute", left: d.x * cs, top: (N - 1 - d.y) * cs, width: cs, height: cs, bgColor: d.c }),
      ),
    ).style({ position: "absolute", left: 0, top: 0, width: N * cs, height: N * cs })
    const me = UIColumn().style({
      position: "absolute",
      width: cs + 2,
      height: cs + 2,
      borderRadius: (cs + 2) / 2,
      bgColor: CFG.npcColor,
      left: () => this.npcMini.value[0],
      top: () => this.npcMini.value[1],
    })
    const mini = UIColumn(...rows, dots, me).style({ width: N * cs, height: N * cs, bgColor: CFG.background, flexShrink: 0 })
    const allBtn = UIButton(UIText(() => (this.showAll.value ? "К NPC" : "Всё")).style({ color: CFG.hudText, fontSize: 15 }))
      .style({ width: 72, height: 48, borderRadius: CFG.buttonRadius, bgColor: CFG.buttonBg, $pressed: { opacity: 0.8 } })
      .named("show-all")
      .onClick(() => this.toggleAll())
    const pauseBtn = UIButton(UIText("II").style({ color: CFG.hudText, fontSize: 16, fontWeight: 800 }))
      .style({ width: 48, height: 48, borderRadius: CFG.buttonRadius, bgColor: "#3a3f55", $pressed: { opacity: 0.8 } })
      .named("pause")
      .onClick(() => this.pause())
    return UIWidget(
      UIRow(pauseBtn, allBtn, UISpacer(), mini).style({ alignItems: "flex-start", gap: 8 }),
      UIText(() => this.hint.value).style({ color: CFG.badText, fontSize: 12, mt: 6 }),
    ).style({ top: "safe-top", left: 16, right: 16 })
  }

  private tick(dt: number) {
    this.think(dt)
    this.frame(dt)
  }

  private occupied(k: string) {
    return (
      this.walls.has(k) || this.spikes.has(k) || this.monsterAt(parse(k)) !== undefined || this.totems.has(k) || this.puddles.has(k) || this.doorOf.has(k) || this.chests.has(k) ||
      keyOf(this.level.exit.x, this.level.exit.y) === k
    )
  }

  private frame(dt: number) {
    const N = CFG.grid
    const T = CFG.tile
    const w = this.walker()
    const np = this.npc.position
    if (this.phase.value !== "idle") {
      const sp = this.scene.camera.worldToScreen(np.x, np.y + T * 0.9)
      const rx = Math.round(sp.x)
      const ry = Math.round(sp.y)
      const cur = this.rollPos.peek()
      if (cur[0] !== rx || cur[1] !== ry) this.rollPos.value = [rx, ry]
    }
    if (this.npcRollT.value > 0) {
      const sp = this.scene.camera.worldToScreen(np.x, np.y + T * 1.15)
      const rx = Math.round(sp.x)
      const ry = Math.round(sp.y)
      const cur = this.npcRollPos.peek()
      if (cur[0] !== rx || cur[1] !== ry) this.npcRollPos.value = [rx, ry]
    }
    if (this.mobRollT.value > 0 && this.mobRef) {
      const mp = this.mobRef.s.position
      const sp = this.scene.camera.worldToScreen(mp.x, mp.y + T * 1.15)
      const rx = Math.round(sp.x)
      const ry = Math.round(sp.y)
      const cur = this.mobRollPos.peek()
      if (cur[0] !== rx || cur[1] !== ry) this.mobRollPos.value = [rx, ry]
    }
    const k = this.snap ? 1 : Math.min(1, dt * 6)
    this.snap = false
    const zt = this.showAll.value ? this.zMin() : this.zoomT
    this.zoomNow += (zt - this.zoomNow) * k
    let tx = (N * T) / 2
    let ty = (N * T) / 2
    if (!this.showAll.value) {
      tx = Math.min(N * T, Math.max(0, np.x + this.panX))
      ty = Math.min(N * T, Math.max(0, np.y + this.panY))
      this.panX = tx - np.x
      this.panY = ty - np.y
    }
    this.camX += (tx - this.camX) * k
    this.camY += (ty - this.camY) * k
    this.scene.camera.zoom = this.zoomNow
    this.center = [this.camX, this.camY - CFG.hudShift / this.zoomNow]
    if (this.shake <= 0) this.scene.camera.position = this.center

    const b = w.baseCell()

    const cs = CFG.miniCell
    const mx = Math.round((np.x / T) * cs - (cs + 2) / 2)
    const my = Math.round((N - np.y / T) * cs - (cs + 2) / 2)
    const cur = this.npcMini.peek()
    if (cur[0] !== mx || cur[1] !== my) this.npcMini.value = [mx, my]

    this.slow += dt
    if (this.slow < 0.1) return
    this.slow = 0
    this.refreshDots()
    this.refreshHighlights(b)
  }

  private refreshDots() {
    const d: Dot[] = [{ ...this.level.exit, c: CFG.exitColor }]
    const add = (keys: Iterable<string>, c: string) => {
      for (const k of keys) {
        const p = parse(k)
        d.push({ x: p.x, y: p.y, c })
      }
    }
    add(this.walls.keys(), CFG.playerWallColor)
    add(this.spikes.keys(), CFG.spikeColor)
    for (const m of this.monsters) d.push({ x: m.cell.x, y: m.cell.y, c: CFG.monsterColor })
    add(this.totems.keys(), CFG.totemColor)
    add(this.puddles.keys(), "#7ee787")
    add(this.doorOf.keys(), CFG.doorColor)
    for (const [k, ch] of this.chests) add([k], ch.opened ? CFG.chestOpenColor : CFG.chestColor)
    const sig = `${this.levelIdx}|` + d.map((q) => `${q.x},${q.y},${q.c}`).join(";")
    if (sig === this.dotsSig) return
    this.dotsSig = sig
    this.miniDots.value = d
  }

  private refreshHighlights(b: Cell) {
    const N = CFG.grid
    const it = this.item.value
    const cost = it ? this.costOf(it) : 0
    let why: string | null = null
    if (it && this.essence.value < cost) why = "мало эссенции"
    else if (it === "wall" && this.wallCount.value >= CFG.maxWalls) why = "лимит стен"
    const active = it !== null && !this.over()
    const sig = `${this.levelIdx}|${active}|${it}|${why}|${b.x},${b.y}|${this.walls.size}|${this.spikes.size}|${this.monsters.length}|${this.totems.size}|${this.doorOf.size}|${this.chests.size}`
    if (sig === this.hlSig) return
    this.hlSig = sig
    this.hint.value = !active ? "" : why ? `Нельзя: ${why}` : `Красные — ближе ${CFG.minDist} клеток к NPC`
    const md = CFG.minDist
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const s = this.hl[y * N + x]
        if (!s) continue
        const key = keyOf(x, y)
        if (!active || this.grid[y * N + x] !== CFG.tileFloor || this.occupied(key)) {
          s.visible = false
          continue
        }
        const near = Math.abs(x - b.x) + Math.abs(y - b.y) < md
        s.color = why || near ? CFG.badColor : CFG.okCellColor
        s.visible = true
      }
    }
  }

  private trackStats() {
    effect(() => {
      if (this.phase.value === "fail") {
        if (this.rollKind.peek() === "wall" || CFG.npcStr >= CFG.npcDex) {
          this.failStr++
          this.lastFail = "str"
        } else {
          this.failDex++
          this.lastFail = "dex"
        }
      }
    })
    effect(() => {
      const xp = this.xp.value
      while (this.levelsGained < CFG.maxLevels && xp >= CFG.levelXp[this.levelsGained]) {
        this.levelsGained++
        if (this.lastFail === "dex") {
          CFG.npcDex += 1
          this.msg.value = "Уровень! Ловкость +1"
        } else {
          CFG.npcStr += 1
          this.msg.value = "Уровень! Сила +1"
        }
        this.lastFail = null
      }
    })
  }

  private repath() {
    const w = this.walker()
    const p = this.computeKnown(w.baseCell(), this.goal)
    if (p && p.length > 1) {
      if (!this.running) {
        this.pending = p
        w.restart(p)
        w.stop()
      } else {
        w.reroute(p)
      }
    }
    this.measureDist()
  }

  private lootHere(c: Cell) {
    const ch = this.chests.get(keyOf(c.x, c.y))
    if (!ch || ch.opened) return
    setFrame(ch.s, this.tex, F.chestOpen)
    ch.opened = true
    this.addEssence(CFG.rewardChest)
    this.loot()
  }

  private arrived() {
    const here = this.walker().baseCell()
    if (here.x === this.level.exit.x && here.y === this.level.exit.y) {
      this.won.value = true
      return
    }
    this.lootHere(this.goal)
    if (this.lureCell && this.goal.x === this.lureCell.x && this.goal.y === this.lureCell.y) this.clearTotem()
    this.goal = this.pickGoal(here)
    const p = this.computeKnown(here, this.goal)
    if (p && p.length > 1) this.walker().restart(p)
    this.measureDist()
  }

  private loot() {
    const pool: ("heal" | "pick" | "power")[] = ["pick", "power"]
    const r = this.invHeal.value < 1 && Math.random() < CFG.healChance ? "heal" : pool[Math.floor(Math.random() * pool.length)]
    if (r === "heal") {
      this.invHeal.value = 1
      this.msg.value = "Сундук: зелье лечения"
    } else if (r === "pick") {
      this.invPick.value += 1
      this.msg.value = "Сундук: отмычка"
    } else {
      this.invPower.value += 1
      this.msg.value = "Сундук: зелье силы"
    }
  }

  private openDoor(id: string) {
    this.doorSprites.get(id)?.forEach((s) => s.destroy())
    this.doorSprites.delete(id)
    for (const [k, v] of Array.from(this.doorOf)) if (v === id) this.doorOf.delete(k)
    this.repath()
  }

  private reject(cx: number, cy: number, why: string) {
    const T = CFG.tile
    const s = new Sprite({ size: [T, T], color: CFG.badColor, position: cellCenter({ x: cx, y: cy }) })
    s.z = 3
    this.scene.add(s)
    this.flashes.push({ s, left: CFG.flashSec })
    this.msg.value = why
  }

  private shuffleDeck() {
    const kinds: Item[] = ["wall", "wall", "spike", "spike", "totem", "monster"]
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = kinds[i]
      kinds[i] = kinds[j]
      kinds[j] = t
    }
    this.queue = kinds.map((kind) => ({ id: this.cardSeq++, kind }))
    this.syncHand()
  }

  private syncHand() {
    this.hand.value = this.queue.slice(0, 3)
    this.nextCard.value = this.queue[3] ?? null
  }

  private useCard(id: number) {
    const i = this.queue.findIndex((c) => c.id === id)
    if (i >= 0) {
      const [c] = this.queue.splice(i, 1)
      this.queue.push(c)
    }
    this.syncHand()
  }

  pickCard(c: Card) {
    if (this.item.value === c.kind && this.selId.value === c.id) {
      this.item.value = null
      this.selId.value = null
    } else {
      this.item.value = c.kind
      this.selId.value = c.id
    }
  }

  private addEssence(v: number) {
    this.essence.value = Math.min(CFG.maxEssence, this.essence.value + v)
  }

  private costOf(it: Item) {
    if (it === "monster") return BESTIARY[this.monsterKind.value].cost
    return it === "wall" ? CFG.costWall : it === "spike" ? CFG.costSpike : CFG.costTotem
  }

  private damage(src: string, essence = CFG.rewardDamage, amount = 1) {
    if (this.over()) return
    this.hp.value = Math.max(0, this.hp.value - amount)
    this.addEssence(essence)
    this.shake = CFG.shakeSec
    this.flash.value = 1
    this.msg.value = `${src}: HP −1`
    if (this.hp.value <= 0) {
      this.dead.value = true
      this.walker().stop()
    }
  }

  private tap(cx: number, cy: number) {
    const key = keyOf(cx, cy)
    const N = CFG.grid
    if (this.over()) return
    const item = this.item.value
    if (!item) {
      if (this.walls.has(key)) this.removeWall(key)
      return
    }
    const occupied =
      this.walls.has(key) || this.spikes.has(key) || this.monsterAt({ x: cx, y: cy }) !== undefined || this.totems.has(key) || this.doorOf.has(key) || this.chests.has(key)
    if (occupied || this.grid[cy * N + cx] !== CFG.tileFloor) return this.reject(cx, cy, "клетка занята")
    if (cx === this.level.exit.x && cy === this.level.exit.y) return this.reject(cx, cy, "это выход")
    const cost = this.costOf(item)
    if (item === "wall" && this.walls.size >= CFG.maxWalls) return this.reject(cx, cy, "лимит стен")
    if (this.essence.value < cost) return this.reject(cx, cy, "не хватает эссенции")
    const n = this.walker().nearCell()
    if (Math.abs(n.x - cx) + Math.abs(n.y - cy) < CFG.minDist) return this.reject(cx, cy, "слишком близко к NPC")
    const T = CFG.tile
    const pos = cellCenter({ x: cx, y: cy })
    if (item === "wall") this.grid[cy * N + cx] = CFG.tileWall
    if (item === "totem") {
      this.clearTotem()
      const s = new Sprite({ size: [T, T], position: pos })
      setFrame(s, this.tex, F.totem)
      s.z = 1
      this.scene.add(s)
      this.totems.set(key, s)
      this.lureKey = key
      this.lureCell = { x: cx, y: cy }
      this.totemActive = false
      this.lureT = 0
    } else if (item === "spike") {
      const s = new Sprite({ size: [T, T], position: pos })
      setFrame(s, this.tex, F.spike)
      s.z = 1
      this.scene.add(s)
      this.spikes.set(key, s)
    } else if (item === "wall") {
      const s = new Sprite({ size: [T, T], color: CFG.playerWallColor, position: pos })
      s.z = 1
      this.scene.add(s)
      this.walls.set(key, s)
    } else {
      const kind = this.monsterKind.value
      const def = makeMonster(kind)
      const s = new Sprite({ size: [T * 0.95, T * 0.95], position: pos })
      setFrame(s, this.tex, kind === "slime" ? F.slimeA : kind === "skeleton" ? F.skel : F.wraith)
      s.z = 1
      this.scene.add(s)
      this.monsters.push({
        s,
        kind,
        hp: def.hp,
        def: def.defense,
        parry: def.parry,
        atk: def.atkDice,
        moves: def.moves,
        ghost: def.ghost,
        cell: { x: cx, y: cy },
        next: null,
        prev: null,
        hint: null,
        hintT: 0,
        t: 0,
        think: 0,
        touch: false,
        cd: 0,
        dodges: 0,
        fight: false,
        fightT: 0,
        npcTurn: false,
        memory: new Set([key]),
      })
    }
    this.repath()
    this.wallCount.value = this.walls.size
    this.essence.value -= cost
    const used = this.selId.peek()
    this.item.value = null
    this.selId.value = null
    if (used !== null) this.useCard(used)
    this.msg.value = ""
  }

  private addPuddle(c: Cell) {
    const T = CFG.tile
    const s = new Sprite({ size: [T * 0.9, T * 0.9], color: "#4a7a52", opacity: 0.75, position: cellCenter(c) })
    s.z = 0.5
    this.scene.add(s)
    this.puddles.set(keyOf(c.x, c.y), s)
  }

  private clearTotem() {
    this.totems.forEach((s) => s.destroy())
    this.totems.clear()
    this.lureCell = null
    this.lureKey = ""
    this.totemActive = false
    this.lureT = 0
  }

  private removeWall(key: string, refund = true) {
    const s = this.walls.get(key)
    if (!s) return false
    const c = parse(key)
    s.destroy()
    this.walls.delete(key)
    this.grid[c.y * CFG.grid + c.x] = CFG.tileFloor
    this.wallCount.value = this.walls.size
    if (refund) this.addEssence(Math.round(CFG.costWall * CFG.refundRatio))
    this.repath()
    this.msg.value = ""
    return true
  }

  reset() {
    if (this.phase.value !== "idle" || this.over()) return
    for (const key of Array.from(this.walls.keys())) this.removeWall(key)
    this.cell.value = "клетка: -"
  }

  continueRoll() {
    if (this.phase.value !== "success" && this.phase.value !== "fail") return
    const key = this.rollKey
    if (this.phase.value === "success") {
      if (this.rollKind.value === "wall") {
        this.bonus.delete(key)
        if (this.removeWall(key, false)) {
          this.addEssence(CFG.rewardBreak)
          this.fury = CFG.furyTurns
          this.msg.value = `Стена сломана, +${CFG.rewardBreak} эссенции`
        }
      } else {
        this.openDoor(key)
        this.msg.value = "NPC открыл дверь"
      }
    } else {
      if (this.rollKind.value === "wall") {
        this.bonus.set(key, Math.min(CFG.maxBonus, (this.bonus.get(key) ?? 0) + CFG.failBonus))
        this.addEssence(CFG.rewardFail)
        this.msg.value = `NPC застрял, +${CFG.rewardFail} эссенции`
      }
      this.retry = CFG.retrySec
    }
    this.phase.value = "idle"
  }

  private startRoll(kind: Kind, key: string) {
    this.rollKind.value = kind
    this.rollKey = key
    if (kind === "wall") {
      let mod = CFG.npcStr + (this.bonus.get(key) ?? 0)
      let potion = ""
      if (this.invPower.value > 0) {
        this.invPower.value -= 1
        mod += CFG.powerBonus
        potion = ` (зелье +${CFG.powerBonus})`
      }
      this.rollMod = mod
      this.rollDc = CFG.dc
      this.rollLabel.value = `d20 + ${mod}${potion} vs DC ${CFG.dc}`
    } else {
      const strChance = Math.max(0, Math.min(CFG.d20, CFG.d20 + 1 - (CFG.doorStrDc - CFG.npcStr)))
      const dexChance = Math.max(0, Math.min(CFG.d20, CFG.d20 + 1 - (CFG.doorDexDc - CFG.npcDex)))
      const useStr = strChance >= dexChance
      this.rollMod = useStr ? CFG.npcStr : CFG.npcDex
      this.rollDc = useStr ? CFG.doorStrDc : CFG.doorDexDc
      this.rollLabel.value = `d20 + ${this.rollMod} (${useStr ? "Сила" : "Ловкость"}) vs DC ${this.rollDc}`
    }
    this.rollFinal = d20()
    this.rollClock = 0
    this.tickClock = 0
    this.holdClock = 0
    this.rollBig.value = "?"
    this.rollNote.value = ""
    this.phase.value = "rolling"
  }

  private rollUpdate() {
    const ph = this.phase.value
    if (ph === "success" || ph === "fail") {
      this.holdClock += Time.unscaledDt
      if (this.holdClock >= CFG.rollHoldSec) this.continueRoll()
      return
    }
    if (ph !== "rolling") return
    const d = Time.unscaledDt
    this.rollClock += d
    this.tickClock += d
    if (this.rollClock < CFG.rollSec) {
      if (this.tickClock >= CFG.rollTickSec) {
        this.tickClock = 0
        this.rollBig.value = String(d20())
      }
      return
    }
    const total = this.rollFinal + this.rollMod
    this.rollBig.value = String(total)
    this.rollNote.value = `выпало ${this.rollFinal} + ${this.rollMod} = ${total}`
    this.phase.value = total >= this.rollDc ? "success" : "fail"
    this.holdClock = 0
  }

  private rollDice(d: [number, number]) {
    let s = 0
    for (let i = 0; i < d[0]; i++) s += 1 + Math.floor(Math.random() * d[1])
    return s
  }

  private monsterStrike(m: Mob, label: string) {
    const r = d20()
    const hit = r >= CFG.mobHitDc
    this.mobRef = m
    this.mobRollText.value = `d20 = ${r} ${hit ? "✓" : "✗"}`
    this.mobRollT.value = 1.2
    if (!hit) {
      this.msg.value = "Монстр промахнулся"
      return
    }
    const dmg = this.rollDice(m.atk)
    this.damage(`${label} (${dmg})`, CFG.rewardMonsterHit, dmg)
  }

  private combat(dt: number) {
    const here = this.walker().nearCell()
    for (const k of this.spikes.keys()) {
      const c = parse(k)
      const on = here.x === c.x && here.y === c.y
      if (!on) {
        this.onSpike.delete(k)
        continue
      }
      if (this.onSpike.has(k)) continue
      this.onSpike.add(k)
      this.damage("Шип")
      if (this.over()) break
    }
    const pk = keyOf(here.x, here.y)
    const puddle = this.puddles.get(pk)
    if (puddle) {
      puddle.destroy()
      this.puddles.delete(pk)
      const r = d20()
      const chance = r + CFG.npcDex
      const ok = chance >= CFG.puddleDc
      this.npcRollText.value = `ловкость ${r}+${CFG.npcDex} = ${chance} ${ok ? "✓" : "✗"}`
      this.npcRollT.value = 1.2
      if (!ok) {
        this.walker().stuck = CFG.stuckSec
        this.msg.value = "Слизень: NPC застрял в луже"
      }
    }
    const N = CFG.grid
    const npcPos = this.npc.position
    for (const m of this.monsters) {
      if (this.over()) return
      if (m.cd > 0) m.cd = Math.max(0, m.cd - dt)
      const dx = npcPos.x - m.s.position.x
      const dy = npcPos.y - m.s.position.y
      const near = dx * dx + dy * dy <= (CFG.tile * CFG.touchRange) * (CFG.tile * CFG.touchRange)

      if (near !== m.touch) {
        m.touch = near
        m.fightT = 0
        m.npcTurn = false
        if (!near && m.cd <= 0) {
          m.cd = CFG.monsterAtkCd
          this.monsterStrike(m, "Монстр ударил в спину")
        }
      }
      if (!near) continue

      m.fightT += dt
      if (m.fightT < CFG.combatStepSec) continue
      m.fightT = 0

      if (m.npcTurn) {
        const r = d20()
        const fur = this.fury > 0 ? CFG.furyBonus : 0
        if (this.fury > 0) this.fury--
        const total = r + CFG.npcStr + fur
        const hit = total >= m.def
        this.npcRollText.value = `d20+${CFG.npcStr} = ${total} ${hit ? "✓" : "✗"}`
        this.npcRollT.value = 1.2
        if (!hit) {
          this.msg.value = `NPC промахнулся (${r}+${CFG.npcStr})`
        } else if (m.parry > 0 && Math.random() < m.parry) {
          this.msg.value = `${BESTIARY[m.kind].name} парировал удар`
        } else {
          const dmg = 1 + Math.floor(Math.max(0, CFG.npcStr - CFG.strStart) / CFG.strDamageStep)
          m.hp -= dmg
          if (m.hp > 0) {
            this.msg.value = `NPC попал по монстру на ${dmg} (${r}+${CFG.npcStr})`
          } else {
            m.s.destroy()
            this.monsters = this.monsters.filter((x) => x !== m)
            if (m.kind === "slime") this.addPuddle(m.cell)
            this.xp.value += CFG.xpKill
            this.addEssence(CFG.rewardKill)
            this.fury = CFG.furyTurns
            this.msg.value = `Монстр убит, NPC +${CFG.xpKill} XP`
            this.repath()
            continue
          }
        }
      } else {
        this.monsterStrike(m, "Монстр вцепился")
      }
      m.npcTurn = !m.npcTurn
    }
  }

  update(dt: number) {
    if (this.paused.value) return
    this.rollUpdate()
    if (this.npcRollT.value > 0) this.npcRollT.value = Math.max(0, this.npcRollT.value - dt)
    if (this.mobRollT.value > 0) this.mobRollT.value = Math.max(0, this.mobRollT.value - dt)
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt)
      const a = CFG.shakeAmp * (this.shake / CFG.shakeSec)
      this.scene.camera.position = [this.center[0] + (Math.random() - 0.5) * 2 * a, this.center[1] + (Math.random() - 0.5) * 2 * a]
    }
    if (this.flash.value > 0) this.flash.value = Math.max(0, this.flash.value - dt / CFG.hitFlashSec)
    if (this.phase.value === "idle" && !this.over()) {
      this.combat(dt)
      this.retry = Math.max(0, this.retry - dt)
      const b = this.walker().blockedBy
      if (b && !this.over()) {
        const k = keyOf(b.x, b.y)
        const door = this.doorOf.get(k)
        if (this.walls.has(k)) {
          if (this.retry <= 0) this.startRoll("wall", k)
        } else if (door) {
          if (this.invPick.value > 0) {
            this.invPick.value -= 1
            this.openDoor(door)
            this.msg.value = "NPC открыл дверь отмычкой"
          } else if (this.retry <= 0) {
            this.startRoll("door", door)
          }
        }
      }
    }
    if (this.lureCell) {
      if (!this.totemActive) {
        const npc = this.walker().baseCell()
        if (Math.abs(npc.x - this.lureCell.x) + Math.abs(npc.y - this.lureCell.y) <= CFG.totemRange) {
          this.totemActive = true
          this.lureT = CFG.lureSec
        }
      } else {
        this.lureT = Math.max(0, this.lureT - dt)
        if (this.lureT <= 0) this.clearTotem()
      }
    }
    if (this.running && !this.over()) this.stepMonsters(dt)
    if (!this.over() && (this.running || this.prepLeft > 0)) {
      const far = Math.min(1, this.distExit / CFG.regenDistRef)
      const mult = CFG.regenNear + (CFG.regenFar - CFG.regenNear) * far
      this.essence.value = Math.min(CFG.maxEssence, this.essence.value + CFG.regenBase * mult * dt)
    }
    for (const f of this.flashes) f.left -= dt
    this.flashes = this.flashes.filter((f) => {
      if (f.left > 0) return true
      f.s.destroy()
      return false
    })
  }
}

const scene = new Scene2D({ background: CFG.background }).system(Game)

const bar = UIBox(
  UIBox().style({
    height: CFG.barH,
    borderRadius: CFG.barH / 2,
    bgColor: CFG.barFill,
    width: () => `${(scene.game.essence.value / CFG.maxEssence) * 100}%`,
  }),
).style({ height: CFG.barH, borderRadius: CFG.barH / 2, bgColor: CFG.barBg, flexGrow: 1, justifyContent: "flex-start", alignItems: "flex-start" })

const ICON = {
  wall: SvgSource(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" fill="#d6dae6"/><rect x="3" y="9" width="18" height="1.4" fill="#8d94ab"/><rect x="3" y="14" width="18" height="1.4" fill="#8d94ab"/><rect x="11" y="5" width="1.4" height="4" fill="#8d94ab"/><rect x="7" y="10.4" width="1.4" height="3.6" fill="#8d94ab"/><rect x="15" y="15.4" width="1.4" height="3.6" fill="#8d94ab"/></svg>`,
  ),
  spike: SvgSource(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="18" width="20" height="3" rx="1" fill="#5a3a1a"/><path d="M4 18 L7 7 L10 18 Z" fill="#ff7a3d"/><path d="M9 18 L12 4 L15 18 Z" fill="#ffa35d"/><path d="M14 18 L17 7 L20 18 Z" fill="#ff7a3d"/></svg>`,
  ),
  totem: SvgSource(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="10" y="15" width="4" height="7" rx="1" fill="#7a5a3a"/><circle cx="12" cy="10" r="5" fill="#ffcc3d"/><path d="M8 6 L9 2 L11.5 5 Z" fill="#ffcc3d"/><path d="M16 6 L15 2 L12.5 5 Z" fill="#ffcc3d"/><circle cx="10" cy="10" r="1" fill="#12141c"/><circle cx="14" cy="10" r="1" fill="#12141c"/></svg>`,
  ),
  monster: SvgSource(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><ellipse cx="12" cy="15" rx="9" ry="6" fill="#b06bff"/><ellipse cx="9" cy="11" rx="3" ry="2" fill="#c993ff"/><circle cx="9" cy="14.5" r="1.5" fill="#fff"/><circle cx="15" cy="14.5" r="1.5" fill="#fff"/><circle cx="9" cy="14.5" r="0.6" fill="#12141c"/><circle cx="15" cy="14.5" r="0.6" fill="#12141c"/></svg>`,
  ),
}

const ITEMS: Record<Item, { name: string; desc: string; price: number; icon: SvgSource }> = {
  wall: { name: "Стена", desc: "перекрывает путь", price: CFG.costWall, icon: ICON.wall },
  spike: { name: "Шип", desc: "1 урон", price: CFG.costSpike, icon: ICON.spike },
  totem: { name: "Кот-тотем", desc: "манит NPC", price: CFG.costTotem, icon: ICON.totem },
  monster: { name: "Монстр", desc: "выбери тип", price: CFG.costMonster, icon: ICON.monster },
}

const priceOf = (k: Item) => (k === "monster" ? BESTIARY[scene.game.monsterKind.value].cost : ITEMS[k].price)

const cardFace = (c: Card) => {
  const m = ITEMS[c.kind]
  return UIButton(
    UIImage(m.icon).style({ width: 22, height: 22 }),
    UIText(m.name).style({ fontSize: 10, fontWeight: 700, color: CFG.hudText, textAlign: "center" }),
    UIText(m.desc).style({ fontSize: 8, color: "#9aa1b5", textAlign: "center" }),
    UIText(() => `${priceOf(c.kind)}`).style({ fontSize: 10, fontWeight: 700, color: CFG.markerColor }),
  )
    .named(`card-${c.id}`)
    .class({ selected: () => scene.game.selId.value === c.id })
    .style({
      flex: 1,
      height: 92,
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: 1,
      py: 4,
      borderRadius: CFG.buttonRadius,
      bgColor: "#3a3f55",
      border: "2px solid transparent",
      opacity: () => (scene.game.essence.value >= priceOf(c.kind) ? 1 : 0.45),
      $selected: { borderColor: CFG.markerColor, bgColor: "#4a5170" },
      $pressed: { opacity: 0.8 },
    })
    .onClick(() => scene.game.pickCard(c))
}

const hud = UIWidget(
  UIText(() => scene.game.msg.value).style({ color: CFG.badText, fontSize: 14, minHeight: 18 }),
  UIText(() => `Инвентарь — зелье: ${scene.game.invHeal.value}  отмычки: ${scene.game.invPick.value}  сила: ${scene.game.invPower.value}`).style({
    color: CFG.hudText,
    fontSize: 13,
  }),
  UIRow(
    UIText(() => `Эссенция: ${Math.floor(scene.game.essence.value)}/${CFG.maxEssence}`).style({ color: CFG.hudText, fontSize: 15 }),
    bar,
  ).style({ alignItems: "center", gap: 10 }),
  UIRow(
    UIText(() => `Ур ${scene.game.levelNo.value}`).style({ color: CFG.hudText, fontSize: 14, flexGrow: 1 }),
    UIText(() => `HP ${scene.game.hp.value}/${CFG.npcHp}`).style({ color: CFG.hudText, fontSize: 14 }),
    UIText(() => `XP ${scene.game.xp.value}`).style({ color: CFG.hudText, fontSize: 14 }),
  ).style({ alignItems: "center", gap: 12 }),
  UIRow(
    UIColumn(() => scene.game.hand.value.map((c) => cardFace(c))).style({ flexDirection: "row", flex: 1, gap: 6 }),
    UIColumn(() => {
      const nc = scene.game.nextCard.value
      if (!nc) return []
      const m = ITEMS[nc.kind]
      return [
        UIImage(m.icon).style({ width: 16, height: 16 }),
        UIText(m.name).style({ fontSize: 7, color: "#8a919e", textAlign: "center" }),
      ]
    }).style({
      width: 50,
      height: 92,
      borderRadius: 10,
      bgColor: "#242838",
      alignItems: "center",
      justifyContent: "center",
      gap: 2,
      opacity: 0.55,
    }),
  ).style({ gap: 6, alignItems: "stretch" }),
).style({ left: 0, right: 0, bottom: 0, gap: 6, p: CFG.hudPad, bgColor: CFG.hudBg, borderRadius: "16 16 0 0", pb: "comfort-bottom" })

const endShown = () => scene.game.won.value || scene.game.dead.value

const end = UIWidget(
  UIText(() => (scene.game.dead.value ? CFG.deadText : CFG.winText)).style({
    color: () => (scene.game.dead.value ? CFG.failColor : CFG.hudText),
    fontSize: CFG.winFont,
    fontWeight: 700,
    textAlign: "center",
  }),
  UIButton(UIText("Новая игра").style({ color: CFG.hudText, fontSize: 16 }))
    .named("again")
    .style({
      height: CFG.buttonH,
      px: 28,
      borderRadius: CFG.buttonRadius,
      bgColor: CFG.okColor,
      $pressed: { opacity: 0.8 },
    })
    .onClick(() => scene.game.restart()),
  UIButton(UIText("Главное меню").style({ color: CFG.hudText, fontSize: 16 }))
    .named("to-menu")
    .style({ height: CFG.buttonH, px: 28, borderRadius: CFG.buttonRadius, bgColor: CFG.buttonBg, $pressed: { opacity: 0.8 } })
    .onClick(() => { scene.game.toMenu(); menu.open() }),
).style({
  left: 32,
  right: 32,
  top: "28%",
  p: 20,
  gap: 14,
  alignItems: "center",
  borderRadius: 20,
  bgColor: CFG.overlayBg,
  display: () => (endShown() ? "flex" : "none"),
})

const pauseBtnStyle = {
  width: 260,
  height: 52,
  borderRadius: 12,
  bgColor: "#3a3f55",
  $pressed: { opacity: 0.8 },
} as const

const pauseScreen = UIWidget(
  UIText("ПАУЗА").style({ fontSize: 30, fontWeight: 800, color: CFG.hudText, textAlign: "center" }),
  UIText(() => `seed ${scene.game.runSeed.value}`).style({ fontSize: 12, color: "#8a919e", textAlign: "center", mb: 8 }),
  UIButton(UIText("Продолжить").style({ color: CFG.hudText, fontSize: 17 }))
    .named("resume")
    .style(pauseBtnStyle)
    .onClick(() => scene.game.resume()),
  UIButton(UIText("Рестарт").style({ color: CFG.hudText, fontSize: 17 }))
    .named("pause-restart")
    .style(pauseBtnStyle)
    .onClick(() => { scene.game.resume(); scene.game.restart() }),
  UIButton(UIText("Настройки").style({ color: CFG.hudText, fontSize: 17 }))
    .named("pause-settings")
    .style(pauseBtnStyle)
    .onClick(() => openSettings(() => scene.open())),
  UIButton(UIText("Главное меню").style({ color: CFG.hudText, fontSize: 17 }))
    .named("pause-menu")
    .style(pauseBtnStyle)
    .onClick(() => { scene.game.toMenu(); menu.open() }),
).style({
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
  justifyContent: "center",
  alignItems: "center",
  gap: 12,
  bgColor: "#0b0d14ee",
  display: () => (scene.game.paused.value ? "flex" : "none"),
})
  .onTouchStart(() => {})

const hit = UIWidget().style({
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
  bgColor: CFG.flashColor,
  opacity: () => scene.game.flash.value * 0.45,
  display: () => (scene.game.flash.value > 0 ? "flex" : "none"),
})

const rollColor = () =>
  scene.game.phase.value === "success" ? CFG.okColor : scene.game.phase.value === "fail" ? CFG.failColor : CFG.hudText

const rollText = () => {
  const g = scene.game
  const p = g.phase.value
  if (p === "rolling") return g.rollLabel.value
  if (p === "success") return `${g.rollBig.value} · УСПЕХ`
  if (p === "fail") return `${g.rollBig.value} · ПРОВАЛ`
  return ""
}

const rollTip = UIWidget(
  UIText(rollText).style({ fontSize: 16, fontWeight: 700, color: rollColor, textAlign: "center" }),
).style({
  position: "absolute",
  width: 200,
  left: () => scene.game.rollPos.value[0] - 100,
  top: () => scene.game.rollPos.value[1] - 46,
  px: 8,
  py: 6,
  borderRadius: 10,
  bgColor: "#0e1018cc",
  alignItems: "center",
  justifyContent: "center",
  display: () => (scene.game.phase.value === "idle" ? "none" : "flex"),
})

const combatDice = (text: () => string, pos: () => [number, number], t: () => number, color: string) =>
  UIWidget(UIText(text).style({ fontSize: 15, fontWeight: 700, color, textAlign: "center" })).style({
    position: "absolute",
    width: 172,
    left: () => pos()[0] - 86,
    top: () => pos()[1] - 38,
    px: 6,
    py: 4,
    borderRadius: 8,
    bgColor: "#0e1018cc",
    alignItems: "center",
    justifyContent: "center",
    display: () => (t() > 0 ? "flex" : "none"),
  })

const npcDice = combatDice(
  () => scene.game.npcRollText.value,
  () => scene.game.npcRollPos.value,
  () => scene.game.npcRollT.value,
  CFG.markerColor,
)

const mobDice = combatDice(
  () => scene.game.mobRollText.value,
  () => scene.game.mobRollPos.value,
  () => scene.game.mobRollT.value,
  CFG.badText,
)

const kindBtn = (k: MonsterKind) => {
  const d = BESTIARY[k]
  return UIButton(
    UIText(d.name).style({ fontSize: 12, fontWeight: 700, color: () => (scene.game.monsterKind.value === k ? "#12141c" : CFG.hudText) }),
    UIText(`${d.cost}`).style({ fontSize: 10, color: () => (scene.game.monsterKind.value === k ? "#12141c" : CFG.markerColor) }),
  )
    .style({
      flex: 1,
      height: 50,
      flexDirection: "column",
      justifyContent: "center",
      gap: 0,
      borderRadius: 10,
      bgColor: "#2a2f40",
      $on: { bgColor: CFG.markerColor },
      opacity: () => (scene.game.essence.value >= d.cost ? 1 : 0.5),
      $pressed: { opacity: 0.8 },
    })
    .class({ on: () => scene.game.monsterKind.value === k })
    .onClick(() => { scene.game.monsterKind.value = k })
}

const monsterPick = UIWidget(
  UIText("Какого монстра поставить?").style({ fontSize: 12, color: "#c8ccd8", mb: 2 }),
  UIRow(kindBtn("slime"), kindBtn("skeleton"), kindBtn("wraith")).style({ gap: 6 }),
).style({
  left: 16,
  right: 16,
  bottom: 266,
  gap: 4,
  p: 10,
  borderRadius: 12,
  bgColor: "#0e1018ee",
  display: () => (scene.game.item.value === "monster" ? "flex" : "none"),
})
  .onTouchStart(() => {})

scene.widgets(hit, hud, end, rollTip, npcDice, mobDice, pauseScreen, monsterPick)

// главное меню
const diff = signal<"easy" | "normal" | "hard">("normal")

const applyDiff = (d: "easy" | "normal" | "hard") => {
  diff.value = d
  if (d === "easy") {
    CFG.regenBase = 1.25
    CFG.npcHp = 8
  } else if (d === "hard") {
    CFG.regenBase = 0.8
    CFG.npcHp = 12
  } else {
    CFG.regenBase = 1.0
    CFG.npcHp = 10
  }
}

// фон главного меню
const MW = device.width
const MH = device.height

const crackPath = (x: number, y: number, w: number, h: number) =>
  `<path d="M${(x + w * (0.3 + Math.random() * 0.4)).toFixed(0)} ${y} l-4 ${(h * 0.35).toFixed(0)} l7 ${(h * 0.3).toFixed(0)} l-5 ${(h * 0.35).toFixed(0)}" stroke="#07080d" stroke-width="1.6" fill="none" stroke-linecap="round"/>`

const brickGroup = (x: number, y: number, cols: number, rows: number, cracked: boolean) => {
  const bw = 48
  const bh = 21
  const g = 3
  let s = ""
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? (bw + g) / 2 : 0
    for (let c = 0; c < cols; c++) {
      const bx = x + c * (bw + g) + off
      const by = y + r * (bh + g)
      if (bx + bw < 0 || bx > MW) continue
      const tone = ["#222736", "#1c2130", "#272d3f"][Math.floor(Math.random() * 3)]
      s += `<rect x="${bx.toFixed(0)}" y="${by.toFixed(0)}" width="${bw}" height="${bh}" rx="3" fill="${tone}"/>`
      if (cracked && Math.random() < 0.4) s += crackPath(bx, by, bw, bh)
    }
  }
  return s
}

const looseBrick = (x: number, y: number) => {
  const tone = Math.random() < 0.5 ? "#222736" : "#1c2130"
  const a = Math.round(Math.random() * 24 - 12)
  return `<rect x="${x.toFixed(0)}" y="${y.toFixed(0)}" width="48" height="21" rx="3" fill="${tone}" transform="rotate(${a} ${(x + 24).toFixed(0)} ${(y + 10).toFixed(0)})"/>`
}

const bgSvg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${MW}" height="${MH}" viewBox="0 0 ${MW} ${MH}">` +
  `<defs><radialGradient id="vig" cx="50%" cy="42%" r="80%">` +
  `<stop offset="0%" stop-color="#1b2130"/><stop offset="55%" stop-color="#0e1018"/><stop offset="100%" stop-color="#06070c"/>` +
  `</radialGradient></defs>` +
  `<rect width="${MW}" height="${MH}" fill="url(#vig)"/>` +
  brickGroup(6, MH * 0.06, 5, 3, true) +
  brickGroup(MW - 260, MH * 0.14, 4, 4, false) +
  brickGroup(20, MH * 0.73, 4, 3, true) +
  brickGroup(MW - 236, MH * 0.56, 4, 3, true) +
  looseBrick(MW * 0.16, MH * 0.44) +
  looseBrick(MW * 0.70, MH * 0.36) +
  looseBrick(MW * 0.10, MH * 0.58) +
  looseBrick(MW * 0.64, MH * 0.84) +
  `</svg>`

const torchSvg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="200" viewBox="0 0 120 200">` +
  `<defs>` +
  `<radialGradient id="tg"><stop offset="0%" stop-color="#ffb03b" stop-opacity="0.45"/><stop offset="100%" stop-color="#ffb03b" stop-opacity="0"/></radialGradient>` +
  `<linearGradient id="tf" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="#ff6a1f"/><stop offset="55%" stop-color="#ffa733"/><stop offset="100%" stop-color="#ffe9a8"/></linearGradient>` +
  `</defs>` +
  `<circle cx="60" cy="62" r="56" fill="url(#tg)"/>` +
  `<rect x="54" y="78" width="12" height="108" rx="3" fill="#2a1b12"/>` +
  `<rect x="46" y="72" width="28" height="12" rx="4" fill="#3a2818"/>` +
  `<ellipse cx="60" cy="50" rx="15" ry="26" fill="url(#tf)"/>` +
  `<ellipse cx="60" cy="58" rx="7" ry="14" fill="#ffe9a8" opacity="0.9"/>` +
  `</svg>`

const glowA = signal(0.85)
const glowB = signal(0.85)
const torchA = UIImage(SvgSource(torchSvg)).style({
  position: "absolute",
  left: 6,
  top: MH * 0.1,
  width: 84,
  height: 140,
  opacity: () => glowA.value,
})
const torchB = UIImage(SvgSource(torchSvg)).style({
  position: "absolute",
  left: MW - 78,
  top: MH * 0.76,
  width: 84,
  height: 140,
  opacity: () => glowB.value,
})

const flicker = setInterval(() => {
  glowA.value = 0.76 + Math.random() * 0.24
  glowB.value = 0.76 + Math.random() * 0.24
}, 130)

const screenStyle = {
  bgColor: "#0b0d14",
  bgImage: SvgSource(bgSvg),
  bgSize: "cover",
  justifyContent: "center",
  alignItems: "center",
  px: 24,
  py: 32,
  pt: "safe-top",
  pb: "comfort-bottom",
} as const

const MenuBtn = (label: string, fn: () => void, primary = false) =>
  UIButton(UIText(label).style({ fontSize: 18, fontWeight: 700, color: primary ? "#12141c" : CFG.hudText }))
    .style({
      height: 54,
      borderRadius: 12,
      bgColor: primary ? CFG.markerColor : "#3a3f55",
      $pressed: { opacity: 0.8 },
    })
    .onClick(fn)

const column = (...kids: any[]) =>
  UIColumn(...kids).style({ width: "100%", maxWidth: 360, gap: 12 })

const diffBtn = (label: string, key: "easy" | "normal" | "hard") =>
  UIButton(
    UIText(label).style({ fontSize: 14, fontWeight: 700, color: () => (diff.value === key ? "#12141c" : CFG.hudText) }),
  )
    .style({
      flex: 1,
      height: 46,
      borderRadius: 10,
      bgColor: "#2a2f40",
      $on: { bgColor: CFG.markerColor },
      $pressed: { opacity: 0.8 },
    })
    .class({ on: () => diff.value === key })
    .onClick(() => applyDiff(key))

let settingsBack: () => void = () => menu.open()
const openSettings = (back: () => void) => {
  settingsBack = back
  settings.open()
}

const menu = UIScreen(
  torchA,
  torchB,
  column(
    UIText("INTERRUPTION").style({ fontSize: 38, fontWeight: 800, color: CFG.markerColor, textAlign: "center" }),
    UIText("Ты не герой. Ты — подземелье.").style({ fontSize: 15, color: "#8a919e", textAlign: "center", mb: 28 }),
    MenuBtn("Играть", () => { clearInterval(flicker); scene.game.restart(); scene.open() }, true),
    MenuBtn("Настройки", () => openSettings(() => menu.open())),
    MenuBtn("Авторы", () => authors.open()),
    MenuBtn("Выйти", () => app.quit()),
  ),
).style(screenStyle)

const settings = UIScreen(
  column(
    UIText("НАСТРОЙКИ").style({ fontSize: 28, fontWeight: 800, color: CFG.hudText, textAlign: "center", mb: 20 }),
    UIText("Сложность").style({ fontSize: 14, color: "#8a919e", mt: 8 }),
    UIRow(diffBtn("Легко", "easy"), diffBtn("Обычно", "normal"), diffBtn("Сложно", "hard")).style({ gap: 8 }),
    UIText("Сложность меняет регенерацию эссенции и запас HP у NPC").style({
      fontSize: 12,
      color: "#5f6675",
      textAlign: "center",
      mt: 6,
    }),
    UIText("Вибрация").style({ fontSize: 14, color: "#8a919e", mt: 16 }),
    UIButton(UIText(() => (haptics.value ? "Включена" : "Выключена")).style({ fontSize: 16, color: CFG.hudText }))
      .style({ height: 48, borderRadius: 10, bgColor: "#2a2f40", $pressed: { opacity: 0.8 } })
      .onClick(() => { haptics.value = !haptics.value }),
    UISpacer().style({ height: 16 }),
    MenuBtn("Назад", () => settingsBack()),
  ),
).style(screenStyle)

const authors = UIScreen(
  column(
    UIText("АВТОРЫ").style({ fontSize: 28, fontWeight: 800, color: CFG.hudText, textAlign: "center", mb: 20 }),
    UIText("Идея, геймдизайн и код — команда проекта").style({ fontSize: 15, color: "#c8ccd8", textAlign: "center" }),
    UIText("Движок — Le.Codes").style({ fontSize: 15, color: "#c8ccd8", textAlign: "center" }),
    UIText("Графика и звук — процедурные").style({ fontSize: 15, color: "#8a919e", textAlign: "center" }),
    UIText("Сделано за 48 часов").style({ fontSize: 13, color: "#5f6675", textAlign: "center", mt: 16, mb: 24 }),
    MenuBtn("Назад", () => menu.open()),
  ),
).style(screenStyle)

menu.open()
