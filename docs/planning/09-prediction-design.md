# 09. 다음 판 B/P/T 확률 계산 시스템 설계

- 작성일: 2026-12-26 (2026-12-25 초안을 전면 재작성)
- 요청: 구글 디시전2(Gemini Decision 2)로 영상분석 결과를 받아 다음 판의 Banker, Player, Tie 확률을 구하는 시스템
- 상태: 구현 완료. 실험 기능이며 기본 빌드에서는 끈다. Decision 2 실호출 인식률 게이트는 아직 통과 전이다(아래 "남은 관문").
- 배경 조사와 측정: [10-prediction-redesign-handoff.md](10-prediction-redesign-handoff.md)

## 0. 원칙

**AI는 "눈"(영상 → 카드), 확률은 "수학"(조합 열거).**

- Decision 2(`gemini-decision-2`, Vertex AI Decisions API 전용)는 판 영상 클립에서 딜링된 카드를 `choice`/`noul` 질문으로 읽는다. "다음 승자"를 모델에게 직접 묻지 않는다. 보정된 모델은 기본 확률만 되풀이하므로 정보가 없다.
- 읽은 카드를 슈의 남은 구성에서 빼고, 바카라 드로잉 룰 전수 열거로 다음 판 P(B)/P(P)/P(T)를 정확히 계산한다.
- 이 값은 대개 8덱 기본값(B 45.86%, P 44.62%, T 9.52%)에서 ±1%p 안에 머물지만, 남은 카드가 1덱(52장)보다 적은 슈 막바지에는 더 크게 움직일 수 있다(아래 표). 정확한 조건부 확률 계산기이며 승부 예측기가 아니다. 150슈·12,558판 시뮬레이션에서 정확 엔진의 Brier score는 0.5796으로 이론값 고정(0.5803)과 거의 같고, 기존 전이 빈도 방식(0.5830)보다 낫다.
- 화면에 고지(`prediction.notice`)와 변동 폭 안내(`prediction.range`)를 항상 보여 주고, 베팅을 권하지 않는다.
- 실험 플래그(`features.prediction`, `VITE_ENABLE_PREDICTION=true`) 뒤에 두어 기본 빌드의 "예측하지 않는다"는 약속을 지킨다.

변동 폭 측정(2026-12-26): 드로우 룰대로 끝까지 나눈 모의 8덱 240슈(시드 고정)에서 모든 판의 카드를 뺐을 때, B/P/T 가운데 기본값에서 가장 많이 벗어난 값의 크기다.

| 계산에 쓴 남은 카드 | 계산한 판 | 중앙값 | 99%가 이 안 | 최대 | 1%p를 넘은 판 |
|---|---|---|---|---|---|
| 104장 이상 | 15,099 | 0.08%p | 0.43%p | 0.75%p | 0% |
| 52~103장 | 2,546 | 0.25%p | 0.79%p | 0.91%p | 0% |
| 26~51장 | 1,241 | 0.38%p | 1.35%p | 2.06%p | 4.8% |
| 14~25장 | 590 | 0.68%p | 2.56%p | 6.17%p | 28.1% |
| 6~13장 | 377 | 1.39%p | 16.44%p | 27.15%p | 64.2% |

- 1덱이 경계선은 아니다. 남은 카드를 정확히 52장으로 두고 무작위 구성 7,000개를 재면 1.5%가 1%p를 넘고 최대는 2.09%p였다. 그래서 화면에서도 "대개"라고 적는다.
- 남은 카드는 기록한 카드만 뺀 수다. 카드를 기록하지 않은 판이 있으면 실제 슈보다 많게 잡히고 변동 폭은 그만큼 작다.
- 크게 움직여도 다음 결과를 알 수 있다는 뜻이 아니다. 남은 구성에서 나온 확률일 뿐이다.

## 1. core (`packages/core/src`, 순수 함수)

