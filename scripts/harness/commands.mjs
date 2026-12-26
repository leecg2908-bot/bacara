// 워커의 Bash 명령이 다른 워커의 일을 망치는지 본다. 실수를 막는 난간이지 보안 경계가 아니다.
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'

export function isInside(folder, path) {
  const inner = relative(folder, path)
  return inner !== '' && !inner.startsWith('..') && !isAbsolute(inner)
}

const SUBSTITUTION = /\$\(|`/
const SHELL = String.raw`(?:^|[\s;&|(/])(?:ba|z)?sh(?=\s|$)`
const HEREDOC = /^([^\n]*?)<<-?[ \t]*(['"]?)(\w+)\2([^\n]*)\n([\s\S]*?)\n\s*\3(?!\w)/gm
const TEXT = new RegExp(String.raw`\\[\s\S]|((?:${SHELL}[^;&|"'\n]*\s-\w*c|\beval)\s+)?("(?:\\[\s\S]|[^"\\])*"|'[^']*')`, 'g')

/** 파일에 쓰거나 다른 프로그램에 넘기는 heredoc의 본문을 뺀다. 셸이 실행하는 본문은 남긴다. */
const withoutHeredocs = (command) =>
  command.replace(HEREDOC, (whole, before, quote, _name, after, body) =>
    new RegExp(`${SHELL}[^;&|]*$`).test(before) || (quote === '' && SUBSTITUTION.test(body)) ? whole : `${before}${after}`,
  )

/** 따옴표 안의 글(커밋 제목, 찾을 말)을 뺀다. 셸이 다시 실행하는 글은 남긴다. */
const withoutTexts = (command) =>
  command.replace(TEXT, (whole, runs, text) =>
    text === undefined || runs || (text.startsWith('"') && SUBSTITUTION.test(text)) ? whole : '""',
  )

/** `cd`로 옮겨 가는 폴더 중 허락하지 않은 첫 번째 것. */
function strayFolder(command, allowed, start) {
  let folder = start
  for (const [, double, single, bare] of command.matchAll(/(?:^|[;&|(\n])\s*cd\s+(?:"([^"]*)"|'([^']*)'|([^\s;&|)]+))/g)) {
    folder = resolve(folder, (double ?? single ?? bare).replace(/^~(?=\/|$)/, homedir()))
    if (!allowed.some((place) => folder === place || isInside(place, folder))) return folder
  }
  return undefined
}

/** 명령이 시작하는 자리. 인자로 적힌 파일 이름은 실행이 아니다. */
const START = String.raw`(?:^|[;&|(\n])\s*(?:\w+=\S*\s+)*`
const NPM = String.raw`\b(?:npm|pnpm|yarn|bun)(?:\s+-\S+(?:\s+[^-\s]\S*)?)*?\s+`

const GIT_WRITE =
  /\bgit(?:\s+(?:-[Cc]|--git-dir|--work-tree)\s+\S+|\s+-\S+)*\s+(?:(?:add|am|commit|push|pull|checkout|switch|restore|reset|rebase|merge|clean|cherry-pick|revert|rm|mv|update-ref)(?![\w./-])|stash(?!\s+(?:list|show)\b)|apply(?!\s+--(?:check|stat|numstat)\b)|worktree\s+(?!list\b)\w|branch\s+(?:-[dDmMf]\b|--(?:delete|move|force)\b))/
const OUTWARD = /\bgh\s|\bwrangler(?![\w./-])[^;&|\n]*(?:\bdeploy(?![\w.-])(?!.*--dry-run)|--remote)|\brelease:deploy\b|\bnode\s[^;&|\n]*deploy-pages\.mjs/
const INSTALL = new RegExp(String.raw`${NPM}(?:ci|i|install|add|un|uninstall|rm|remove|up|update|upgrade|dedupe)(?![\w:./-])`)
const HEAVY = new RegExp(
  String.raw`${NPM}(?:run\s+)?(?:t|test|check|build|test:e2e|test:coverage|android:\w+)(?![\w:./-])|\bplaywright\s+test\b|${START}(?:(?:ba|z)?sh\s+)?\S*gradlew(?![\w./-])`,
)
const LEADER_ONLY = /harness\/cli\.mjs\s+(?:init|add|next|release|requeue)\b/
const KILL_BY_NAME = /\b(?:pkill|killall)\b/

const VITEST = new RegExp(String.raw`(?:${START}|\b(?:npx|exec|node)\s+(?:-\S+\s+)*)(?:\S*/)?vitest(?:\.mjs)?(?![\w./-])([^;&|\n)]*)`, 'g')
const VALUED = /\s(?:-t|--(?:testNamePattern|reporter|config|project|environment|maxWorkers|testTimeout|hookTimeout|bail|retry))\s+\S+/g
const REDIRECT = /\d?>{1,2}\s*\S+/g
/** 시험 파일을 고르지 않으면 vitest는 저장소의 시험을 모두 돌린다. */
const picksTests = (options) =>
  options
    .replace(REDIRECT, '')
    .replace(VALUED, '')
    .split(/\s+/)
    .some((word) => word !== '' && !/^(?:-|(?:run|watch|related|list)$)/.test(word))

/**
 * 막아야 하면 그 까닭, 아니면 undefined.
 * Claude Code는 지금 폴더(cwd)와 같은 `cd` 앞머리를 떼고 훅에 넘기므로, 이미 이 체크아웃 안이면 앞머리가 없어도 된다.
 */
export function commandProblem(raw, { root, cwd, scratchpad, task }) {
  const written = withoutHeredocs(raw.trimStart())
  const isHere = cwd !== undefined && (cwd === root || isInside(root, cwd))
  if (!isHere && (!written.startsWith(`cd ${root}`) || !/^(?:$|[\s;&|/])/.test(written.slice(`cd ${root}`.length)))) {
    return `명령을 \`cd ${root} && \`로 시작하세요. 다른 체크아웃에서는 다른 에이전트가 일하고 있습니다.`
  }
  const stray = strayFolder(written, [root, scratchpad, '/tmp', '/private/tmp', tmpdir(), `/private${tmpdir()}`].filter(Boolean), isHere ? cwd : '/')
  if (stray) return `${root} 밖의 ${stray}로 옮겨 가지 마세요. 다른 체크아웃에서는 다른 에이전트가 일하고 있습니다.`

  const command = withoutTexts(written).replace(/\d?>&\d/g, '')
  if (GIT_WRITE.test(command)) return 'git 상태를 바꾸지 마세요. 커밋은 submit이 하고, 되돌릴 때는 파일을 직접 고칩니다.'
  if (OUTWARD.test(command)) return '배포하거나 원격 저장소를 바꾸는 명령은 쓸 수 없습니다.'
  if (INSTALL.test(command)) return '의존성은 모두 설치돼 있습니다. 바꿔야 하면 block으로 알리세요.'
  if (KILL_BY_NAME.test(command)) return '다른 워커가 돌리는 시험까지 끝납니다. 자기가 띄운 것만 PID로 끝내세요.'
  if (LEADER_ONLY.test(command)) return '리더나 훅이 없는 도구만 쓰는 명령입니다. 다음 작업은 답을 끝내면 훅이 줍니다.'
  for (const [, target] of command.matchAll(/harness\/cli\.mjs\s+(?:submit|block)\s+(\S+)/g)) {
    if (target !== task?.id) return `맡은 작업은 ${task?.id ?? '없음'}입니다. ${target}을 제출할 수 없습니다.`
  }
  const wholeRun = '전체 검사는 리더가 통합할 때 돌립니다. 필요한 시험 파일만 `npx vitest run <파일> --maxWorkers=1`로 돌리세요.'
  if (!task?.heavy && HEAVY.test(command)) return wholeRun
  for (const [, options] of command.matchAll(VITEST)) {
    if (!/--maxWorkers[= ]1\b/.test(options)) return '워커 여럿이 함께 돌리므로 vitest에 `--maxWorkers=1`을 붙이세요.'
    if (!task?.heavy && !picksTests(options)) return wholeRun
  }
  return undefined
}
