import { CFG } from "./config"

const T = CFG.tile
export const F = {
  floor: 0,
  wall: 1,
  door: 17,
  chest: 18,
  chestOpen: 19,
  npcA: 20,
  npcB: 21,
  slimeA: 22,
  slimeB: 23,
  pwall: 24,
  spike: 25,
  exit: 26,
  glow: 27,
  dust: 28,
  orb: 29,
  torch: 30,
  totem: 31,
  skel: 32,
  wraith: 33,
}
export const COLS = 34
export const ACCENT = CFG.barFill

const disc = (c: Canvas, x: number, y: number, r: number, color: string) => {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fill()
}

const hash = (x: number, y: number) => ((x * 73856093) ^ (y * 19349663)) >>> 0

const drawFloor = (c: Canvas, o: number) => {
  c.fillStyle = "#1f232f"
  c.fillRect(o, 0, T, T)
  c.fillStyle = "#282d3b"
  c.fillRect(o, 0, T, 1)
  c.fillRect(o, 0, 1, T)
  c.fillStyle = "#252a37"
  c.fillRect(o + 7, 9, 2, 2)
  c.fillRect(o + 21, 20, 2, 2)
  c.fillRect(o + 14, 26, 3, 1)
}

const drawWall = (c: Canvas, o: number, mask: number) => {
  c.fillStyle = "#3c4357"
  c.fillRect(o, 0, T, T)
  c.fillStyle = "#333a4d"
  c.fillRect(o, 15, T, 2)
  c.fillRect(o + 15, 0, 2, 15)
  c.fillRect(o + 7, 17, 2, 15)
  c.fillRect(o + 23, 17, 2, 15)
  const hi = "#7a829c"
  const lo = "#262b3a"
  if (!(mask & 1)) {
    c.fillStyle = hi
    c.fillRect(o, 0, T, 4)
  }
  if (!(mask & 2)) {
    c.fillStyle = lo
    c.fillRect(o + T - 4, 0, 4, T)
  }
  if (!(mask & 4)) {
    c.fillStyle = lo
    c.fillRect(o, T - 5, T, 5)
  }
  if (!(mask & 8)) {
    c.fillStyle = "#5a627a"
    c.fillRect(o, 0, 4, T)
  }
}

