/**
 * The Sakura art must be the real board: board.png has a pin painted at every circle the physics
 * simulates (pins, bell bodies, kickers), so the pretty board is exactly what the balls hit.
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '@pachinko/physics'

/** Minimal PNG reader for the art (8-bit RGB / RGBA / palette): pixel colour as 'rrggbb'. */
function readPng(path: string): (x: number, y: number) => string {
  const data = readFileSync(path)
  let pos = 8
  let width = 0
  let colorType = 0
  let palette: Buffer | null = null
  const idat: Buffer[] = []
  while (pos < data.length) {
    const length = data.readUInt32BE(pos)
    const type = data.toString('latin1', pos + 4, pos + 8)
    const chunk = data.subarray(pos + 8, pos + 8 + length)
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0)
      colorType = chunk[9]
    } else if (type === 'PLTE') palette = chunk
    else if (type === 'IDAT') idat.push(chunk)
    pos += 12 + length
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const rows: Uint8Array[] = []
  let prev = new Uint8Array(stride)
  for (let i = 0; i < raw.length; i += stride + 1) {
    const filter = raw[i]
    const line = Uint8Array.from(raw.subarray(i + 1, i + 1 + stride))
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0
      const b = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      const p = a + b - c
      const pred =
        filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1
        : filter === 4 ? (Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c)
        : 0
      line[x] = (line[x] + pred) & 0xff
    }
    rows.push(line)
    prev = line
  }
  const hex = (r: number, g: number, b: number) => [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
  return (x, y) => {
    const row = rows[y]
    if (bpp === 1 && palette) {
      const i = row[x] * 3
      return hex(palette[i], palette[i + 1], palette[i + 2])
    }
    return hex(row[x * bpp], row[x * bpp + 1], row[x * bpp + 2])
  }
}

const pixel = readPng(new URL('../../public/art/board.png', import.meta.url).pathname)
const FACE = new Set(['1b1f3a', '232a4d', '2f3866']) // the navy board face and its star dots

describe('board.png lines up with the physics', () => {
  it('has a painted pin (not the empty navy face) under every simulated circle', () => {
    for (const c of [...DEFAULT_CONFIG.pins, ...DEFAULT_CONFIG.kickers]) {
      expect(FACE.has(pixel(Math.floor(c.x), Math.floor(c.y))), `circle at ${c.x},${c.y}`).toBe(false)
    }
  })
})
