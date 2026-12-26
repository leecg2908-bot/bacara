# 10. 예측 시스템 재설계 핸드오프 (Decision 2 + 정확 열거 엔진)

작성일: 2026-12-26 (KST)
상태: **구현 완료** (`a2d0e81`, `6912c5b`). 지금의 설계는 [09-prediction-design.md](09-prediction-design.md)에 있다. 아래는 구현 전에 커밋 `6534a8b`를 기준으로 쓴 것이라 "현재 구현", "삭제 대상", "미검증"은 그때의 상태다.
이어서 할 일: 09 문서 6장의 남은 관문. 사용자는 "3번(원래 설계)으로 진행, 끝까지 완료"를 승인했다.

## 1. 배경

- 요청: 구글 디시전2로 영상분석 결과를 받아 다음 판의 Banker/Player/Tie 확률을 예측하는 시스템.
- "구글 디시전2" = **Gemini Decision 2 (`gemini-decision-2`)**, 2026-12-15 공개 프리뷰. Vertex AI **Decisions API** 전용 모델.
- 커밋 `6534a8b`의 실험 패널(`features.prediction`, gemini-2.0-flash 텍스트 프록시)은 이번 재설계에서 **엔진과 모델을 교체**한다. 패널 UI·플래그·고지·인증·요청 제한 골격은 재사용한다.

## 2. 확정된 설계 원칙

**AI는 "눈"(영상→카드), 확률은 "수학"(조합 열거).**

- Decision 2의 역할: 판 단위 영상 클립을 보고 딜링된 카드를 `choice`/`noul` 질문으로 인식. 모델에게 "다음 승자"를 직접 묻는 것은 정보가 0이라 무의미(보정된 모델은 기본 확률만 반복).
- 확률 계산: 인식된 카드로 슈의 남은 구성을 추적하고, 바카라 드로잉 룰 전수 열거로 다음 판 P(B)/P(P)/P(T)를 **정확히** 계산(`exactOdds`).
- 정직성: 이 확률은 대개 기본값에서 ±1%p 안에 머물지만, 남은 카드가 1덱(52장)보다 적은 슈 막바지에는 더 크게 움직일 수 있다(측정은 [09 문서](09-prediction-design.md) 0장). "정확한 조건부 확률 계산기"이지 승부 예측기가 아니다. 고지 문구 유지, 기본 빌드 비활성 유지.

## 3. Gemini Decision 2 API 사실 (공식 문서 확인, 2026-12-26)