| 파일 | 내용 |
|---|---|
| `handCards.ts` | 카드 값 검증, `bankerDrawsThird`, `readHand(cards)`: 4~6장 배열을 드로우 룰로 읽어 승자를 계산. 룰에 어긋나면 null(인식 오류 검출) |
| `exactOdds.ts` | `exactOdds(counts)`: 남은 카드 수 10칸 → 정확한 B/P/T. 풀 8덱은 45.8597/44.6247/9.5156을 재현 |
| `shoeState.ts` | 슈 구성 추적(`createShoeState`, `observeCards`, `isValidObservation`) |
| `predict.ts` | `predictNextProbabilities(rounds)` → `{ probabilities, basis: 'exact' \| 'theoretical' \| 'tooFewLeft', observedRounds, observedCards, remainingCards }`. `theoretical`은 기록된 카드가 없을 때, `tooFewLeft`는 남은 카드가 6장보다 적어 한 판을 나눌 수 없을 때이며 둘 다 이론값이다. 카드가 달린 판만 차감한다. 카드 없는 판은 교환가능성 때문에 건너뛰어도 수학적으로 정확하다 |
| `decisionProtocol.ts` | 모델 ID, 엔드포인트, 질문 12개(`buildHandQuestions`, id → `{type, instructions, criteria}` 객체), 응답 파서(`parseHandAnswers`), 게이트(`gateRecognition`) |

`Round.cards?: number[]`: 딜 순서(플레이어1, 뱅커1, 플레이어2, 뱅커2[, 플레이어3][, 뱅커3])의 카드 값 0~9. 0은 10/J/Q/K. 저장 형식(`rounds_json`)에서는 `c`다.

게이트: 쓰인 답의 최소 신뢰도 ≥ 0.99이고 룰 계산 승자와 모델 선언 승자가 같으면 `accept`, 신뢰도 < 0.90이면 `reject`, 그 밖은 `ask`(사람이 확인).

## 2. 서버 (`functions/api/v1/decision.ts`)

- `POST /api/v1/decision`, 본문 `{ clip: base64, mimeType: 'video/mp4' | 'video/webm' }`, 본문 상한 36MB(클립 약 25MB).
- GCP 변수(`GCP_PROJECT_ID`, `GCP_CLIENT_EMAIL`, `GCP_PRIVATE_KEY`)가 하나라도 없으면 DB와 Google을 부르지 않고 503 `NOT_CONFIGURED`. 화면에서 실험을 꺼도 이 API는 함께 배포되기 때문에 가장 먼저 본다.
- 세션 로그인 필수, IP 제한(`syncPerIp`)과 사용자 제한(`decisionPerUser`, 분당 30회, 버킷 `predict`).
- 서비스 계정 JWT(RS256, WebCrypto)를 `oauth2.googleapis.com/token`에서 액세스 토큰으로 교환하고 모듈 스코프에 캐시한다(`_lib/gcpAuth.ts`).
- Vertex `POST /v1beta1/projects/PROJECT/locations/global/decisions`에 `{ model, input: [video], questions }`를 보낸다. 요청 형식(`input` 블록, `questions` 객체)은 2026-12-26 실호출로 200 응답을 확인했다. `noul` 답은 "예"일 확률 숫자(0~1)이며 0.5 이상을 예로 읽는다. 카드 딜링 영상의 인식률은 12판만 예비로 쟀고(5장) 100판 측정은 아직이다.
- 응답 `answers`를 `parseHandAnswers`로 검증하고 `gateRecognition`으로 판정해 `{ recognition, verdict }`를 돌려준다. 업스트림 실패나 룰 위반 응답은 502 `DECISION_UNAVAILABLE`.

## 3. 웹

- `decisionClient.ts`: 클립 → base64 → POST. 응답의 카드를 룰로 다시 확인하고, 서버 판정과 재계산 판정 중 더 보수적인 쪽을 쓴다.
- `PredictionPanel.tsx`: 항상 확률(정확 계산 또는 이론값)과 근거 문구를 보여 준다. 로그인하면 "영상으로 판 읽기"로 클립을 올린다. 버튼 위에 영상 전체를 Google에 보낸다고 적는다(`prediction.clip.disclosure`). `accept`는 `source: 'auto'`로 기록, `ask`는 읽은 카드·신뢰도·불일치 경고를 보여 주고 확인하면 `'confirmed'`로 기록, `reject`는 안내만 한다.

