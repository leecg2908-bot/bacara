# 09. 다음 판 B/P/T 확률 예측 시스템 설계

- 작성일: 2026-12-25
- 요청: 구글 디시전2(Google 생성형 모델 API)로 영상분석 결과를 받아 다음 판의 Banker, Player, Tie 확률을 예측하는 시스템
- 범위: a, b, c, d 네 항목 전부 구현한다. 실험 기능이며 기본 빌드에서는 끈다.

> 이 문서의 a~d는 앞선 대화에서 정한 구현 항목을 그대로 옮긴 것이다.

## 0. 정직성 원칙

바카라의 각 판은 독립 시행이다. 지난 결과가 다음 결과에 영향을 주지 않으므로, 유일하게 근거 있는 "예측"은 규칙이 정하는 이론 확률(8덱 기준 뱅커 45.86%, 플레이어 44.62%, 타이 9.52%)뿐이다. 이 시스템은:

- 확률을 **추정치**로 표시하고, 화면에 "지난 결과는 다음 결과에 영향을 주지 않는다"는 고지를 항상 함께 보여 준다.
- 베팅 금액이나 베팅 여부를 권하지 않는다.
- 실험 기능 플래그(`features.prediction`, `VITE_ENABLE_PREDICTION=true`) 뒤에 두어 운영 기본 빌드의 "예측하지 않는다"는 약속(README, PRD 5장, 푸터 고지)을 깨지 않는다.

## a. 판 결과 시퀀스 표준화 (`packages/core/src/predict.ts`)

영상분석(자동 인식)이나 수동 입력으로 쌓인 `Round[]`에서 예측 입력을 만든다.

- `winnerSequence(rounds)`: 판 배열에서 승자만 뽑은 `Winner[]` 시퀀스. 서버 API와 구글 모델 프롬프트가 같은 형식을 쓴다.
- `buildTransitions(sequence)`: 3×3 전이 행렬. `transitions[직전 결과][다음 결과] = 횟수`.
- `currentStreak(sequence)`: 타이를 건너뛰고 이어진 최근 연승(결과와 길이).

## b. 통계 확률 엔진 (`predictProbabilities`, 같은 파일)

- 이론 확률을 사전값(prior)으로 두고, 관측한 전이 빈도를 라플라스 스무딩으로 결합한다.
- 사전 강도 `PRIOR_STRENGTH = 48`(한 슈 분량): 표본이 적으면 이론값에 거의 붙어 있고, 표본이 커질수록 관측 빈도가 반영된다.
- 반환: `{ probabilities, sampleRounds, observedWeight }`. `observedWeight`(0~1)는 관측이 얼마나 반영됐는지를 알려 화면이 "표본 적음"을 표시할 수 있게 한다.
- 네트워크·시각·난수를 쓰지 않는 순수 함수다 (코딩 규칙 2장).

## c. 구글 모델 연동 (`functions/api/v1/predict.ts` + 웹 클라이언트)

API 키를 브라우저에 싣지 않도록 서버 프록시만 둔다.

- `POST /api/v1/predict`, 본문 `{ "winners": ["banker", ...] }` (최대 500판).
- 세션 로그인 필수. IP·사용자 요청 제한(`syncPerIp`, 새 `predictPerUser` 분당 30회).
- `GOOGLE_API_KEY`가 없으면 503 `NOT_CONFIGURED`.
- 서버가 Google Generative Language API(`gemini-2.0-flash:generateContent`)에 시퀀스와 지시 프롬프트를 보내고, 응답에서 JSON `{ "banker", "player", "tie" }`를 뽑아 0~1 검증과 정규화를 거쳐 돌려준다. 10초 시간 제한, 실패 시 502 `PREDICTION_UNAVAILABLE`.
- 웹 클라이언트(`apps/web/src/screens/scoreboard/predictionClient.ts`)는 실패하면 코드만 화면에 넘기고, 화면은 어느 경우든 통계 엔진 값을 유지한다.

## d. UI 확률 패널 (`apps/web/src/screens/scoreboard/PredictionPanel.tsx`)

- 기록판 화면에서 다음 판의 뱅커·플레이어·타이 추정 확률을 퍼센트로 보여 준다.
- 기본 표시는 b의 통계 엔진 값. 로그인 상태에서는 "Google 모델로 분석" 버튼으로 c의 값을 받아 함께 보여 준다.
- 고지 문구(독립 시행, 추정치)를 패널 안에 항상 표시한다. 문구는 한·영·중 3개 언어.
- `features.prediction`이 꺼져 있으면 패널 자체를 그리지 않는다.

## 검증

| 항목 | 검증 |
|---|---|
| a, b | `packages/core/src/predict.test.ts`: 시퀀스 추출, 전이 행렬, 스무딩 수렴, 확률 합 1, 빈 입력 |
| c | `tests/functions/api/v1/predict.test.ts`: 성공(모의 fetch), 미로그인 401, 키 없음 503, 잘못된 입력 400, 모델 응답 파싱 실패 502, 요청 제한 429 |
| d | `PredictionPanel.test.tsx`: 확률 표시, 고지 문구, 플래그 off 시 미표시, 모델 분석 성공/실패 흐름 |
| 전체 | `npm run check` |
