# 02. 기술 요구사항 (TRD)

근거 표기는 `01-prd.md`와 같다.

## 1. 기술 스택

| 영역 | 선택 | 비고 |
|---|---|---|
| 웹 | React 19, TypeScript 6, Vite 8 | 기준 저장소와 동일 |
| 안드로이드 | Capacitor 9 + Kotlin 플러그인 | 웹 화면과 엔진을 재사용하고, 화면 캡처와 떠 있는 창만 Kotlin으로 작성 |
| 서버 | Cloudflare Pages Functions | 기준 저장소와 동일 |
| DB | Cloudflare D1 | 새 데이터베이스 생성 |
| 기기 저장 | IndexedDB | 슈가 늘어나므로 localStorage 대신 사용 |
| 화면 인식 | TypeScript 색상 판별, Web Worker | AI 모델 없이 시작. 부족하면 재검토 |
| 이메일 발송 | Resend HTTP API | 로그인 코드 발송용. 계정과 도메인 인증은 아직 없다 (H-05) |
| 테스트 | Vitest, Playwright, axe | 기준 저장소와 동일 |
| Node.js | 24.2 이상 | 이 PC에는 v24.18.0이 설치돼 있으나 v22.23.1이 먼저 실행됨 **[확인]** |

## 2. 전체 구조

```mermaid
flowchart LR
    subgraph Client[기기 안]
      WebCap[PC 화면 공유] --> Vision
      AndCap[안드로이드 화면 캡처] --> Vision
      File[시험용 영상 파일] --> Vision
      Vision[인식 모듈] --> Rec[대조 모듈]
      Manual[수동 입력] --> Ledger[슈 기록]
      Rec --> Ledger
      Ledger --> Roads[로드와 問路 계산]
      Roads --> UI[기록판과 떠 있는 창]
      Ledger --> IDB[(IndexedDB)]
    end
    IDB <-->|로그인 시| API[Pages Functions]
    API <--> D1[(D1)]
```

**원칙**
- 저장하는 것은 판 결과뿐이다. 로드와 問路는 항상 다시 계산한다.
- 자동과 수동 입력은 같은 명령을 거쳐 기록에 반영한다.
- 영상과 이미지는 기기 밖으로 나가지 않으며 저장하지 않는다. 확률 실험의 영상 분석(`09-prediction-design.md`)만 영상을 서버와 Google로 보내므로 기본 빌드에서 끄고 배포하지 않는다.

### 폴더 구조

```text
apps/web/            React 화면
apps/android/        Capacitor 앱과 Kotlin 플러그인
packages/core/       로드, 問路, 슈 기록 (외부 의존성 없음)
packages/vision/     대로 판독, 검산, 대조 (DOM 의존성 없음)
functions/api/v1/    서버 API
workers/maintenance/ 기한이 지난 서버 데이터를 지우는 예약 Worker
migrations/          D1 스키마
fixtures/            시험용 정답 데이터
```

## 3. 기준 저장소에서 가져올 것

| 가져오기 | 방법 |
|---|---|
| `src/game/roads.ts`, `roads.test.ts` | 4장의 수정을 적용해 `packages/core`로 이동 |
| `src/components/RoadBoard.tsx`의 표시 요소 | 문구를 분리하고 새 스타일로 다시 구성 |
| `src/game/historyExport.ts`의 CSV 처리 | 새 기록 타입에 맞게 축소. 수식 삽입 방지 추가 |
| `functions/api/leaderboard.ts`의 요청 제한 방식 | 구조만 참고 |
| CI, 배포 점검 스크립트, `_headers` | 아래 값을 교체한 뒤 사용 |

카드, 베팅, 딜러, 칩, 관객, 오디오, 확률 실험실, 리더보드, `App.tsx`, `styles.css`는 가져오지 않는다.

**반드시 교체할 값 [확인]:** `wrangler.jsonc`의 D1 ID 2개는 0으로 채운 가짜 값이다. 배포 전에 `wrangler d1 create`로 만든 실제 ID로 바꾸고, 배포할 계정의 ID는 저장소에 적지 않고 `CLOUDFLARE_ACCOUNT_ID` 환경 변수로 준다. 그대로 두면 배포 점검(`npm run release:check`)이 막는다.

MIT 라이선스 원문과 저작권 표시는 저장소와 앱의 오픈소스 고지에 유지한다.

## 4. 로드 엔진

### 4.1 입력 타입 축소

로드 계산에는 네 가지 값만 필요하다. 이 변경으로 기존 `RoundRecord`도 그대로 넣을 수 있다.

```ts
export type RoadInput = Pick<
  RoundRecord,
  'id' | 'winner' | 'playerPair' | 'bankerPair'
>
```

### 4.2 좌표 배치 수정

**증상:** 뱅커 8연속 뒤 플레이어 8연속을 넣으면 마지막 칸이 `(4행, 4열)`이 아니라 `(5행, 3열)`에 찍힌다(0부터 셈). 이미 오른쪽으로 꺾인 꼬리가 빈칸을 만나 다시 내려가기 때문이다.

**기준:** 한 번 꺾인 줄은 끝까지 오른쪽으로 간다. 대로와 세 중국점이 같은 함수를 쓰므로 한 곳만 고치면 된다.

**첫 결과 전의 타이:** 뱅커나 플레이어가 아직 없으면 대로의 첫 칸에 타이 수만 표시한다. 첫 결과가 나오면 그 칸에 합친다. 중국점과 問路에는 영향이 없다.

```ts
function layoutSequence<T extends string>(
  sequence: readonly T[],
): Array<RoadCell<T>> {
  const occupied = new Set<string>()
  const cells: Array<RoadCell<T>> = []
  let startCol = -1
  let row = 0
  let col = 0
  let turned = false
  let previous: T | undefined

  sequence.forEach((value, sourceIndex) => {
    if (value !== previous) {
      startCol += 1
      while (occupied.has(key(0, startCol))) startCol += 1
      row = 0
      col = startCol
      turned = false
    } else if (!turned && row + 1 < 6 && !occupied.has(key(row + 1, col))) {
      row += 1
    } else {
      turned = true
      col += 1
      while (occupied.has(key(row, col))) col += 1
    }

    occupied.add(key(row, col))
    cells.push({ row, col, value, sourceIndex })
    previous = value
  })

  return cells
}
```

