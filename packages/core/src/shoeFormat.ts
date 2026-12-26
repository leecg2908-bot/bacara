// CSV 감싸기 구조는 nine-road-baccarat-lab(MIT)의 src/game/historyExport.ts를 참고했다.
import { areHandCards } from './handCards.ts'
import { MAX_ROUNDS } from './ledger.ts'
import type { Round, RoundSource, Shoe, Winner } from './types.ts'

export const MAX_TITLE_LENGTH = 60
/** migrations의 length(rounds_json) 제한과 같다. */
export const MAX_ROUNDS_JSON_LENGTH = 65536
/** 백업 파일 하나의 슈 수 상한. rounds_json의 65,536자 상한처럼, 깨졌거나 악의적인 파일이 메모리와 시간을 다 쓰기 전에 거절한다. */
export const MAX_SHOES = 10_000
/** 9999-12-31T23:59:59.999Z. 이 안에서는 ISO 8601 연도가 네 자리다. */
const MAX_TIME = 253402300799999

export interface StoredRound {
  id: string
  w: 'B' | 'P' | 'T'
  pp: 0 | 1
  bp: 0 | 1
  /** 카드 값 0~9, 딜 순서 */
  c?: number[]
  s: 'm' | 'a' | 'c'
  t: number
}

export interface RoundsJson {
  v: 1
  rounds: StoredRound[]
}

/** 서버로 보내는 슈. 기기에만 두는 conflictOf가 없다. */
export type SyncShoe = Omit<Shoe, 'rounds' | 'conflictOf'> & { rounds: RoundsJson }

/** 내려받는 파일의 슈. 기기 백업이므로 conflictOf를 남긴다. */
export type ExportedShoe = SyncShoe & Pick<Shoe, 'conflictOf'>

export interface ShoeExportFile {
  format: 'baccarat-scoreboard'
  v: 1
  shoes: ExportedShoe[]
}

export type FormatErrorCode =
  | 'too-large'
  | 'invalid-json'
  | 'not-object'
  | 'unknown-key'
  | 'unknown-version'
  | 'invalid-value'
  | 'too-many-rounds'
  | 'too-many-shoes'
  | 'duplicate-id'

/** 사용자의 데이터 내용은 담지 않는다. field는 정해진 키 이름, index는 배열 위치다. */
export interface FormatError {
  code: FormatErrorCode
  field?: keyof StoredRound | keyof ExportedShoe | 'format' | 'v' | 'shoes'
  index?: number
}

export type FormatResult<T> = { ok: true; value: T } | { ok: false; error: FormatError }

const winnerCodes = { banker: 'B', player: 'P', tie: 'T' } as const satisfies Record<Winner, StoredRound['w']>
const sourceCodes = { manual: 'm', auto: 'a', confirmed: 'c' } as const satisfies Record<RoundSource, StoredRound['s']>
const winners = new Map<unknown, Winner>([['B', 'banker'], ['P', 'player'], ['T', 'tie']])
const sources = new Map<unknown, RoundSource>([['m', 'manual'], ['a', 'auto'], ['c', 'confirmed']])

