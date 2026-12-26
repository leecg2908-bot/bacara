# 09. 다음 판 B/P/T 확률 계산 시스템 설계

- 작성일: 2026-12-26 (2026-12-25 초안을 전면 재작성)
- 요청: 구글 디시전2(Gemini Decision 2)로 영상분석 결과를 받아 다음 판의 Banker, Player, Tie 확률을 구하는 시스템
- 상태: 구현 완료. 실험 기능이며 기본 빌드에서는 끈다. Decision 2 실호출 인식률 게이트는 아직 통과 전이다(아래 "남은 관문").
- 배경 조사와 측정: [10-prediction-redesign-handoff.md](10-prediction-redesign-handoff.md)

## 0. 원칙

**AI는 "눈"(영상 → 카드), 확률은 "수학"(조합 열거).**

- Decision 2(`gemini-decision-2`, Vertex AI Decisions API 전용)는 판 영상 클립에서 딜링된 카드를 `choice`/`noul` 질문으로 읽는다. "다음 승자"를 모델에게 직접 묻지 않는다. 보정된 모델은 기본 확률만 되풀이하므로 정보가 없다.
- 읽은 카드를 슈의 남은 구성에서 빼고, 바카라 드로잉 룰 전수 열거로 다음 판 P(B)/P(P)/P(T)를 정확히 계산한다.
- 이 값은 8덱 기본값(B 45.86%, P 44.62%, T 9.52%)에서 ±1%p 안팎으로만 움직인다. 정확한 조건부 확률 계산기이며 승부 예측기가 아니다. 150슈·12,558판 시뮬레이션에서 정확 엔진의 Brier score는 0.5796으로 이론값 고정(0.5803)과 거의 같고, 기존 전이 빈도 방식(0.5830)보다 낫다.
- 화면에 고지(`prediction.notice`)와 ±1%p 안내를 항상 보여 주고, 베팅을 권하지 않는다.
- 실험 플래그(`features.prediction`, `VITE_ENABLE_PREDICTION=true`) 뒤에 두어 기본 빌드의 "예측하지 않는다"는 약속을 지킨다.

## 1. core (`packages/core/src`, 순수 함수)

| 파일 | 내용 |
|---|---|
| `handCards.ts` | 카드 값 검증, `bankerDrawsThird`, `readHand(cards)`: 4~6장 배열을 드로우 룰로 읽어 승자를 계산. 룰에 어긋나면 null(인식 오류 검출) |
| `exactOdds.ts` | `exactOdds(counts)`: 남은 카드 수 10칸 → 정확한 B/P/T. 풀 8덱은 45.8597/44.6247/9.5156을 재현 |
| `shoeState.ts` | 슈 구성 추적(`createShoeState`, `observeCards`, `isValidObservation`) |
| `predict.ts` | `predictNextProbabilities(rounds)` → `{ probabilities, basis: 'exact' \| 'theoretical', observedRounds, observedCards, remainingCards }`. 카드가 달린 판만 차감한다. 카드 없는 판은 교환가능성 때문에 건너뛰어도 수학적으로 정확하다 |
| `decisionProtocol.ts` | 모델 ID, 엔드포인트, 질문 12개(`buildHandQuestions`, id → `{type, instructions, criteria}` 객체), 응답 파서(`parseHandAnswers`), 게이트(`gateRecognition`) |

`Round.cards?: number[]`: 딜 순서(플레이어1, 뱅커1, 플레이어2, 뱅커2[, 플레이어3][, 뱅커3])의 카드 값 0~9. 0은 10/J/Q/K. 저장 형식(`rounds_json`)에서는 `c`다.

게이트: 쓰인 답의 최소 신뢰도 ≥ 0.99이고 룰 계산 승자와 모델 선언 승자가 같으면 `accept`, 신뢰도 < 0.90이면 `reject`, 그 밖은 `ask`(사람이 확인).

## 2. 서버 (`functions/api/v1/decision.ts`)