일부 카지노 화면은 꺾인 줄의 배치 방식이 다를 수 있다. 자동 인식은 대로를 읽으므로 **이 차이가 판독 결과에 영향을 준다.** 화면별 배치 방식은 화면 프로필의 `tailRule`로 정하고, 확인하지 못한 화면은 정식 지원으로 올리지 않는다 (6.3).

### 4.3 問路

```ts
type Lookback = 1 | 2 | 3
type AskWinner = 'banker' | 'player'

export interface AskRoadOutcome {
  eye: RoadColor | null
  small: RoadColor | null
  cockroach: RoadColor | null
}

export interface AskRoadResult {
  banker: AskRoadOutcome
  player: AskRoadOutcome
}

function askOne(
  records: readonly RoadInput[],
  winner: AskWinner,
  lookback: Lookback,
): RoadColor | null {
  const before = deriveRoadSequence(records, lookback)
  const hypothetical: RoadInput = {
    id: 'ask-road',
    winner,
    playerPair: false,
    bankerPair: false,
  }
  const after = deriveRoadSequence([...records, hypothetical], lookback)
  return after.length > before.length ? after[after.length - 1] : null
}

export function buildAskRoad(records: readonly RoadInput[]): AskRoadResult {
  const outcome = (winner: AskWinner): AskRoadOutcome => ({
    eye: askOne(records, winner, 1),
    small: askOne(records, winner, 2),
    cockroach: askOne(records, winner, 3),
  })
  return { banker: outcome('banker'), player: outcome('player') }
}
```

원안은 배치까지 끝난 `buildDerivedRoad`의 마지막 칸을 쓰지만, 색상만 필요하므로 `deriveRoadSequence`를 쓴다. 점멸 위치는 가상 판을 넣은 `buildDerivedRoad`의 마지막 칸에서 얻는다.

### 4.4 검증 결과와 필수 테스트

위 코드를 기준 저장소 사본에 적용해 확인했다 **[확인]**.

- 기존 테스트 416개 통과, 타입 검사와 `roads.ts` 린트 통과
- 무작위 6,000슈, 90,000개 지점에서 실제 다음 결과의 색과 問路가 모두 일치
- 74판 기준 問路 한 번 계산에 약 0.03ms

P1에서 제품 코드로 다시 확인했다 **[확인]** (2026-12-23).

- 따로 작성한 판정기와 무작위 6,000슈, 441,188개 지점 전부에서 問路 색과 예상 칸이 일치
- 자동 테스트는 실행 시간을 줄이려고 슈마다 5개 지점을 비교하며, 긴 줄이 많은 800슈를 더 본다
- 샘플 영상 12, 22, 34, 43판째 問路가 화면과 일치
- 예상 칸까지 계산하면 74판 기준 問路 약 0.14ms, 로드 5개 약 0.05ms

| 테스트 | 기대 결과 |
|---|---|
| 표시 시작 조건 | 타이를 뺀 대로 줄 수가 대안로 2, 소로 3, 갑충로 4 이상일 때만 색이 있음 |
| 반대색 규칙 | 뱅커와 플레이어의 問路는 항상 반대색이거나 둘 다 `null` |
| 타이 | 타이를 추가해도 問路가 바뀌지 않음 |
| 실제 결과와 비교 | 무작위 6,000슈에서 모두 일치 |
| 독립 구현과 비교 | 규칙 설명만 보고 따로 작성한 판정기와 색상 일치 |
| 긴 꼬리 | `B×8, P×8`의 마지막 칸이 `(4, 4)` |
| 겹침 | 두 판이 같은 칸에 놓이지 않음 |

## 5. 슈 기록

```ts
export type RoundSource = 'manual' | 'auto' | 'confirmed'

export interface Round {
  id: string
  winner: 'banker' | 'player' | 'tie'
  playerPair: boolean
  bankerPair: boolean
  /** 딜 순서의 카드 값 0~9. 확률 실험에서 인식했을 때만 있다 (09-prediction-design.md) */
  cards?: number[]
  source: RoundSource
  recordedAt: number
}

export interface Shoe {
  id: string
  title: string
  status: 'active' | 'closed'
  rounds: Round[]
  startedAt: number
  updatedAt: number
  revision: number
  schemaVersion: 1
}

export type LedgerCommand =
  | { type: 'append'; rounds: Round[] }
  | { type: 'edit'; roundId: string; patch: Partial<Pick<Round, 'winner' | 'playerPair' | 'bankerPair'>> }
  | { type: 'insert'; beforeId: string; round: Round }
  | { type: 'remove'; roundId: string }
  | { type: 'replaceAll'; rounds: Round[] }
  | { type: 'undo' }
```

- 화면에는 바로 반영하고 저장 결과를 상태 줄에 표시한다. 저장에 실패하면 "저장됨"으로 표시하지 않는다.
- 저장하지 못한 판은 메모리에 두고 다음 저장이나 "다시 시도"에서 함께 저장한다. 그 전에는 새 슈를 시작하거나 다른 슈를 열지 않는다. 슈 목록과 상세, 내보내기에도 이 판을 넣는다.
- 저장된 슈를 읽지 못했으면 새로 적은 판을 저장하기 전에 다시 읽는다. 기록하던 슈가 있으면 그 슈를 열고, 그사이 적은 판은 닫힌 슈로 따로 남긴다.
- 저장소를 열 수 없는 브라우저에서는 메모리에만 기록하고 저장 실패로 알린다. 나눠 쓸 기록이 없으므로 이때는 탭마다 따로 기록한다.
- 한 슈는 한 탭만 쓸 수 있다. Web Locks로 보장한다. 저장하지 못한 판이 있는 사이 다른 탭이 슈를 바꿨으면, 기록을 되찾을 때 그 판까지 든 사본을 닫힌 슈로 남긴다.
- 한 슈는 최대 200판으로 제한한다.
- 자동 기록한 판(`auto`)을 사용자가 고치면 `confirmed`로 바꾼다. 수동으로 입력한 판은 고쳐도 `manual`이다.
- 바뀌는 것이 없는 명령은 되돌리기 기록에 남기지 않는다. 되돌리기는 최근 500번까지 할 수 있다. 되돌리기 기록은 저장하지 않으므로 앱을 다시 열거나 닫힌 슈를 이어서 연 뒤에는 마지막 판 하나만 되돌릴 수 있다.

