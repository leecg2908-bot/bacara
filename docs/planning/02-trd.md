# 02. 기술 요구사항 (TRD)

근거 표기는 `01-prd.md`와 같다.

## 1. 기술 스택

| 영역 | 선택 | 비고 |
|---|---|---|
| 웹 | React 19, TypeScript 6, Vite 8 | 기준 저장소와 동일 |
| 안드로이드 | Capacitor + Kotlin 플러그인 **[기본안]** | 웹 화면과 엔진을 재사용하고, 화면 캡처와 떠 있는 창만 Kotlin으로 작성 |
| 서버 | Cloudflare Pages Functions | 기준 저장소와 동일 |
| DB | Cloudflare D1 | 새 데이터베이스 생성 |
| 기기 저장 | IndexedDB | 슈가 늘어나므로 localStorage 대신 사용 |
| 화면 인식 | TypeScript 색상 판별, Web Worker | AI 모델 없이 시작. 부족하면 재검토 |
| 이메일 발송 | 미정 | 로그인 코드 발송용. P5 전에 선택 |
| 테스트 | Vitest, Playwright, axe | 기준 저장소와 동일 |
| Node.js | 24 이상 | 현재 이 PC는 v22.23.1이므로 업그레이드 필요 **[확인]** |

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
- 영상과 이미지는 기기 밖으로 나가지 않으며 저장하지 않는다.

### 폴더 구조

```text
apps/web/            React 화면
apps/android/        Capacitor 앱과 Kotlin 플러그인
packages/core/       로드, 問路, 슈 기록 (외부 의존성 없음)
packages/vision/     구슬판 판독, 대조 (DOM 의존성 없음)
functions/api/v1/    서버 API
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

**반드시 교체할 값 [확인]:** `wrangler.jsonc`의 D1 ID 2개와 `scripts/release-config.mjs`의 Cloudflare 계정 ID, 프로젝트명, D1 ID는 원저작자의 것이다. 그대로 두면 배포가 실패하거나 잘못된 대상을 가리킨다.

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

일부 카지노 화면은 배치 방식이 다를 수 있다. 자동 인식은 대로가 아닌 구슬판을 읽으므로 이 차이의 영향을 받지 않는다.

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
- 한 슈는 한 탭만 쓸 수 있다. Web Locks로 보장한다.
- 한 슈는 최대 200판으로 제한한다.

## 6. 화면 자동 인식

### 6.1 구슬판을 읽는 이유

| 방식 | 장점 | 단점 |
|---|---|---|
| **구슬판 (채택)** | 지난 결과가 남아 놓친 판을 복구하고 중간부터 연결 가능 | 구슬판이 보이는 화면이어야 함 |
| 결과 문구 | 빠름 | 잠깐만 나타나 놓치면 복구 불가 |
| 카드 숫자 | 원본에 가장 가까움 | 가림과 각도 때문에 AI 모델과 학습 데이터 필요 |

구슬판이 없는 화면은 첫 출시에서 지원하지 않는다.

### 6.2 처리 순서

1. **가져오기:** 초당 2장만 읽는다 **[가설]**.
2. **자르기:** 사용자가 맞춘 구슬판 영역만 남긴다.
3. **칸 나누기:** 6행과 화면 프로필의 열 수로 나눈다.
4. **색 판별:** 칸마다 빈칸, 뱅커, 플레이어, 타이와 페어 점을 구분하고 신뢰도를 매긴다.
5. **안정화:** 같은 결과가 연속 3장 나와야 확정한다 **[가설]**.
6. **대조:** 내 기록과 비교해 추가, 유지, 확인 요청 중 하나를 고른다.

```ts
export interface FrameSource {
  start(): Promise<void>
  stop(): void
  onFrame(cb: (frame: ImageData, at: number) => void): void
  onEnd(cb: (reason: 'user' | 'system' | 'error') => void): void
}

export interface ScreenProfile {
  id: string
  version: number
  columns: number
  scrollUnit: 'column'
  palette: Record<'banker' | 'player' | 'tie' | 'empty', { h: number; s: number; v: number; tolerance: number }>
  pairMarks: boolean
  status: 'supported' | 'experimental'
}

