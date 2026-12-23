// 화면 프로필의 숫자 견본을 만든다. 눈으로 읽은 집계와 그 시각을 주면 숫자 모양의 평균을 출력한다.
// 실행: node scripts/vision-digits.ts <영상> <프로필 ID> <x,y,너비,높이(화소)> <초=전체/뱅커/플레이어/타이> ...
// 예:   node scripts/vision-digits.ts video.mp4 evolution-speed-mobile 0,905,592,170 60=12/3/9/0
import type { BoardCounts } from '@scoreboard/vision'
import { cropPanel } from '../packages/vision/src/panel.ts'
import { SCREEN_PROFILES } from '../packages/vision/src/profiles/index.ts'
import { readGlyphs } from '../packages/vision/src/readCounts.ts'
import { eachFrame } from './lib/videoFrames.ts'

const [video, profileId, area = '', ...samples] = process.argv.slice(2)
const profile = SCREEN_PROFILES.find((candidate) => candidate.id === profileId)
const [x = 0, y = 0, width = 0, height = 0] = area.split(',').map(Number)
if (!video || !profile || !height || samples.length === 0) throw new Error('사용법은 이 파일의 맨 위를 보세요.')

const seen = new Map<number, number[][]>()
for (const sample of samples) {
  const [at, values = ''] = sample.split('=')
  const [total = '', banker = '', player = '', tie = ''] = values.split('/')
  await eachFrame(video, { crop: { x, y, width, height }, start: Number(at), seconds: 0.5, fps: 2 }, (image) => {
    const panel = cropPanel(image, { x: 0, y: 0, width: 1, height: 1 }, profile.panelSize)
    for (const [name, digits] of Object.entries({ total, banker, player, tie })) {
      const glyphs = readGlyphs(panel, profile, name as keyof BoardCounts)
      if (glyphs.length !== digits.length) throw new Error(`${at}초 ${name}: 숫자 ${digits.length}개를 기대했으나 ${glyphs.length}개`)
      glyphs.forEach((glyph, index) => {
        const digit = Number(digits[index])
        seen.set(digit, [...(seen.get(digit) ?? []), glyph])
      })
    }
  })
}
const lines = [...seen]
  .sort(([a], [b]) => a - b)
  .map(([digit, glyphs]) => {
    const mean = (glyphs[0] ?? []).map((_, index) => glyphs.reduce((sum, glyph) => sum + (glyph[index] ?? 0), 0) / glyphs.length)
    return `  { digit: ${digit}, glyph: '${mean.map((value) => Math.min(9, Math.round(value * 9))).join('')}' },`
  })
console.log(`// scripts/vision-digits.ts로 만들었다. 숫자 모양의 밝기만 담는다.
import type { DigitTemplate } from '../types.ts'

export const evolutionDigits: readonly DigitTemplate[] = [
${lines.join('\n')}
]`)