## 6. 화면 자동 인식

### 6.1 대로를 읽는 이유

| 방식 | 장점 | 단점 |
|---|---|---|
| **대로 + 검산 (채택)** | 지난 결과가 남아 놓친 판을 복구하고 중간부터 연결 가능. 샘플 화면에서 항상 최신 상태 | 긴 줄이 꺾이면 그림 하나에 여러 순서가 맞을 수 있어 검산이 필요 |
| 구슬판 | 판 순서가 그대로 보임 | 샘플 화면에서는 첫 6판만 보임 **[확인]** |
| 결과 문구 | 빠름 | 잠깐만 나타나 놓치면 복구 불가. 정답 데이터를 만들 때만 사용 |
| 카드 숫자 | 원본에 가장 가까움 | 가림과 각도 때문에 AI 모델과 학습 데이터 필요 |

대로와 집계(판 수, B/P/T 횟수)가 함께 보이지 않는 화면은 첫 출시에서 지원하지 않는다. 구슬판이 온전히 보이는 화면을 나중에 추가할 수 있도록 읽을 로드는 화면 프로필의 `readTarget`으로 정한다.

### 6.2 처리 순서

1. **가져오기:** 가장 최근 장면 한 장만 들고 있다가 0.5초마다 읽는다 **[가설]**. 그 사이의 장면과, 앞 장면을 읽는 동안 온 장면은 버린다. 화면이 멈춰 새 장면이 없으면 마지막에 읽은 값을 다시 쓴다. 자동 기록 중 30초 넘게 새 장면이 없거나 브라우저가 전달을 멈추면 읽지 못한 것으로 본다. 화면이 멈춰도 같은 장면을 계속 보내는 브라우저에서는 앞 장면과 화소가 모두 같으면 새 장면으로 치지 않는다.
2. **위치 찾기:** 저장된 위치가 있으면 먼저 써 보고, 거기서 읽히지 않으면 찾는다. 집계 앞의 P·B·T 동그라미(`anchors`)로 로드 판의 위치를 정하고, 로드 판이 여럿 보이면 집계가 읽히는 것을 고른다. 찾지 못하면 사용자가 네 모서리를 맞춘다. 로드 판의 폭이 기준 크기의 0.6배보다 작은데 읽지 못하면, 다시 맞춰도 풀리지 않으므로 작다고 알린다. 위치는 화면 종류와 가로세로 비율별로 저장한다.
3. **자르기:** 로드 판만 남겨 프로필의 기준 크기(`panelSize`)로 맞춘다. 그 안에서 대로, 집계, 중국점, 問路의 위치는 화면 프로필이 정한다.
4. **칸 판독:** 대로를 6행과 프로필의 열 수로 나눈다. 칸마다 빈칸, 뱅커, 플레이어와 타이 표시, 페어 점, 신뢰도를 구한다. 타이 표시로 읽히지 않지만 초록 기운이 있는 칸은 신뢰도를 낮추지 않고 `faintTie`로 표시하며, 타이인지는 후보를 비교할 때 정한다.
5. **검산값 판독:** 집계 숫자와 중국점 3개의 색을 읽는다. 問路가 보이면 함께 읽는다.
6. **안정화:** 같은 결과가 연속 3장 나와야 확정한다 **[가설]**. 대로와 집계만 비교한다. 페어, 중국점, 問路는 한 장씩 다르게 읽혀도 다시 세지 않는다.
7. **대조:** 6.3의 규칙으로 추가, 유지, 대기, 확인 요청 중 하나를 고른다.

```ts
/** 브라우저의 ImageData와 모양이 같다. vision은 DOM 타입을 쓸 수 없어 따로 정의한다 */
export interface FrameImage { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }

/** 화면이나 로드 판에 대한 비율. 0~1 */
export interface Region { x: number; y: number; width: number; height: number }

export type PanelPart = 'main' | 'counts' | 'eye' | 'small' | 'cockroach' | 'askRoad'

export interface ScreenProfile {
  id: string
  name: string
  version: number
  readTarget: 'big_road' | 'bead_plate'
  /** 읽기 전에 로드 판을 이 크기로 맞춘다 */
  panelSize: { width: number; height: number }
  /** 한 번에 보이는 대로와 중국점의 열 수 */
  columns: number
  derivedColumns: number
  scrollUnit: 'column'
  tailRule: 'straight' | 'unverified'
  parts: Partial<Record<PanelPart, Region>>
  /** 로드 판을 찾는 기준. 항상 보이는 색 동그라미의 위치와 지름 */
  anchors: ReadonlyArray<{ color: 'banker' | 'player' | 'tie'; x: number; y: number; diameter: number }>
  /** empty는 바탕의 밝기. 더 다르면 무언가에 가려진 것으로 본다 */
  palette: Record<'banker' | 'player' | 'tie', { h: number; s: number; v: number; tolerance: number }> & { empty: { v: number; tolerance: number } }
  /** 집계 숫자가 놓이는 가로 범위와 숫자 견본 */
  countAreas: Record<'total' | 'banker' | 'player' | 'tie', readonly [from: number, to: number]>
  digits: ReadonlyArray<{ digit: number; glyph: string }>
  askMarks: Record<'banker' | 'player', Record<'eye' | 'small' | 'cockroach', number>> | null
  pairMarks: { banker: 'top-left' | 'bottom-right'; player: 'top-left' | 'bottom-right' } | null
  status: 'supported' | 'experimental'
  enabled: boolean
}

export interface BoardCell {
  col: number
  row: number
  winner: 'banker' | 'player' | 'tie'
  tieMark: boolean
  /** 타이 표시로 읽히지 않지만 초록 기운이 있는 칸 */
  faintTie?: boolean
  playerPair: boolean
  bankerPair: boolean
  confidence: number
}

export interface BoardSnapshot {
  cells: BoardCell[]
  /** 빈칸으로 보았지만 바탕이 다 보이지 않는 칸 */
  covered: Array<{ col: number; row: number; confidence: number }>
  counts: { total: number; banker: number; player: number; tie: number } | null
  derived: Record<'eye' | 'small' | 'cockroach', Array<{ col: number; row: number; color: RoadColor }>> | null
  askRoad: AskRoadResult | null
  /** cells와 covered에서 가장 낮은 신뢰도 */
  minConfidence: number
}
```