// 문자 종류를 제한해야 JSON에서 길이가 늘지 않아 200판이 65,536자를 넘지 않는다.
const ROUND_ID = /^[A-Za-z0-9_-]{1,64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const fail = (code: FormatErrorCode, field?: FormatError['field'], index?: number) => ({
  ok: false as const,
  error: { code, ...(field !== undefined && { field }), ...(index !== undefined && { index }) },
})

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** required는 모두 자기 속성이어야 하고, 그 밖에는 optional만 허용한다. 맞으면 null. */
function shapeError(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): FormatErrorCode | null {
  if (!required.every((key) => Object.hasOwn(value, key))) return 'invalid-value'
  return Object.keys(value).every((key) => required.includes(key) || optional.includes(key)) ? null : 'unknown-key'
}

const isCount = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max

const isTime = (value: unknown): value is number => isCount(value, MAX_TIME)

const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

const LATEST_VERSION = 1
/** 이 앱이 아직 모르는, 더 새 앱의 형식 버전인지. 백업의 v와 슈의 schemaVersion에 같이 쓴다. */
export const isFutureVersion = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value > LATEST_VERSION

const roundKeys = ['id', 'w', 'pp', 'bp', 's', 't']
const roundOptionalKeys = ['c']
const roundsKeys = ['v', 'rounds']
const shoeKeys = ['id', 'title', 'status', 'rounds', 'startedAt', 'updatedAt', 'revision', 'schemaVersion']
const syncOptionalKeys = ['deletedAt']

/**
 * 이 앱이 읽을 수 있는 동기화 형식. 검증에 쓰는 키 목록으로 만들어, 키를 더하거나 버전을 올리면 저절로 달라진다.
 * 동기화는 읽지 못한 슈를 건너뛸 때 이 값을 적어 두고, 값이 달라지면 처음부터 다시 받는다.
 */
export const SYNC_FORMAT = JSON.stringify([LATEST_VERSION, shoeKeys, syncOptionalKeys, roundsKeys, roundKeys, roundOptionalKeys])

// 제어 문자(Cc)와 양방향 제어 문자는 제목 표시를 깨뜨리거나 뒤집는다. 이미 내보낸 백업과 호환되게 거절하지 않고 지운다.
const TITLE_CONTROL = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu

export function cleanTitle(title: string): string {
  return [...title.replaceAll(TITLE_CONTROL, '').trim()].slice(0, MAX_TITLE_LENGTH).join('').trimEnd()
}

// SQLite의 length()는 코드 포인트를 세고 NUL에서 멈추므로 NUL을 거절한다.
const isTitle = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_TITLE_LENGTH * 2 &&
  [...value].length <= MAX_TITLE_LENGTH &&
  !value.includes('\u0000')

export function encodeRounds(rounds: readonly Round[]): RoundsJson {
  return {
    v: 1,
    rounds: rounds.map((round) => ({
      id: round.id,
      w: winnerCodes[round.winner],
      pp: round.playerPair ? 1 : 0,
      bp: round.bankerPair ? 1 : 0,
      ...(round.cards !== undefined && { c: [...round.cards] }),
      s: sourceCodes[round.source],
      t: round.recordedAt,
    })),
  }
}

function decodeRound(input: unknown, index: number): FormatResult<Round> {
  if (!isObject(input)) return fail('not-object', undefined, index)
  const shape = shapeError(input, roundKeys, roundOptionalKeys)
  if (shape) return fail(shape, undefined, index)
  const { id, w, pp, bp, c, s, t } = input
  const winner = winners.get(w)
  const source = sources.get(s)
  if (typeof id !== 'string' || !ROUND_ID.test(id)) return fail('invalid-value', 'id', index)
  if (winner === undefined) return fail('invalid-value', 'w', index)
  if (pp !== 0 && pp !== 1) return fail('invalid-value', 'pp', index)
  if (bp !== 0 && bp !== 1) return fail('invalid-value', 'bp', index)
  if (source === undefined) return fail('invalid-value', 's', index)
  if (!isTime(t)) return fail('invalid-value', 't', index)
  if (Object.hasOwn(input, 'c') && !areHandCards(c)) return fail('invalid-value', 'c', index)
  return {
    ok: true,
    value: { id, winner, playerPair: pp === 1, bankerPair: bp === 1, ...(areHandCards(c) && { cards: [...c] }), source, recordedAt: t },
  }
}

/** 파싱된 rounds_json을 검증한다. round_count 일치는 결과의 length로 호출자가 확인한다. */
export function decodeRounds(input: unknown): FormatResult<Round[]> {
  if (!isObject(input)) return fail('not-object')
  if (isFutureVersion(input.v)) return fail('unknown-version', 'v')
  const shape = shapeError(input, roundsKeys)
  if (shape) return fail(shape)
  if (input.v !== 1) return fail('invalid-value', 'v')
  const list = input.rounds
  if (!Array.isArray(list)) return fail('invalid-value', 'rounds')
  if (list.length > MAX_ROUNDS) return fail('too-many-rounds')

  const rounds: Round[] = []
  const ids = new Set<string>()
  for (let index = 0; index < list.length; index++) {
    const result = decodeRound(list[index], index)
    if (!result.ok) return result
    if (ids.has(result.value.id)) return fail('duplicate-id', 'id', index)
    ids.add(result.value.id)
    rounds.push(result.value)
  }
  return { ok: true, value: rounds }
}

function parseJson(text: string): FormatResult<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    // 파서의 오류 문구에는 입력 일부가 들어가므로 버린다.
    return fail('invalid-json')
  }
}

/** DB 칸의 문자열을 읽는다. 길이를 먼저 확인한 뒤 파싱한다. */
export function parseRoundsJson(text: string): FormatResult<Round[]> {
  if (text.length > MAX_ROUNDS_JSON_LENGTH) return fail('too-large')
  const parsed = parseJson(text)
  return parsed.ok ? decodeRounds(parsed.value) : parsed
}

export function toSyncShoe(shoe: Shoe): SyncShoe {
  // 필드를 하나씩 옮긴다. conflictOf나 계산값이 섞여 나가지 않게 펼치지 않는다.
  return {
    id: shoe.id,
    title: shoe.title,
    status: shoe.status,
    rounds: encodeRounds(shoe.rounds),
    startedAt: shoe.startedAt,
    updatedAt: shoe.updatedAt,
    revision: shoe.revision,
    schemaVersion: shoe.schemaVersion,
    ...(shoe.deletedAt !== undefined && { deletedAt: shoe.deletedAt }),
  }
}

