// 절대 고치지 않는다. 루프가 보지 않은 시드로 다시 재서, 평가용 시드에만 맞춘 개선인지 가려낸다. 가중치도 여기서 고정한다.
// 실행: node autoresearch/meta_eval/outer_score.ts [시드...]
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const WEIGHTS = { defects: 0.4, connect: 0.35, read: 0.25 } as const
const seeds = process.argv.length > 2 ? process.argv.slice(2) : ['9001', '9002']
const scores = seeds.map((seed) => {
  const result = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, '../eval/score.ts'), seed, '--json'], { encoding: 'utf8' })) as Record<keyof typeof WEIGHTS, { score: number }> & { isValid: boolean }
  const score = 100 * (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).reduce((sum, key) => sum + WEIGHTS[key] * result[key].score, 0)
  console.log(`확인용 시드 ${seed}: ${score.toFixed(2)}${result.isValid ? '' : ' (무효)'}  재현 문제 ${result.defects.score * 100}%  중간 연결 ${(100 * result.connect.score).toFixed(1)}%  판독 ${(100 * result.read.score).toFixed(1)}%`)
  return result.isValid ? score : 0
})
console.log(`outer_score ${(scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(2)}`)