대로에서는 타이가 별도 칸이 아니라 앞 판의 `tieMark`로 나온다. `winner: 'tie'`는 구슬판을 읽을 때만 쓴다. 정식 지원 프로필은 `main`, `counts`, 중국점 3개가 모두 있어야 하고 `tailRule`이 `unverified`이면 안 된다.

화면을 여는 방법(`OpenScreen`, `apps/web/src/capture/screenReader.ts`)만 PC와 안드로이드가 다르다. 둘 다 Worker 하나를 만들어 화면을 넘기고, 앱은 Worker가 읽은 값만 받는다. 녹화 영상은 앱을 거치지 않고 같은 인식 함수로 반복 시험한다(`npm run vision:report`).

### 6.3 대조 규칙

**그림에서 순서를 거꾸로 풀지 않는다.** 내 기록 뒤에 0~3판을 붙인 후보 40개(1+3+9+27)를 만들고, 후보마다 대로·집계·중국점을 계산해 화면과 비교한다.

| 상황 | 처리 |
|---|---|
| 0판을 붙인 후보만 일치 | 아무것도 하지 않음 |
| 1~3판을 붙인 후보 하나만 일치 | 자동 추가 |
| 둘 이상 일치 | 확인 요청. 후보를 보여 주고 고르게 함 |
| 화면의 판 수가 기록보다 1~2판 적고 기록의 앞부분과 일치 | 대기. 단, 모자란 판을 직접 입력했고 그 판이 화면에 나온 적이 없을 때만. 화면에 있던 판이 사라졌으면 잘못 읽은 것이므로 아래의 "일치하는 후보가 없음"으로 본다 |
| 집계를 읽지 못함 | 다시 읽음. 메뉴나 결과 창에 가려진 경우가 많음 **[확인]**. 가려진 시간은 문제가 이어진 시간에 넣지 않는다. 30초 넘게 읽지 못하면 확인 요청 |
| 신뢰도가 0.6보다 낮은 칸이 있음 | 화면의 판 수가 기록보다 많고 5초 이상 이어지면 확인 요청. 판 수가 같으면 30초 넘게 이어질 때 확인 요청 |
| 화면의 판 수가 더 많은데 같은 결과가 세 장 이어지지 않음 | 10초 이상 이어지면 확인 요청. 가려진 시간은 빼고 센다. 샘플 영상에서 값이 흔들린 구간은 길어도 4초였다 **[확인]** |
| 띄엄띄엄 한두 장씩만 읽힘 | 세 장이 이어지거나 판 수가 기록과 같은 장면이 30초 동안 없으면 읽지 못한 것으로 보고 확인 요청 |
| 일치하는 후보가 없음 (판 수가 더 적은 화면 포함) | 다시 읽음. 5초 이상 이어지면 확인 요청 **[가설]** |
| 4판 이상 많음 | 바로 확인 요청 |
| 되돌린 판이 화면에 그대로 있음 | 다시 추가하지 않고 바로 확인 요청. 다음 판이 나오거나 내 기록을 유지해도 다시 넣지 않는다 |
| 집계가 0이고 대로가 빈 상태가 5초 이상 이어짐 | 새 슈 시작 (`03-user-flow.md` 7장). 단, 되돌리거나 다시 연 슈는 화면에 새 판이 나올 때까지, 직접 입력한 1~2판만 있는 슈는 그 판이 화면에 나올 때까지 닫지 않는다. 마지막 판이 화면에 나온 적 없는 직접 입력이면 어느 슈의 판인지 알 수 없으므로 닫지 않고 확인 요청. 이때는 새 슈의 판이면 되돌리기부터 누르라고 알림. 화면이 비기 전에 5초 넘게 기록과 같은 화면을 보지 못했으면 앞 슈에 빠진 판이 있을 수 있다고 알림 |
| 사용자가 새 슈를 시작했는데 앞 슈가 화면에 그대로 있음 | 화면이 바뀔 때까지 대기. 확인 요청에서 고른 순서가 내 기록이나, 화면과 마지막으로 같았던 기록을 그대로 이으면 앞 슈이므로 새 슈로 옮기지 않음. 순서를 고르지 않았고 화면의 판이 앞 슈와 다르면 새 슈에서 바로 다시 물음 |
| 처음 연결 | 아래 규칙으로 순서를 정하고 사용자 확인 후 가져오기 |