function decodeShoe(input: unknown, optional: readonly string[]): FormatResult<Shoe> {
  if (!isObject(input)) return fail('not-object')
  if (isFutureVersion(input.schemaVersion)) {
    return fail('unknown-version', 'schemaVersion')
  }
  const shape = shapeError(input, shoeKeys, optional)
  if (shape) return fail(shape)
  if (input.schemaVersion !== 1) return fail('invalid-value', 'schemaVersion')
  const { id, title, status, startedAt, updatedAt, revision, deletedAt, conflictOf } = input
  if (!isUuid(id)) return fail('invalid-value', 'id')
  if (!isTitle(title)) return fail('invalid-value', 'title')
  if (status !== 'active' && status !== 'closed') return fail('invalid-value', 'status')
  if (!isTime(startedAt)) return fail('invalid-value', 'startedAt')
  if (!isTime(updatedAt)) return fail('invalid-value', 'updatedAt')
  if (!isCount(revision)) return fail('invalid-value', 'revision')
  if (Object.hasOwn(input, 'deletedAt') && !isTime(deletedAt)) return fail('invalid-value', 'deletedAt')
  if (Object.hasOwn(input, 'conflictOf') && !isUuid(conflictOf)) return fail('invalid-value', 'conflictOf')
  const rounds = decodeRounds(input.rounds)
  if (!rounds.ok) return rounds
  return {
    ok: true,
    value: {
      id: id.toLowerCase(),
      title: cleanTitle(title),
      status,
      rounds: rounds.value,
      startedAt,
      updatedAt,
      revision,
      schemaVersion: 1,
      ...(isTime(deletedAt) && { deletedAt }),
      ...(isUuid(conflictOf) && { conflictOf: conflictOf.toLowerCase() }),
    },
  }
}

/** 서버가 받은 슈 본문을 검증한다. conflictOf가 있으면 거절한다. 본문 크기 제한은 호출자가 둔다. */
export function decodeSyncShoe(input: unknown): FormatResult<Shoe> {
  return decodeShoe(input, syncOptionalKeys)
}

/** 한 슈도 여러 슈도 같은 형식이다. 숨긴 슈를 뺄지는 호출자가 정한다. */
export function shoesToJson(shoes: readonly Shoe[]): string {
  const file: ShoeExportFile = {
    format: 'baccarat-scoreboard',
    v: 1,
    shoes: shoes.map((shoe) => ({
      ...toSyncShoe(shoe),
      ...(shoe.conflictOf !== undefined && { conflictOf: shoe.conflictOf }),
    })),
  }
  return JSON.stringify(file)
}

export function decodeShoeExport(input: unknown): FormatResult<Shoe[]> {
  if (!isObject(input)) return fail('not-object')
  if (input.format !== 'baccarat-scoreboard') return fail('invalid-value', 'format')
  if (isFutureVersion(input.v)) return fail('unknown-version', 'v')
  const shape = shapeError(input, ['format', 'v', 'shoes'])
  if (shape) return fail(shape)
  if (input.v !== 1) return fail('invalid-value', 'v')
  if (!Array.isArray(input.shoes)) return fail('invalid-value', 'shoes')
  if (input.shoes.length > MAX_SHOES) return fail('too-many-shoes')

  const shoes: Shoe[] = []
  const ids = new Set<string>()
  for (let index = 0; index < input.shoes.length; index++) {
    const result = decodeShoe(input.shoes[index], [...syncOptionalKeys, 'conflictOf'])
    // index는 판이 아니라 슈의 위치다.
    if (!result.ok) return fail(result.error.code, result.error.field, index)
    if (ids.has(result.value.id)) return fail('duplicate-id', 'id', index)
    ids.add(result.value.id)
    shoes.push(result.value)
  }
  return { ok: true, value: shoes }
}

export function parseShoeExport(text: string): FormatResult<Shoe[]> {
  const parsed = parseJson(text)
  return parsed.ok ? decodeShoeExport(parsed.value) : parsed
}

// 앞의 공백, 제어 문자, 보이지 않는 문자는 스프레드시트나 가져오기 도구가 지울 수 있다.
// 전각 문자와 작은 형태(﹦ 등)는 일부 로캘의 Excel이 수식 기호로 바꾼다.
const FORMULA = /^(?:[\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠﹢﹣﹦﹫])/u

function csvCell(value: string | number | boolean): string {
  const raw = String(value)
  const text = FORMULA.test(raw) ? `'${raw}` : raw
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

const csvHeader = [
  'shoe_id',
  'title',
  'status',
  'started_at',
  'hand_number',
  'round_id',
  'recorded_at',
  'winner',
  'player_pair',
  'banker_pair',
  'source',
]

const isoTime = (ms: number) => new Date(ms).toISOString()

/** 판마다 한 줄. 판이 없는 슈는 줄이 없다. */
export function shoesToCsv(shoes: readonly Shoe[]): string {
  const rows = shoes.flatMap((shoe) =>
    shoe.rounds.map((round, index) => [
      shoe.id,
      shoe.title,
      shoe.status,
      isoTime(shoe.startedAt),
      index + 1,
      round.id,
      isoTime(round.recordedAt),
      round.winner,
      round.playerPair,
      round.bankerPair,
      round.source,
    ]),
  )
  // BOM이 없으면 Excel이 파일을 시스템 코드 페이지로 읽어 한글이 깨진다.
  return '\uFEFF' + [csvHeader, ...rows].map((row) => `${row.map(csvCell).join(',')}\r\n`).join('')
}
