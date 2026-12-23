import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8')
const color = (name: string) => {
  const value = new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(css)?.[1]
  if (!value) throw new Error(`토큰이 없다: ${name}`)
  return value
}
function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string) {
  const [light = 0, dark = 0] = [luminance(color(a)), luminance(color(b))].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

describe('색 대비', () => {
  it.each([
    ['text', 'bg'], ['text', 'surface'], ['text-muted', 'bg'], ['text-muted', 'surface'],
    ['accent', 'bg'], ['accent', 'surface'], ['warn', 'bg'], ['warn', 'surface'], ['danger', 'bg'], ['danger', 'surface'],
    ['on-accent', 'accent'], ['bg', 'warn'],
    ['on-result', 'banker'], ['on-result', 'player'], ['on-result', 'tie'],
    ['banker', 'grid'], ['player', 'grid'], ['tie', 'grid'],
  ])('글자 %s / %s는 4.5:1 이상', (a, b) => expect(contrast(a, b)).toBeGreaterThanOrEqual(4.5))

  it.each([['line', 'bg'], ['line', 'surface']])('테두리 %s / %s는 3:1 이상', (a, b) => expect(contrast(a, b)).toBeGreaterThanOrEqual(3))
})

const styles = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
  (path) => path.endsWith('.css') && !path.endsWith('tokens.css') && !/^(dev|demo)\//.test(path),
)

it('색은 토큰 변수로만 쓴다', () => {
  const found = styles.flatMap((path) =>
    [...readFileSync(join(root, path), 'utf8').matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/gi)].map((match) => `${path}: ${match[0]}`),
  )
  expect(found).toEqual([])
})

it('쓰는 변수는 모두 정의돼 있다', () => {
  const defined = new Set([...css.matchAll(/(--[\w-]+):/g)].map((match) => match[1]))
  for (const path of styles) {
    const text = readFileSync(join(root, path), 'utf8')
    const local = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]))
    for (const [, name] of text.matchAll(/var\((--[\w-]+)(?=\))/g)) expect(defined.has(name) || local.has(name), `${path}: ${name}`).toBe(true)
  }
})