- 자동으로 추가한 뒤에는 새로 세 장을 읽어 다시 확인한다. 이때 승패가 다르면 기다리지 않고 확인을 요청한다.
- 2~3판을 한꺼번에 추가할 때는 그사이 화면에 나온 집계와도 순서가 맞는 후보만 남긴다. 내 기록에서 이어질 수 없거나 앞뒤가 맞지 않는 집계는 다른 테이블이거나 잘못 읽은 것이므로 견주지 않는다.
- 확인을 요청한 뒤에도 계속 읽는다. 화면과 기록이 다시 같아지거나 1~3판만 이어지면 요청을 스스로 거둔다. 되돌린 판이 화면에 남아 있거나, 판이 적을 때 화면을 돌려 같은 테이블인지 확실하지 않으면 거두지 않는다.
- "내 기록 유지"를 고르면 5초 동안 다시 묻지 않는다.
- 중국점은 칸이 대로의 절반이라 한두 칸을 자주 잘못 읽는다. 다르게 읽힌 칸이 15%를 넘을 때만 틀린 후보로 본다. 후보가 둘 이상이면 중국점과 問路가 완전히 같은 후보로 좁히고, 그런 후보가 없으면 좁히지 않고 묻는다.

**창이 움직였을 때:** 화면과 기록이 3초 넘게 어긋나면 5초마다 로드 판을 다시 찾는다. 마지막으로 맞았던 자리에서 가까운 것부터 본다.

- 공유한 화면의 크기가 그대로이고 그 자리와 95% 넘게 겹치면 같은 자리를 다시 잰 것으로 보고 옮긴다.
- 그 밖에는 다른 테이블일 수 있다. 테이블 목록을 내리면 옆 테이블도 내 자리와 절반 넘게 겹쳐 온다. 일곱 장까지 읽어 보고 내 기록과 이어질 때만 옮긴다.
- 기록이 5판보다 적으면 옆 테이블과 우연히 맞을 수 있다. 절반 넘게 겹치거나 화면의 크기가 바뀐 때만 읽어 본다. 내 기록보다 판이 많으면(화면의 크기가 바뀐 때는 두 판 이상) 스스로 넣지 않고 화면의 판을 보여 주며 확인을 요청한다.
- 읽어 보았지만 내 기록과 이어지지 않아 돌아온 자리는 기억한다. 그 테이블의 판이 늘다가 5판보다 적은 내 기록과 잠시 같아져도 내 테이블로 믿지 않고, 판을 넣거나 슈를 닫기 전에 묻는다. 목록을 내린 순간에 이미 같으면 가려낼 수 없다.
- 옆 테이블이 정확히 내 자리로 와서 자리를 옮기지 않은 때도 같다. 5판보다 적은 기록이 화면과 달라 확인을 요청했으면, 그 뒤에 저절로 같아져도 한 번 더 묻는다. 내 테이블이 돌아온 때에도 물을 수 있지만, 옆 테이블의 판이 말없이 적히지는 않는다.
- 사용자가 기록을 화면과 같게 고쳤거나, 기록이 5판 이상이면서 화면과 같으면 내 테이블로 보고 더 묻지 않는다.
- 기록이 비어 있으면 옮긴 자리의 첫 판부터 확인을 요청한다. 비어 있는 것만으로는 어느 테이블인지 알 수 없다.
- 기록이 5판 이상이면 네 판 이상 밀렸어도 옮긴 뒤 확인을 요청한다. 앱을 오래 보는 사이에 화면을 돌린 경우다.

**처음 연결:** 현재 슈의 기록에 0~3판을 붙인 것이 화면과 맞으면 그대로 이어 간다. 맞지 않거나 기록이 없으면 이때만 그림에서 순서를 복원한다. 가능한 순서를 모두 구한 뒤 집계와 중국점 3개로 걸러 낸다. 하나로 정해지지 않으면 추측하지 않고 후보를 보여 준다. 후보가 6개를 넘으면 눈으로 비교하기 어렵다. 이때 타이를 뺀 순서가 하나로 정해졌으면 타이 표시가 있는 칸마다 몇 번 나왔는지 묻고, 정한 수의 합이 집계의 타이와 같아야 시작할 수 있다. 미리 골라 두지 않으며, 기억나지 않으면 다음 슈부터 연결하도록 안내한다. 타이를 뺀 순서도 정해지지 않으면 다음 슈부터 연결하도록 안내한다.

**타이:** 타이 표시가 있는 칸 수와 타이 횟수가 같으면 표시된 칸마다 1판으로 본다. 다르면 같은 칸에 여러 번 나온 것이므로 위치를 묻는다. 첫 칸의 타이는 첫 결과의 앞인지 뒤인지 그림으로 알 수 없어 항상 묻는다. 첫 결과가 나오기 전에는 고리 없이 타이 표시만 보이므로 칸으로 읽지 않고 집계로만 비교한다. 이때 바로 기록해 두면 다음 판에서 묻지 않아도 된다. 타이 위치는 구슬판에만 영향을 주고 대로와 중국점은 바뀌지 않는다.

**페어:** 페어 점은 순서 복원과 대조에 쓰지 않는다. 세 장 가운데 절반 넘게 보인 것만 기록한다. 타이 판의 페어는 대로에 표시되지 않을 수 있어 비워 둔다 **[가설]**. 표시되더라도 앞 판의 칸에 함께 그려져 어느 판의 것인지 알 수 없으므로, 타이와 칸을 함께 쓰는 판을 타이와 한꺼번에 넣을 때는 그 판의 페어도 비워 둔다. 로드 판이 기준 크기의 0.8배보다 작으면 페어 점을 믿기 어렵다 **[확인]**. 서서히 나타나거나 반투명한 것에 덮여 흐린 고리는 그 칸에서 점이 놓이지 않는 모서리에 밝기를 맞춰 읽는다. 바탕을 밝게 강조한 칸처럼 점을 가려낼 수 없으면 비워 둔다.

**고친 칸:** 결과 확인에서 사용자가 고친 칸은 같은 자리가 다시 읽혀도 고친 값을 쓴다. 다른 칸이 1/3 넘게 바뀌면 열이 밀렸거나 새 슈이므로 모두 잊는다. 견줄 칸이 없으면 판 수가 줄었을 때 잊는다.