- 모델 ID `gemini-decision-2`. Decisions API에서만 동작. generateContent/Interactions/ChatCompletions 호출 시 오류.
- 입력: 공유 입력(텍스트/이미지/오디오/영상/PDF) + 질문 1~1,000개(`noul` yes/no, `choice` 객관식, `score` 루브릭). 한 번의 prefill로 평가, 출력 토큰 0.
- 응답: `answers` 맵. `noul` → `{noul, confidence}`, `choice` → `{choice, probabilities, confidence}`, `score` → `{score, probabilities, legend, confidence}`.
- 제한: 입력 262,144 토큰. 미지원: Thinking, 시스템 지시문, 컨텍스트 캐싱, 배치, 에이전트 비디오.
- 엔드포인트: `POST https://aiplatform.googleapis.com/v1beta1/projects/PROJECT/locations/global/decisions` (v1·v1beta1 모두, us/eu 멀티리전 엔드포인트 별도).
- 가격: 입력 토큰만 과금 $0.10/1M(프리뷰). 지연 120~170ms. Standard/Priority PayGo(헤더 `X-Vertex-AI-LLM-Shared-Request-Type: priority`).
- 인증: Vertex AI 서비스 계정. `aiplatform.endpoints.predict` 권한(`roles/aiplatform.user`). SDK `@google/genai >= 3.2.0` 또는 REST.
- 영상 MIME: `video/mp4`, `video/webm` 등. 입력 블록은 Interactions API 콘텐츠 블록 형식, `mime_type` 명시, 인라인 base64 `data` 또는 `gs://` URI.
- 주의: 프리뷰 기간 us/eu에서도 데이터 레지던시 보장 없음.
- 출처: [모델 문서](https://docs.cloud.google.com/gemini/platform/models/gemini/decision), [Decisions API 개요](https://docs.cloud.google.com/gemini/platform/models/capabilities/decisions), [개발자 가이드](https://docs.cloud.google.com/gemini/platform/models/capabilities/decisions/developer-guide)

## 4. 정확도 측정 결과 (시뮬레이션, `scripts/accuracy-simulation.mjs`)

150슈·12,558판, 실제 카드 딜링 시뮬레이션. Brier score(낮을수록 정확):

| 방식 | 평균 Brier | 이론값 대비 |
|---|---|---|
| 정확 열거(설계안) | 0.5796 | 정보 이득 E[‖q−이론‖²]=6.23e-5 (수학적 상한) |
| 이론값 고정 | 0.5803 | 기준 |
| 현재 구현(전이 빈도) | 0.5830 | +0.0027 ± 0.0005 — "아무것도 안 하는 것"보다 나쁨(5.7σ) |

- 정확 엔진의 1순위가 뱅커가 아니게 되는 판: 0.41%. 승자 맞히기는 전 방식이 "항상 뱅커" 45.86%로 동점.
- 현재 구현의 표시 흔들림: 평균 ±0.039(순수 노이즈). 정확 엔진의 실제 신호(±0.008)의 약 5배.
- 결론: 정확 엔진 ≥ 이론값 고정 > 전이 빈도 > 텍스트 모델 질의. 단, 정확 엔진의 우위는 상대 0.01%로, 가치는 "표시 숫자가 수학적으로 참"이라는 점과 카드 추적 기반에 있다.
- 오라클: 풀 8덱 `[128, 32×9]` → B 45.8597 / P 44.6247 / T 9.5156 재현 PASS. 편향 구성 반응도 확인(0값 전부 제거 → T 10.3046%; 8·9 제거 → T 10.8071%).
- `scripts/accuracy-simulation.mjs` 안의 `exactOdds`/`bankerDrawsOn` 함수가 **검증 완료된 프로토타입**. `exactOdds.ts` 포팅은 이 코드를 그대로 옮기면 된다.

## 5. 코드베이스 사실 (구현에 필요한 계약)

- 아키텍처 검사(`npm run check:architecture`): core는 밀봉·순수(Date.now/Math.random/Intl/crypto/network/DOM 금지). vision은 core만 import·DOM/network 금지. **functions는 `@scoreboard/core`만 import 가능(vision 불가)** → Decision 2 프로토콜(질문 정의·파서·게이팅)은 `packages/core`에 둔다. 함수 계층은 fetch/crypto 사용 가능.
- `Round`에 `cards` 필드 추가 시 필요한 변경: `packages/core/src/types.ts`(`cards?: number[]`, 딜 순서 p1,b1,p2,b2[,p3][,b3], 값 0~9, 0=10/J/Q/K), `specs/domain/resources.yaml`(rounds에 optional 필드 추가 — types.test.ts가 대조), `packages/core/src/shoeFormat.ts`(StoredRound에 `c?: number[]`, encode/decode+검증, shapeError optional 목록), `apps/web/src/state/types.ts` RoundInput, `apps/web/src/state/recorder.ts` newRound 전달.
- 기존 `predict.ts` 소비자는 3곳뿐: `functions/api/v1/predict.ts`(삭제 대상), `apps/web/src/screens/scoreboard/predictionClient.ts`(교체), `PredictionPanel.tsx`(개조).
- 요청 제한: migration 0005가 `predict` 버킷을 이미 허용. 새 마이그레이션 없이 키 이름만 `predictPerUser`→`decisionPerUser`로 바꿔 재사용.
- 오류 코드: `functions/api/v1/_lib/http.ts` errors 맵 — `PREDICTION_UNAVAILABLE`(502)를 `DECISION_UNAVAILABLE`(502, '지금은 영상 분석을 받을 수 없습니다.')로 교체.
- Env(`functions/api/v1/_lib/db.ts`, 테스트 helpers TestEnv, `.dev.vars.example`): `GOOGLE_API_KEY` 제거 → `GCP_PROJECT_ID` / `GCP_CLIENT_EMAIL` / `GCP_PRIVATE_KEY` 추가(PEM의 개행은 `\n` 이스케이프로 저장, 코드에서 복원).
- functions 테스트 인프라(`tests/functions/api/v1/_lib/helpers.ts`): 진짜 로컬 D1(workerd getPlatformProxy), `call/migrate/reset/useUp/rows`, `signIn(db, email)`. fetch는 `vi.stubGlobal`로 모의. RSA 키는 테스트에서 `crypto.subtle.generateKey`(RSASSA-PKCS1-v1_5, SHA-256) → exportKey('pkcs8') → PEM 문자열로 만들면 된다.
- i18n: `prediction.*` 네임스페이스는 금지어 검사 예외(단 `prediction.notice` 키 필수). ko/en/zh-Hans 3개 언어 키·자리표시자 일치 필수(dictionary.test.ts).
- 웹 기록 경로: `useServices().recorder.record(input, source)`. `source`는 `'manual' | 'auto' | 'confirmed'`.
- 기본 플래그: `features.prediction` = `VITE_ENABLE_PREDICTION=true`일 때만. 기본 빌드의 "예측하지 않는다" 약속 유지.
- 검증 명령: `npm run check`(typecheck → lint → vitest → build → check:architecture → check:licenses → check:functions).

## 6. 구현 계획 (파일별)

### Phase 1 — core 수학 (순수, 독립 검증 가능)
1. `packages/core/src/handCards.ts`: 카드 배열(딜 순서, 4~6장) 검증 + 승자 계산. `bankerDrawsThird(bankerTotal, playerThird)` 룰 테이블, `readHand(cards)` → `{ playerCards, bankerCards, playerTotal, bankerTotal, winner } | null`(드로우 패턴이 룰에 어긋나면 null — 인식 오류 검출용), `isCardValue`/`areHandCards` 가드.
2. `packages/core/src/exactOdds.ts`: `scripts/accuracy-simulation.mjs`의 검증된 엔진 포팅. `exactOdds(counts: readonly number[]): Probability`(counts 길이 10, 합 ≥ 6 미만이면 RangeError), `Probability` 인터페이스는 여기서 정의하고 predict.ts가 재수출.
3. `packages/core/src/shoeState.ts`: `createShoeState(decks=8)`(0값 16×덱, 1~9값 4×덱), `observeCards(state, cards)`(불변 반환), `isValidObservation`, `totalCards`.
4. `packages/core/src/predict.ts` 재작성: `predictNextProbabilities(rounds, decks=8)` → `{ probabilities, basis: 'exact'|'theoretical', observedRounds, observedCards, remainingCards }`. 카드 달린 판만 observe(미관측 판은 교환가능성으로 자동 흡수 — 관측분만 차감이 수학적으로 정확). `observedCards===0`이면 이론값. `normalizeProbabilities`·`THEORETICAL_PROBABILITY` 유지, `predictProbabilities`/`buildTransitions`/`currentStreak`/`PRIOR_STRENGTH`/`winnerSequence` 제거.
5. `packages/core/src/decisionProtocol.ts`: `DECISION_MODEL`, `DECISIONS_ENDPOINT(project)`, `buildHandQuestions()`(아래 §7), `parseHandAnswers(unknown)` → `HandRecognition | null`(카드 룰 검증 `readHand` 통과 못 하면 null), `gateRecognition(rec)` → `'accept'|'ask'|'reject'`(수용: minConfidence≥0.99∧일치; 거절: <0.90; 그 외 묻기), `HandRecognition { cards, winner, declaredWinner, playerPair, bankerPair, newShoe, minConfidence, consistent }`.
6. 테스트: `handCards.test.ts`, `exactOdds.test.ts`(오라클·합 1·편향 구성·몬테카를로 ±0.05%p·가드), `shoeState.test.ts`, `predict.test.ts` 재작성, `decisionProtocol.test.ts`(파서·게이트 분기).

### Phase 2 — 타입/저장 배관
7. types.ts + resources.yaml + shoeFormat.ts + state/types.ts + recorder.ts에 `cards` 배관(§5). shoeFormat 테스트에 `c` 라운드트립 추가(65,536자 크기 가드 주의).

### Phase 3 — functions 프록시
8. `functions/api/v1/decision.ts` 신규, `predict.ts` 삭제:
   - POST `{ clip: base64, mimeType: 'video/mp4'|'video/webm' }`(본문 상한 약 36MB, clip base64 문자 검증).
   - 인증: JWT RS256(WebCrypto pkcs8 import, RSASSA-PKCS1-v1_5/SHA-256) → `https://oauth2.googleapis.com/token` 폼 교환(grant_type `urn:ietf:params:oauth:grant-type:jwt-bearer`, scope `https://www.googleapis.com/auth/cloud-platform`) → access_token(모듈 스코프 캐시).
   - Vertex 호출: `{ model: DECISION_MODEL, input: [{ type: 'video', data: clip, mime_type: mimeType }], questions: buildHandQuestions() }`. **입력 블록 형식은 실제 첫 호출에서 검증 필요(미검증, 한 줄 수정 지점)**.
   - 응답 `answers` → `parseHandAnswers` → `gateRecognition` → `{ recognition, verdict }` 반환. 실패 502, GCP 변수 없음 503, 세션 필수 401, 제한 429.
9. `_lib/db.ts` Env, `_lib/rateLimit.ts` 키 이름, `_lib/http.ts` 오류 코드 교체(§5). `tests/functions/api/v1/decision.test.ts` 신규(token·decisions URL별 모의 fetch), `predict.test.ts` 삭제.

### Phase 4 — web
10. `decisionClient.ts` 신규(클립 파일 → base64 → POST → recognition+verdict 검증), `predictionClient.ts` 삭제.
11. `PredictionPanel.tsx` 개조: `predictNextProbabilities` 표시 + basis 문구(정확 계산: 관측 카드·남은 장수 / 이론값) + 로그인 사용자에게 "영상으로 판 읽기" 파일 입력 → accept면 `recorder.record({winner, playerPair, bankerPair, cards}, 'auto')`, ask면 인식 요약(플레이어/뱅커 카드, 신뢰도, 불일치 경고) 확인 후 기록, reject면 실패 문구.
12. `messages/prediction.ts` 재작성(google.* 제거, basis·clip.* 추가, 3개 언어, notice 유지). `PredictionPanel.test.tsx` 재작성.

### Phase 5 — 문서
13. `docs/planning/09-prediction-design.md`를 이 설계로 전면 재작성(현 문서는 6534a8b의 잘못된 시스템 기술), README 39행, `.dev.vars.example` 갱신.

### 남는 관문 (구현 후)
- 영상 라이브 세그멘터(롤링 버퍼 → 판 경계 클립)는 이번 범위 밖. 파일 업로드 경로가 end-to-end 검증 통로.
- Decision 2 실호출 인식률 게이트: fixtures 100판 라벨링, 랭크 정확도 ≥99.5% + 삼중 교차 불일치 ≤0.5% 통과 전까지 비활성(gate:p3 패턴).

## 7. Decision 2 질문 세트 (확정안)

```
player_card_1, player_card_2, banker_card_1, banker_card_2 : choice(13랭크: ace~king)
player_third, banker_third   : noul (세 번째 카드 딜링 여부)
player_card_3, banker_card_3 : choice(13랭크, noul이 no면 무시)
declared_winner              : choice(banker | player | tie)
player_pair, banker_pair     : noul
new_shoe                     : noul (셔플/새 슈 장면)
```
- 랭크→값: ace→1 … nine→9, ten/jack/queen/king→0.
- 교차 검증: 카드 룰로 계산한 승자(`readHand`)와 `declared_winner`가 다르면 `consistent=false` → 묻기.
- 비용 추정: 판당 15~20초 클립 + 질문 11개 ≈ 1만 토큰 ≈ $0.001 (1,000판에 약 $1).

## 8. 주의사항

- **모델 혼동 금지**: `gemini-decision-2`(Vertex Decisions API) ≠ `gemini-2.0-flash`(Generative Language API). 6534a8b는 후자로 잘못 연동됨.
- exactOdds 포팅 후 반드시 오라클 테스트부터 통과시킬 것.
- 시뮬레이션에서 카드 추적 버그 경험 있음(JS `pop()`은 요소를 삭제 — 삭제된 인덱스 접근은 undefined). 포팅 시 dealt 카드 추적 방식 주의.
- 정확도 수치(§4)는 그대로 문서/고지에 인용 가능.