export const buildAtlas = (): Texture2D => {
  const c = new Canvas(T * COLS, T, { pixelRatio: 1 })
  const at = (i: number) => i * T
  drawFloor(c, at(F.floor))
  for (let m = 0; m < 16; m++) drawWall(c, at(F.wall + m), m)

  let o = at(F.door)
  c.fillStyle = "#7a4f28"
  c.fillRect(o + 1, 1, T - 2, T - 2)
  c.fillStyle = "#4a2e15"
  c.fillRect(o + 1, 8, T - 2, 3)
  c.fillRect(o + 1, 21, T - 2, 3)
  c.fillRect(o + 10, 1, 1, T - 2)
  c.fillRect(o + 21, 1, 1, T - 2)
  disc(c, o + 16, 16, 4, ACCENT)
  disc(c, o + 16, 16, 1.5, "#4a2e15")

  o = at(F.chest)
  c.fillStyle = "#1a1d27"
  c.fillRect(o + 4, 22, 24, 4)
  c.fillStyle = "#8a5a22"
  c.fillRect(o + 5, 12, 22, 12)
  c.fillStyle = "#a36d2b"
  c.fillRect(o + 5, 8, 22, 6)
  c.fillStyle = ACCENT
  c.fillRect(o + 5, 13, 22, 2)
  c.fillRect(o + 14, 12, 4, 6)

  o = at(F.chestOpen)
  c.fillStyle = "#1a1d27"
  c.fillRect(o + 4, 22, 24, 4)
  c.fillStyle = "#6b4519"
  c.fillRect(o + 5, 12, 22, 12)
  c.fillStyle = "#0f1118"
  c.fillRect(o + 7, 13, 18, 4)
  c.fillStyle = ACCENT
  c.fillRect(o + 11, 14, 3, 2)
  c.fillRect(o + 17, 14, 4, 2)
  c.fillStyle = "#8a5a22"
  c.fillRect(o + 5, 4, 22, 5)

  for (const [i, step] of [[F.npcA, 0], [F.npcB, 1]]) {
    o = at(i)
    c.fillStyle = "#12141c"
    c.fillRect(o + (step ? 9 : 8), 24, 5, 5)
    c.fillRect(o + (step ? 18 : 19), 24, 5, 5)
    disc(c, o + 16, 16, 11, "#ff5a7a")
    disc(c, o + 16, 13, 8, "#ff7f98")
    disc(c, o + 12, 14, 3, "#ffffff")
    disc(c, o + 20, 14, 3, "#ffffff")
    disc(c, o + 13, 15, 1.5, "#12141c")
    disc(c, o + 21, 15, 1.5, "#12141c")
  }

  for (const [i, wide] of [[F.slimeA, 0], [F.slimeB, 1]]) {
    o = at(i)
    c.fillStyle = "#b06bff"
    c.beginPath()
    c.ellipse(o + 16, 21, wide ? 13 : 11, wide ? 8 : 10, 0, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = "#c993ff"
    c.beginPath()
    c.ellipse(o + 14, 17, 4, 3, 0, 0, Math.PI * 2)
    c.fill()
    disc(c, o + 12, 21, 2.5, "#ffffff")
    disc(c, o + 20, 21, 2.5, "#ffffff")
    disc(c, o + 12, 22, 1.2, "#12141c")
    disc(c, o + 20, 22, 1.2, "#12141c")
  }

  o = at(F.pwall)
  c.fillStyle = "#cfd4e4"
  c.fillRect(o + 1, 1, T - 2, T - 2)
  c.fillStyle = "#eef0f8"
  c.fillRect(o + 1, 1, T - 2, 3)
  c.fillRect(o + 1, 1, 3, T - 2)
  c.fillStyle = "#8d94ab"
  c.fillRect(o + 1, T - 5, T - 2, 4)
  c.fillRect(o + T - 5, 1, 4, T - 2)
  disc(c, o + 16, 16, 4, ACCENT)

  o = at(F.spike)
  c.fillStyle = "#1a1d27"
  c.fillRect(o + 3, 22, 26, 6)
  c.fillStyle = "#ff7a3d"
  for (const x of [4, 12, 20]) {
    c.beginPath()
    c.moveTo(o + x, 24)
    c.lineTo(o + x + 4, 6)
    c.lineTo(o + x + 8, 24)
    c.closePath()
    c.fill()
  }
  c.fillStyle = "#ffb08a"
  for (const x of [4, 12, 20]) c.fillRect(o + x + 3, 10, 2, 8)

  o = at(F.exit)
  disc(c, o + 16, 16, 14, "#1c6b42")
  disc(c, o + 16, 16, 11, "#27a362")
  disc(c, o + 16, 16, 7, "#3ddc84")
  disc(c, o + 16, 16, 3, "#d8ffe9")

  o = at(F.glow)
  for (let r = 15; r >= 2; r -= 1) disc(c, o + 16, 16, r, "#ffb03b" + (r > 8 ? "07" : "0d"))

  o = at(F.dust)
  disc(c, o + 16, 16, 9, "#c8ccd8aa")
  disc(c, o + 16, 16, 5, "#e6e9f2cc")

  o = at(F.orb)
  disc(c, o + 16, 16, 9, ACCENT + "55")
  disc(c, o + 16, 16, 6, ACCENT)
  disc(c, o + 15, 15, 2.5, "#fff6c7")

  o = at(F.torch)
  c.fillStyle = "#5a3a1a"
  c.fillRect(o + 14, 14, 4, 12)
  c.fillStyle = "#ff7a1f"
  c.beginPath()
  c.moveTo(o + 16, 3)
  c.lineTo(o + 21, 14)
  c.lineTo(o + 11, 14)
  c.closePath()
  c.fill()
  c.fillStyle = ACCENT
  c.beginPath()
  c.moveTo(o + 16, 8)
  c.lineTo(o + 19, 14)
  c.lineTo(o + 13, 14)
  c.closePath()
  c.fill()

  o = at(F.totem)
  c.fillStyle = "#3a2818"
  c.fillRect(o + 13, 19, 6, 12)
  c.fillStyle = "#5a3a1a"
  c.fillRect(o + 10, 17, 12, 4)
  disc(c, o + 16, 11, 7, "#ffcc3d")
  c.fillStyle = "#ffcc3d"
  c.beginPath()
  c.moveTo(o + 10, 8)
  c.lineTo(o + 12, 2)
  c.lineTo(o + 15, 7)
  c.closePath()
  c.fill()
  c.beginPath()
  c.moveTo(o + 22, 8)
  c.lineTo(o + 20, 2)
  c.lineTo(o + 17, 7)
  c.closePath()
  c.fill()
  disc(c, o + 13, 11, 1.5, "#12141c")
  disc(c, o + 19, 11, 1.5, "#12141c")
  c.fillStyle = "#ffb03b"
  disc(c, o + 16, 26, 2, "#ffb03b")

  o = at(F.skel)
  c.fillStyle = "#d8dce8"
  disc(c, o + 16, 10, 7, "#d8dce8")
  c.fillStyle = "#1a1d27"
  disc(c, o + 13, 10, 1.8, "#1a1d27")
  disc(c, o + 19, 10, 1.8, "#1a1d27")
  c.fillStyle = "#d8dce8"
  c.fillRect(o + 14, 17, 4, 9)
  c.fillRect(o + 9, 19, 14, 2)
  c.fillRect(o + 10, 23, 12, 2)
  c.fillRect(o + 11, 26, 3, 5)
  c.fillRect(o + 18, 26, 3, 5)
  c.fillStyle = "#9aa1b5"
  c.fillRect(o + 9, 19, 2, 2)
  c.fillRect(o + 21, 19, 2, 2)

  o = at(F.wraith)
  c.fillStyle = "#6f4bd8"
  c.beginPath()
  c.moveTo(o + 16, 3)
  c.lineTo(o + 26, 19)
  c.lineTo(o + 23, 29)
  c.lineTo(o + 19, 24)
  c.lineTo(o + 16, 29)
  c.lineTo(o + 13, 24)
  c.lineTo(o + 9, 29)
  c.lineTo(o + 6, 19)
  c.closePath()
  c.fill()
  disc(c, o + 13, 14, 1.8, "#c9b6ff")
  disc(c, o + 19, 14, 1.8, "#c9b6ff")

  return Texture2D.fromCanvas(c)
}

export const autoIndex = (data: number[], n: number): number[] => {
  const wall = (x: number, y: number) => x < 0 || y < 0 || x >= n || y >= n || data[y * n + x] === CFG.tileWall
  return data.map((t, k) => {
    if (t !== CFG.tileWall) return F.floor
    const x = k % n
    const y = Math.floor(k / n)
    const mask = (wall(x, y - 1) ? 1 : 0) | (wall(x + 1, y) ? 2 : 0) | (wall(x, y + 1) ? 4 : 0) | (wall(x - 1, y) ? 8 : 0)
    return F.wall + mask
  })
}

export const torchCells = (data: number[], n: number): { x: number; y: number }[] => {
  const out: { x: number; y: number }[] = []
  for (let y = 1; y < n - 1; y++) {
    for (let x = 1; x < n - 1; x++) {
      if (data[y * n + x] !== CFG.tileWall) continue
      if (data[(y + 1) * n + x] !== CFG.tileFloor) continue
      if (hash(x, y) % 9 === 0 && out.length < 16) out.push({ x, y })
    }
  }
  return out
}

export const setFrame = (s: Sprite, tex: Texture2D, i: number) => {
  s.texture = tex
  s.color = "#ffffff"
  s.setFramePx(i * T, 0, T, T)
}