**밀린 대로:** 열이 가득 차면 왼쪽 열이 사라진다고 본다 **[가설]**. 기록이 있으면 후보의 마지막 열들만 비교하므로 그대로 이어진다. 이미 밀린 화면에 처음 연결하면 전체 순서를 복원할 수 없으므로 자동 기록을 시작하지 않고 다음 슈부터 연결하도록 안내한다.

**모의시험 결과 [확인]** (`node scripts/p0/simulate-matching.ts 500 <시드>`를 시드 1~4로 실행. 설정마다 2,000슈, 약 14.5만 판, 한 번에 1~3판 진행)

| 칸 오류율 | 검산 | 잘못 기록한 횟수 | 한 번 읽어 정해지지 않은 비율 |
|---|---|---|---|
| 0% | 대로만 | 0 | 약 17% |
| 0% | 대로 + 집계 | 0 | 약 0.05% |
| 0.2% | 대로만 | 153 | 약 49% |
| 0.2% | 대로 + 집계 | 1 | 약 39% |

| 처음 연결 (5만 슈, 60~85판, 타이 제외, 오류 없음) | 결과 |
|---|---|
| 7판 이상 이어진 줄이 있는 슈 | 약 43% |
| 대로 그림에 맞는 순서가 둘 이상 | 약 1.9% |
| 問路를 더해도 정해지지 않음 | 약 1.9% |
| 중국점 3개를 더해도 정해지지 않음 | 0건 |

- **집계는 필수다.** 없으면 다음 결과를 정할 수 없는 경우가 많다.
- **중국점은 처음 연결할 때 필요하다.** 問路는 순서를 가리는 데 거의 도움이 되지 않으므로 마지막 확인에만 쓴다.
- 칸 오류 0.2%는 빈칸까지 무작위로 틀린다고 본 값이고, 집계 숫자는 틀리지 않는다고 봤다. 집계도 틀리면 잘못 기록하는 판이 늘어난다. 표의 비율은 한 번만 읽은 결과이며, 다시 읽는 규칙의 효과는 아직 시험하지 않았다.
- 이 시험은 대조 규칙만 확인한 것이며 실제 화면의 색 판별 정확도는 포함하지 않는다.

오류가 있으면 집계로 검산해도 틀린 판이 남는다. 새 칸에는 더 높은 신뢰도와 연속 확인을 요구하고, 자동 기록한 칸을 다음 화면에서 다시 읽어 다르면 바로 확인을 요청한다.

**샘플 영상 결과 [확인]:** P0의 시험 구현과 P3의 제품 코드가 모두 배너로 확인된 34판을 맞게 기록했다. 화질을 낮추고 크기와 밝기를 바꾼 조건에서도 같았다. 자세한 수치와 한계는 `docs/validation/p0-result.md`와 `docs/validation/p3-recognition.md`에 있다.

**아직 실제 화면으로 확인하지 못한 것:** 샘플 영상은 최장 5연속이고 화면이 밀린 적이 없다. 그래서 꺾인 줄의 배치(`tailRule`), 밀림 단위(`scrollUnit`), 연속 타이와 첫 결과 전 타이의 표시 방식은 새 녹화에서 확인해야 한다.

### 6.4 PC 웹

| 항목 | 내용 |
|---|---|
| 화면 공유 | `getDisplayMedia`. Chrome 72 이상, HTTPS와 사용자 클릭 필요, 허용은 저장되지 않아 매번 요청 **[확인]** |
| 모바일 Chrome | 화면 공유 미지원 **[확인]** |
| 떠 있는 창 | Document Picture-in-Picture. Chrome 116 이상, Firefox 151 이상, Safari 미지원 **[확인]** |
| 정식 지원 | Chrome과 Edge 최신 2개 버전. 다른 브라우저도 화면 공유가 있으면 시도할 수 있고, 확인하지 못했다고 먼저 알린다. 화면 공유가 없으면 수동 입력 |
| 뒤로 가려진 탭 | 브라우저가 화면 갱신을 늦출 수 있어 영상 처리는 Worker에서 수행. 실제 라이브 화면으로 30분 이상 시험해야 한다 **[가설]** |
| 장면 받기 | `MediaStreamTrackProcessor`. 없는 브라우저는 `<video>`에서 한 장씩 가져온다 |
| 프로필 끄기 | 정적 파일 `/config/profiles.json`의 `{ "disabled": ["프로필 id"] }`. 연결할 때와 자동 기록 중 5분마다 확인한다. 끄기만 할 수 있고, 읽지 못하면 지금 상태를 유지한다 |

- 사용자가 고른 화면 전체가 전달되므로 창이나 탭 공유를 권장한다.
- 화면 이미지는 Worker 안에서만 다루고 읽은 값만 화면으로 보낸다. 자동 기록을 시작하면 미리보기와 들고 있던 장면을 버린다. 파일, 로그, 오류 보고에 남기지 않는다.
- 떠 있는 창은 서비스 워커가 맡지 않아 인터넷이 끊기면 스타일 파일을 받지 못한다. 그래서 본 문서가 받아 둔 스타일을 글로 넣는다.
- 컴퓨터가 브라우저의 화면 기록을 막아 두면 허용 방법을 안내한다. 캡처를 막은 화면은 우회하지 않는다.
- 기존 `_headers`의 보안 정책은 유지한다. WebAssembly를 도입할 때만 CSP 변경을 검토한다.

출처: [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia), [Chrome Document PiP](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)

### 6.5 안드로이드

