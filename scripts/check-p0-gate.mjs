// P3를 시작할 수 있는지 확인한다(PRD 9장, P3-T0.1). 읽기만 한다. 값은 사람이 직접 시험하고 바꾼다.
// 사용법: node scripts/check-p0-gate.mjs
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const FILE = 'docs/validation/p0-result.md'
const REQUIRED = {
  d02: ['approved', '대로 판독 승인'],
  pc_capture: ['pass', 'PC에서 라이브 화면이 검게 나오지 않는지 확인'],
  android_capture: ['pass', '안드로이드에서 라이브 화면이 검게 나오지 않는지 확인'],
  recent_footage: ['pass', '최근 화면의 녹화를 같은 방식으로 읽을 수 있는지 확인'],
}

export function gateProblems(text) {
  const header = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? ''
  return Object.entries(REQUIRED).flatMap(([key, [expected, meaning]]) => {
    const values = [...header.matchAll(/^(\w+):[ \t]*(.*)$/gm)].filter((match) => match[1] === key).map((match) => match[2].trim())
    if (values.length === 1 && values[0] === expected) return []
    return [`${key}: ${values.join(', ') || '없음'} (필요한 값 ${expected}) - ${meaning}`]
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = gateProblems(readFileSync(join(import.meta.dirname, '..', FILE), 'utf8'))
  if (problems.length > 0) {
    console.error(`P3를 시작할 수 없습니다. ${FILE}의 "사람이 할 일"을 마친 뒤 값을 바꾸세요.\n${problems.map((problem) => `- ${problem}`).join('\n')}`)
    process.exitCode = 1
  } else console.log('P3를 시작할 수 있습니다.')
}