- `RecordingImport.tsx` + `recordingSegmenter.ts` + `@scoreboard/vision`의 `roundSegments.ts`: 녹화 파일 한 편을 브라우저 안에서 판 단위로 나눈다.
  1. 1초마다 카드 패널 영역(`DEFAULT_CARD_REGION`, Evolution 세로 화면 기준)의 흰 화소 비율을 잰다(`cardCoverage`).
  2. 비율이 0.02를 넘는 구간을 한 판으로 묶고(3초 넘게 끊기면 다음 판, 2초 미만은 버림), 앞 6초·뒤 4초를 붙인다(`findRoundSpans`).
  3. 판마다 카드 패널만 1184px 폭으로 키워 `canvas.captureStream` + `MediaRecorder`로 webm 클립을 만들고 `/api/v1/decision`에 보낸다. 실제 시간으로 다시 담으므로 판 길이만큼 걸린다.
  4. 결과를 시간순 목록으로 보여 준다. `accept`만 미리 고르고, `ask`는 사람이 고르며, `reject`와 실패한 판은 고를 수 없다. "고른 판 기록"을 누르면 시간순으로 기록한다. 읽지 못한 판 수를 알려 빠진 판을 직접 넣게 한다.
  - 판마다 카드 패널 영역만 Google에 보낸다는 고지(`prediction.recording.disclosure`)를 버튼 아래에 둔다.
  - 실측(Chrome, 863초 녹화): 스캔 74초, 35판 분할(파이썬 분석과 같은 결과), 클립 16~21초씩. 브라우저가 만든 클립의 인식 결과는 ffmpeg 클립과 같았다.

## 4. 검증

| 항목 | 검증 |
|---|---|
| core | `handCards`/`exactOdds`/`shoeState`/`predict`/`decisionProtocol` 테스트: 오라클 재현, 합 1, 편향 구성 반응, 완전 열거 대조, 가드, 파서·게이트 분기 |
| 저장 | `shoeFormat.test.ts`: `c` 라운드트립, 잘못된 `c` 거절, 카드 포함 200판이 65,536자 이내 |
| 서버 | `tests/functions/api/v1/decision.test.ts`: 토큰 교환·캐시, 요청 형식, 401/400/429/502/503 |
| 웹 | `PredictionPanel.test.tsx`: 이론/정확/카드 부족 표시, accept·ask·reject 흐름, 룰 위반 응답 거부, 파일 형식·크기 제한 |
| 전체 | `npm run check` |

## 5. 실호출 예비 측정 (2026-12-26, 12판)

`evolution-speed-baccarat.mp4`(Evolution 스피드 바카라 세로 화면 녹화)에서 카드가 보이는 12판을 사람이 읽어 라벨링하고, 판마다 클립을 잘라 Decision 2에 보냈다. 정식 게이트(100판)가 아니라 방향을 보는 측정이다.

| 입력 | 처음 4장 랭크 | 세 번째 카드 포함 전체 일치 | 판정 분포 | 틀린 채 accept |
|---|---|---|---|---|
| 전체 화면, 폭 480px | 48/48 | 9/12 | ask 7, reject 2, 룰 위반 null 3 | 0 |
| 카드 패널만 잘라 원본 해상도 | 48/48 | 11/12 | ask 11, reject 1 | 0 |

- 세 번째 카드는 옆으로 누워 표시된다. 해상도가 낮으면 카드 유무를 놓쳐 룰 검증에서 null이 된다. 클립은 카드 패널 영역을 잘라 보내야 한다(화면 프로필의 영역 지정과 연결할 지점).
- 남은 오류 1판은 누운 카드 6과 9의 혼동이었고, 신뢰도 0.798로 reject되어 기록되지 않았다.
- 현재 accept 기준(모든 답의 최소 신뢰도 ≥ 0.99)은 너무 엄격하다. 맞게 읽은 판의 최소 신뢰도가 0.918~0.971이라 accept가 0건이고 모두 사람 확인(ask)으로 간다. 임계값은 100판 게이트 데이터로 정한다.

## 6. 남은 관문

- **배포하지 않는다.** README, PRD(D-03), 개인정보처리방침은 화면을 기기 안에서만 읽고 서버로 보내지 않는다고 적고 있는데, 이 기능은 영상을 서버를 거쳐 Google로 보낸다. `release-guard.mjs`가 셸의 `VITE_ENABLE_PREDICTION=true`, 코드에서 켠 `features.prediction`, vars나 Pages 비밀값에 든 `GCP_*` 값을 미리보기와 운영 모두에서 막는다. 배포하려면 먼저 이 약속과 약관, 처리방침, Google Play 심사에 미치는 영향을 정하고 나서 점검을 고친다.
- 녹화 파일 세그멘터는 구현했다(3장). 화면 공유 중 실시간으로 판을 잘라 보내는 라이브 세그멘터는 아직 없다. 카드 영역은 Evolution 세로 화면 한 가지만 맞춰 두었다.
- Decision 2 실호출 인식률 게이트: fixtures 100판 라벨링, 랭크 정확도 ≥ 99.5%, 삼중 교차 불일치 ≤ 0.5%를 통과하기 전까지 기본 비활성을 유지한다.
- 프리뷰 기간에는 us/eu에서도 데이터 레지던시가 보장되지 않는다.