| 항목 | 내용 |
|---|---|
| 캡처 | `MediaProjection` + `ImageReader`. 가장 최근 장면 한 장만 메모리에 두고, 인식 Worker가 `/_screen/frame`을 부르면 건넨다. 파일과 로그에 남기지 않는다 |
| 서비스 | `mediaProjection` 유형의 포그라운드 서비스와 전용 권한 선언 필요 **[확인]** |
| 동의 | 세션마다 필요. 한 번 받은 동의는 재사용 불가 **[확인]** |
| 한 앱만 공유 | 안드로이드 14 이상 지원. 선택한 앱의 내용만 전달됨 **[확인]**. 떠 있는 창이 찍히지 않아 로드를 가려도 읽을 수 있으므로 이 방식을 권한다 |
| 자동 종료 | 상태 표시줄 버튼, 다른 캡처 시작 시 종료. `onStop()` 처리 필수 **[확인]**. 잠글 때 시스템이 끝내 주는지는 버전마다 달라, 앱이 화면 꺼짐을 받아 직접 끝낸다. 다른 앱 위에 표시하는 권한이 꺼지면 떠 있는 창을 볼 수 없으므로 이때도 끝낸다. 시스템이 앱이나 웹 화면을 껐으면 다시 열 때 화면 연결이 끊겼다고 알린다 |
| 크기 변경 | 14 이상은 `onCapturedContentResize()` **[확인]**, 그 아래는 화면 회전 알림을 받아 캡처 크기를 바꾼다. 돌리기 전의 자리는 뜻이 없으므로 찾을 때까지 로드 판을 다시 찾고, 30초 안에 찾지 못하면 확인을 요청한다 |
| 떠 있는 창 | `SYSTEM_ALERT_WINDOW` 권한. 앱이 뒤로 가면 같은 WebView를 이 창으로 옮긴다. 상태를 따로 만들지 않는다. 창을 놓은 자리는 화면 크기마다 기억해, 휴대폰을 돌렸다가 되돌리면 그 자리로 돌아간다 |
| 가린 자리 | 장면마다 우리 앱이나 창이 가린 자리를 함께 건넨다. 읽을 로드 판과 겹치면 기록하지 않고 창을 옮겨 달라고 안내한다. 블루라이트 차단처럼 색을 덮는 기능을 켜도 창을 알아보도록, 정해진 색이 아니면 테두리와 안쪽의 색 차이로 본다 |
| 최소 버전 | 안드로이드 10, WebView 111. WebView가 낮으면 업데이트 안내만 보여 준다 |

- 접근성 서비스로 다른 앱을 읽는 방식은 쓰지 않는다.
- 화면 캡처를 막은 앱은 검게 나온다. 우회하지 않고 수동 입력을 안내한다.
- 앱이 뒤로 가도 WebView가 떠 있는 창에 보이므로 인식 코드가 계속 돈다. 에뮬레이터에서 10분 확인했고(`docs/validation/android-background.md`) 실제 휴대폰은 아직이다. 그래서 `packages/vision`을 Kotlin으로 옮기지 않는다. 실제 휴대폰에서 멈추면 그때 옮기고, 같은 `fixtures/`로 두 구현의 결과를 비교한다.
- Capacitor 명령 도구(`@capacitor/cli`)는 사용 정보를 밖으로 보내므로 쓰지 않는다. `npm run android:assets`가 웹 빌드 결과와 설정 파일을 앱에 넣는다.
- 로그인, 동기화, 화면 프로필 원격 끄기(`/config/profiles.json`)는 앱에도 구현돼 있지만, 만들 때 서버 주소(`ANDROID_SERVER_ORIGIN`)를 넣은 앱에서만 켜진다. 주소를 넣지 않으면 로그인 화면을 숨기고 앱에 든 프로필 파일을 읽는다. 도메인(H-07)이 정해지지 않아 실제 서버로는 확인하지 못했다.