export interface BoardSnapshot {
  cells: Array<{ winner: 'banker' | 'player' | 'tie'; playerPair: boolean; bankerPair: boolean; confidence: number }>
  scrolled: boolean
  minConfidence: number
}
```

`FrameSource`는 PC 화면 공유, 안드로이드 캡처, 영상 파일 세 가지로 구현한다. 영상 파일 방식으로 실제 인식 과정을 그대로 반복 시험할 수 있다.

### 6.3 대조 규칙

| 상황 | 처리 |
|---|---|
| 화면과 기록이 같음 | 아무것도 하지 않음 |
| 화면에 1~3판이 더 있고 앞부분이 모두 일치 | 자동 추가 |
| 기록이 1~2판 앞섬 | 대기. 사용자가 먼저 입력했을 수 있음 |
| 4판 이상 차이 | 확인 요청 |
| 앞부분이 다름 | 확인 요청 |
| 새 칸의 신뢰도가 낮음 | 확인 요청 |
| 구슬판이 계속 비어 있음 | 새 슈 시작 (`03-user-flow.md` 7장) |
| 처음 연결 | 전체를 보여 주고 사용자 확인 후 가져오기 |

**밀린 구슬판:** 구슬판이 가득 차면 왼쪽 열이 사라진다. 한 번에 한 열(6칸)씩 밀리면 위치 후보는 6판 간격이다. 허용 범위가 -2~+3으로 6가지뿐이므로 `BPBPBP`처럼 반복되는 모양에서도 답은 하나로 정해진다. 다른 단위로 밀리는 화면은 이 규칙을 쓸 수 없어 `scrollUnit`으로 구분한다. 밀린 뒤에는 최소 12칸이 겹쳐야 한다.

**모의시험 결과 [확인]** (구슬판 6·8·12열, 각 4,000슈, 한 번에 최대 3판 누락)

| 칸 오류율 | 잘못 기록된 판 | 확인 요청 | 한 번 이상 틀린 슈 |
|---|---|---|---|
| 0% | 약 87만 판 중 0 | 0% | 0% |
| 0.2% | 약 0.2% | 4.9~6.8% | 약 13% |

이 시험은 대조 규칙만 확인한 것이며 실제 화면의 색 판별 정확도는 포함하지 않는다. 오류는 대부분 **가장 최근 칸**을 잘못 읽을 때 생겼다. 앞부분 비교로는 새 칸의 오류를 막을 수 없으므로 다음 두 가지가 필수다.

- 새 칸에는 더 높은 신뢰도와 연속 확인을 요구한다.
- 자동 기록한 칸을 다음 화면에서 다시 읽고, 다르면 바로 확인을 요청한다.

### 6.4 PC 웹

| 항목 | 내용 |
|---|---|
| 화면 공유 | `getDisplayMedia`. Chrome 72 이상, HTTPS와 사용자 클릭 필요, 허용은 저장되지 않아 매번 요청 **[확인]** |
| 모바일 Chrome | 화면 공유 미지원 **[확인]** |
| 떠 있는 창 | Document Picture-in-Picture. Chrome 116 이상, Firefox 151 이상, Safari 미지원 **[확인]** |
| 정식 지원 | Chrome과 Edge 최신 2개 버전. 나머지는 수동 입력 |
| 뒤로 가려진 탭 | 브라우저가 화면 갱신을 늦출 수 있어 영상 처리는 Worker에서 수행. P0에서 30분 이상 시험 **[가설]** |

- 사용자가 고른 화면 전체가 전달되므로 창이나 탭 공유를 권장한다.
- 기존 `_headers`의 보안 정책은 유지한다. WebAssembly를 도입할 때만 CSP 변경을 검토한다.

출처: [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia), [Chrome Document PiP](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)

### 6.5 안드로이드

| 항목 | 내용 |
|---|---|
| 캡처 | `MediaProjection` + `ImageReader` |
| 서비스 | `mediaProjection` 유형의 포그라운드 서비스와 전용 권한 선언 필요 **[확인]** |
| 동의 | 세션마다 필요. 한 번 받은 동의는 재사용 불가 **[확인]** |
| 한 앱만 공유 | 안드로이드 14 이상 지원. 선택한 앱의 내용만 전달됨 **[확인]** |
| 자동 종료 | 화면 잠금, 상태 표시줄 버튼, 다른 캡처 시작 시 종료. `onStop()` 처리 필수 **[확인]** |
| 크기 변경 | 회전이나 창 변경 시 `onCapturedContentResize()`로 영역 재계산 **[확인]** |
| 떠 있는 창 | `SYSTEM_ALERT_WINDOW` 권한 |
| 최소 버전 | 안드로이드 10 **[기본안]** |

- 접근성 서비스로 다른 앱을 읽는 방식은 쓰지 않는다.
- 화면 캡처를 막은 앱은 검게 나온다. 우회하지 않고 수동 입력을 안내한다.
- 앱이 뒤로 갔을 때 WebView의 인식 코드가 계속 도는지 P0에서 확인한다. 멈추면 `packages/vision`만 Kotlin으로 옮기고, 같은 `fixtures/`로 두 구현의 결과를 비교한다 **[가설]**.

출처: [Android Media projection](https://developer.android.com/media/grow/media-projection)

### 6.6 P0 기술 검증

보유한 샘플 영상 1~2개로 아래를 순서대로 확인한다.

1. 영상에 구슬판이 있는지, 몇 열인지, 어떻게 밀리는지 기록한다.
2. 판마다 정답 파일을 만든다 (`fixtures/<화면>/<슈>.json`).
3. 색 판별기를 만들어 정답과 비교한다.
4. 실제 라이브 화면이 PC와 안드로이드 캡처에서 보이는지 확인한다.
5. 화질 저하, 창 크기 변경, 알림 겹침을 넣어 다시 시험한다.

**중단 조건:** 라이브 화면이 두 기기 모두에서 검게 나오거나, 구슬판이 없거나, 원본 화질에서도 오류가 반복되면 방식을 다시 정한다.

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
| DELETE | `/api/v1/shoes/:id` | 슈 삭제 표시 | 필요 |

오류는 `{ "error": { "code": "REVISION_CONFLICT", "message": "..." } }` 형식이다. 화면은 `code`로 번역 문구를 고른다.

**충돌:** `revision`이 다르면 409를 반환한다. 앱은 서버 슈를 원래 ID로 두고, 기기 슈를 새 ID의 사본으로 저장한다. 판을 자동으로 합치지 않는다.

## 8. 보안과 개인정보

- 로그인 코드: 6자리, 10분 유효, 5회 실패 시 폐기. 해시만 저장한다.
- 코드 요청 응답은 가입 여부와 관계없이 같게 한다.
- 웹 세션은 `HttpOnly`, `Secure`, `SameSite=Lax` 쿠키를 쓰고, 변경 요청은 `Origin`을 확인한다. 안드로이드는 Android Keystore로 보호한 저장소에 토큰을 둔다.
- 이메일과 IP별로 요청을 제한한다. IP는 원문 대신 HMAC 값으로 저장한다.
- 모든 슈 조회와 변경은 세션의 `user_id`로 제한한다.
- CSV 값이 `=`, `+`, `-`, `@`로 시작하면 앞에 작은따옴표를 붙인다.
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
| E2E | 수동 기록, 영상 파일을 이용한 자동 기록, 확인 요청, 오프라인, 3개 언어 |
| 접근성 | axe 자동 검사와 키보드 점검 |
| 실제 기기 | 안드로이드 10, 14, 최신 버전에서 잠금·회전·앱 전환 |

- `packages/core`와 `packages/vision`의 커버리지는 줄 90%, 분기 85% 이상으로 한다.
- 샘플 영상은 저작권과 개인정보 문제가 있을 수 있어 Git에 올리지 않는다. 정답 JSON만 저장한다.
- 배포는 기존 순서를 따른다: 비밀값 확인 → 사전 점검 → DB 변경 → 배포 → 실제 동작 확인.
- 웹과 안드로이드는 따로 출시할 수 있게 한다.
- 자동 인식은 화면 프로필별로 서버 설정에서 끌 수 있게 한다.
