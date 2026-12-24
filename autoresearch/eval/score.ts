// 고정 평가를 모두 동시에 재고 점수 하나로 합친다. 루프 중에는 eval/과 meta_eval/을 고치지 않는다.
// 실행: node autoresearch/eval/score.ts [시드] [--json]
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const root = join(import.meta.dirname, '../..')
const FROZEN = join(root, 'autoresearch/meta_eval/frozen.json')
const frozen = JSON.parse(readFileSync(FROZEN, 'utf8')) as Record<string, string>
for (const [file, expected] of Object.entries(frozen)) {
  const actual = createHash('sha256').update(readFileSync(join(root, file))).digest('hex')
  if (actual !== expected) throw new Error(`고정한 평가 파일이 바뀌었습니다: ${file}`)
}

interface Part {
  score: number
  wrong: number
  [key: string]: unknown
}
const seed = process.argv[2] ?? '1'
const run = async (file: string, ...args: string[]): Promise<Part> => {
  const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, file), ...args], { cwd: root, maxBuffer: 1e8 })
  return JSON.parse(stdout) as Part
}
const [defects, connect, ...reads] = await Promise.all([
  run('defects.ts'),
  run('connect.ts', seed),
  ...['1~29', '30~59', '60~85', '100~112'].map((group) => run('read.ts', seed, group)),
])
const read: Part = {
  score: reads.reduce((sum, part) => sum + part.score, 0) / reads.length,
  wrong: reads.reduce((sum, part) => sum + part.wrong, 0),
  groups: Object.assign({}, ...reads.map((part) => part.groups)) as unknown,
  wrongs: reads.flatMap((part) => part.wrongs),
}
const weights = JSON.parse(readFileSync(join(root, 'autoresearch/outer/metric_weights.json'), 'utf8')) as Record<'defects' | 'connect' | 'read', number>
const total = weights.defects * defects.score + weights.connect * connect.score + weights.read * read.score
/** 틀린 것을 맞다고 하면 점수가 올라도 인정하지 않는다. 느려진 것도 같다. */
const isValid = defects.wrong + connect.wrong + read.wrong === 0 && (connect.slowest as number) < 250
const result = { score: Number((100 * total).toFixed(2)), isValid, defects, connect, read }
if (process.argv.includes('--json')) console.log(JSON.stringify(result))
else {
  console.log(`점수 ${result.score} ${isValid ? '' : '(무효)'}  재현 문제 ${defects.passed}/${defects.all}  중간 연결 ${(100 * connect.score).toFixed(1)}%  판독 ${(100 * read.score).toFixed(1)}%  틀림 ${connect.wrong + read.wrong}  깨진 시험 ${defects.wrong}  최대 ${connect.slowest}ms`)
  if (process.argv.includes('-v')) console.log(JSON.stringify({ connect, read, broken: defects.broken, left: defects.left }, null, 1))
}