출처: [Android Media projection](https://developer.android.com/media/grow/media-projection)

### 6.6 P0 기술 검증

보유한 샘플 영상 1~2개로 아래를 순서대로 확인한다.

1. 영상에 어떤 로드가 보이는지, 몇 열인지, 어떻게 밀리는지 기록한다.
2. 결과 배너를 보고 판마다 정답 파일을 만든다 (`fixtures/<화면>/<슈>.json`). 대로를 보고 만들면 판독기를 검증할 수 없다.
3. 색 판별기를 만들어 정답과 비교한다.
4. 실제 라이브 화면이 PC와 안드로이드 캡처에서 보이는지 확인한다.
5. 7판 이상 이어진 줄, 화면 밀림, 연속 타이가 나오는 녹화로 6.3의 미확인 항목을 확인한다.
6. 화질 저하, 창 크기 변경, 알림 겹침을 넣어 다시 시험한다.

**중단 조건:** 라이브 화면이 두 기기 모두에서 검게 나오거나, 대로나 집계가 보이지 않거나, 원본 화질에서도 오류가 반복되면 방식을 다시 정한다.

판별 기준을 맞추는 영상과 최종 확인용 영상은 나눈다. 같은 영상으로 둘 다 하면 정확도가 실제보다 높게 나온다.

## 7. 서버 API

| 메서드 | 경로 | 용도 | 로그인 |
|---|---|---|---|
| POST | `/api/v1/auth/code` | 로그인 코드 발송 | 불필요 |
| POST | `/api/v1/auth/verify` | 코드 확인, 세션 생성 | 불필요 |
| POST | `/api/v1/auth/logout` | 현재 또는 모든 기기 로그아웃 | 필요 |
| GET | `/api/v1/me` | 계정과 이용 권한 | 필요 |
| DELETE | `/api/v1/me` | 계정과 서버 기록 삭제 | 필요 |
| GET | `/api/v1/shoes?cursor=` | 바뀐 슈 목록 | 필요 |
| PUT | `/api/v1/shoes/:id` | 슈 저장. 이전 `revision` 필수 | 필요 |
| DELETE | `/api/v1/shoes/:id?revision=` | 슈 삭제 표시. 이전 `revision` 필수 | 필요 |
| GET | `/api/v1/health` | 서버가 살아 있는지 확인 | 불필요 |
| POST | `/api/v1/decision` | 확률 실험의 영상 분석 (`09-prediction-design.md`). `GCP_*` 값이 없으면 503 | 필요 |

오류는 `{ "error": { "code": "REVISION_CONFLICT", "message": "..." } }` 형식이다. 화면은 `code`로 번역 문구를 고른다. 슈의 저장과 삭제가 409로 거절되면 서버에 있는 지금 슈를 `error.shoe`에 함께 담는다. 서버에 내 슈가 없으면 `shoe`가 없다.

**계정:** 코드 확인과 `/me`의 응답에는 계정의 `id`가 있다. 앱은 이메일이 아니라 이 `id`로 지난번과 같은 계정인지 본다. 다른 계정이면 기기의 슈를 모두 처음부터 올린다 (`04-database-design.md` 6장).

**충돌:** `revision`이 다르면 409를 반환한다. 판을 서로 다르게 바꿨거나, 응답을 받지 못해 어느 쪽이 바꿨는지 알 수 없을 때만 서버 슈를 원래 ID로 두고, 기기 슈를 새 ID의 사본으로 저장한다. 판을 자동으로 합치지 않는다. 사본 표시는 충돌을 처리한 기기에만 남는다. 그 밖의 경우에 어느 쪽을 따르는지는 `04-database-design.md` 5장에 있다. 이름을 양쪽이 바꿨으면 이 기기의 이름을 쓴다.

**미루기와 건너뛰기:** 슈 하나의 문제가 나머지를 막지 않게 한다. 지우고 되돌리기를 기다리는 슈에 서버의 삭제나 서로 다르게 바꾼 판이 오면, 그 슈만 미루고 커서를 옮기지 않아 다음에 다시 받는다. 서버가 거절한 슈(400, 413, `SHOE_LIMIT`)는 건너뛰어 나머지를 모두 올리고, 끝난 뒤 실패로 알린다.

**한도:** 계정마다 슈를 1만 개까지 받는다. 넘으면 새 슈만 403 `SHOE_LIMIT`으로 거절하고, 이미 있는 슈는 계속 저장한다. 저장과 삭제의 횟수 제한에 닿으면 429와 `Retry-After`를 준다. 앱은 그 시간이 60초 이하면 실패로 알리지 않고 "동기화하는 중"으로 기다렸다가 이어서 올린다.

**커서:** `<updatedAt>` 또는 `<updatedAt>_<슈 ID>` 형식이다. 응답은 `{ shoes, nextCursor, hasMore }`이고 한 번에 50개까지 준다. 시각이 같은 슈가 빠지지 않게 앱은 커서보다 5초 앞에서 다시 받고, 이미 받은 `revision`은 건너뛴다.

**보내는 때:** 바뀐 뒤 잠시 기다렸다 보내고, 앱을 다시 열거나 인터넷이 연결될 때, "지금 동기화"를 누를 때도 보낸다. 로그인하지 않았거나 기기의 로그인 기록이 없어졌으면, 쿠키가 남아 있어도 요청하지 않는다.

## 8. 보안과 개인정보

- 로그인 코드: 6자리, 10분 유효, 5회 실패 시 폐기. 해시만 저장한다.
- 코드 요청 응답은 가입 여부와 관계없이 같게 한다.
- 웹 세션은 `HttpOnly`, `Secure`, `SameSite=Lax` 쿠키를 쓰고, 변경 요청은 `Origin`을 확인한다. 안드로이드 앱은 Android Keystore의 키로 암호화한 저장소에 토큰을 둔다(`TokenVault.kt`).
- 이메일과 IP별로 요청을 제한한다. IP는 원문 대신 HMAC 값으로 저장한다.
- 모든 슈 조회와 변경은 세션의 `user_id`로 제한한다.
- CSV 값이 `=`, `+`, `-`, `@`로 시작하면 앞에 작은따옴표를 붙인다. 앞에 공백이나 보이지 않는 문자가 있거나 전각 기호(`＝` 등)로 시작해도 같다. 한글이 Excel에서 깨지지 않게 CSV에는 BOM을 붙인다.
- 오류 수집에 화면 이미지, 이메일, 슈 내용을 보내지 않는다.

## 9. 성능 목표

| 항목 | 목표 |
|---|---|
| 입력 후 화면 갱신 | 100ms 이하 |
| 프레임 한 장 처리 | 중급 노트북 50ms, 중급 안드로이드 100ms 이하 **[가설]** |
| 첫 화면 표시 (LCP) | 4G 휴대폰 2.5초 이하 |
| 30분 자동 인식 | 메모리가 계속 늘지 않음 |

## 10. 다국어

- 문구는 TypeScript 사전 객체로 관리하고, 빠진 번역은 타입 오류로 잡는다.
- 언어 코드는 `ko`, `en`, `zh-Hans`다.
- 중국어 용어: 珠盘路, 大路, 大眼仔, 小路, 曱甴路, 问路
- 영어 용어: Bead Plate, Big Road, Big Eye Boy, Small Road, Cockroach Pig, Ask Road
- 법적 고지는 언어별로 전문가가 검토한다.

## 11. 테스트와 배포

| 종류 | 범위 |
|---|---|
| 단위 | 로드, 問路, 기록 명령, 대조 규칙 |
| 인식 회귀 | `fixtures/` 전체. 화면 프로필이나 판별기를 바꾸면 필수 |
| API | 권한, 충돌, 요청 제한 |
| E2E | 수동 기록, 그린 로드 판을 공유한 자동 기록, 확인 요청, 오프라인, 3개 언어 |
| 접근성 | axe 자동 검사와 키보드 점검 |
| 실제 기기 | 안드로이드 10, 14, 최신 버전에서 잠금·회전·앱 전환 |

- `packages/core`와 `packages/vision`의 커버리지는 줄 90%, 분기 85% 이상으로 한다.
- 샘플 영상은 저작권과 개인정보 문제가 있을 수 있어 Git에 올리지 않는다. 정답 JSON만 저장한다.
- 배포는 기존 순서를 따른다: 비밀값 확인 → 사전 점검 → DB 변경 → 배포 → 실제 동작 확인.
- 웹과 안드로이드는 따로 출시할 수 있게 한다.
- 자동 인식은 화면 프로필별로 정적 파일 `/config/profiles.json`에서 끌 수 있게 한다 (6.4).