- `POST /api/v1/decision`, 본문 `{ clip: base64, mimeType: 'video/mp4' | 'video/webm' }`, 본문 상한 36MB(클립 약 25MB).
- GCP 변수(`GCP_PROJECT_ID`, `GCP_CLIENT_EMAIL`, `GCP_PRIVATE_KEY`)가 하나라도 없으면 DB와 Google을 부르지 않고 503 `NOT_CONFIGURED`. 화면에서 실험을 꺼도 이 API는 함께 배포되기 때문에 가장 먼저 본다.
- 세션 로그인 필수, IP 제한(`syncPerIp`)과 사용자 제한(`decisionPerUser`, 분당 30회, 버킷 `predict`).
- 서비스 계정 JWT(RS256, WebCrypto)를 `oauth2.googleapis.com/token`에서 액세스 토큰으로 교환하고 모듈 스코프에 캐시한다(`_lib/gcpAuth.ts`).
- Vertex `POST /v1beta1/projects/PROJECT/locations/global/decisions`에 `{ model, input: [video], questions }`를 보낸다. 요청 형식(`input` 블록, `questions` 객체)은 2026-12-26 실호출로 200 응답을 확인했다. `noul` 답은 "예"일 확률 숫자(0~1)이며 0.5 이상을 예로 읽는다. 카드 딜링 영상으로의 인식률은 아직 측정 전이다.
- 응답 `answers`를 `parseHandAnswers`로 검증하고 `gateRecognition`으로 판정해 `{ recognition, verdict }`를 돌려준다. 업스트림 실패나 룰 위반 응답은 502 `DECISION_UNAVAILABLE`.

## 3. 웹

- `decisionClient.ts`: 클립 → base64 → POST. 응답의 카드를 룰로 다시 확인하고, 서버 판정과 재계산 판정 중 더 보수적인 쪽을 쓴다.
- `PredictionPanel.tsx`: 항상 확률(정확 계산 또는 이론값)과 근거 문구를 보여 준다. 로그인하면 "영상으로 판 읽기"로 클립을 올린다. 버튼 위에 영상 전체를 Google에 보낸다고 적는다(`prediction.clip.disclosure`). `accept`는 `source: 'auto'`로 기록, `ask`는 읽은 카드·신뢰도·불일치 경고를 보여 주고 확인하면 `'confirmed'`로 기록, `reject`는 안내만 한다.

## 4. 검증

| 항목 | 검증 |
|---|---|
| core | `handCards`/`exactOdds`/`shoeState`/`predict`/`decisionProtocol` 테스트: 오라클 재현, 합 1, 편향 구성 반응, 몬테카를로 대조, 가드, 파서·게이트 분기 |
| 저장 | `shoeFormat.test.ts`: `c` 라운드트립, 잘못된 `c` 거절, 카드 포함 200판이 65,536자 이내 |
| 서버 | `tests/functions/api/v1/decision.test.ts`: 토큰 교환·캐시, 요청 형식, 401/400/429/502/503 |
| 웹 | `PredictionPanel.test.tsx`: 이론/정확 표시, accept·ask·reject 흐름, 룰 위반 응답 거부, 파일 형식·크기 제한 |
| 전체 | `npm run check` |

## 5. 남은 관문

- **배포하지 않는다.** README, PRD(D-03), 개인정보처리방침은 화면을 기기 안에서만 읽고 서버로 보내지 않는다고 적고 있는데, 이 기능은 영상을 서버를 거쳐 Google로 보낸다. `release-guard.mjs`가 셸의 `VITE_ENABLE_PREDICTION=true`, 코드에서 켠 `features.prediction`, vars나 Pages 비밀값에 든 `GCP_*` 값을 미리보기와 운영 모두에서 막는다. 배포하려면 먼저 이 약속과 약관, 처리방침, Google Play 심사에 미치는 영향을 정하고 나서 점검을 고친다.
- 영상 라이브 세그멘터(롤링 버퍼 → 판 경계 클립)는 범위 밖이다. 파일 업로드 경로가 end-to-end 검증 통로다.
- Decision 2 실호출 인식률 게이트: fixtures 100판 라벨링, 랭크 정확도 ≥ 99.5%, 삼중 교차 불일치 ≤ 0.5%를 통과하기 전까지 기본 비활성을 유지한다.
- 프리뷰 기간에는 us/eu에서도 데이터 레지던시가 보장되지 않는다.
