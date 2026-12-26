# 06. 개발 태스크

- 작성일: 2026-12-23
- 입력: `specs/domain/resources.yaml`, `specs/screens/*.yaml`, `docs/planning/01~07`
- 단계 번호는 PRD 9장의 P0~P6과 같다. 저장소 초기화만 P1에서 P0으로 옮겼다.

| 단계 | 내용 | 태스크 | 작업 위치 |
|---|---|---|---|
| P0 | 준비와 인식 검증 | 8 | main |
| P1 | 로드 엔진과 問路 | 6 | `worktree/phase-1-core` |
| P2 | 수동 기록판 | 23 | `worktree/phase-2-manual` |
| P3 | PC 자동 인식과 떠 있는 창 | 21 | `worktree/phase-3-capture` |
| P4 | 안드로이드 앱 | 5 | `worktree/phase-4-android` |
| P5 | 로그인과 동기화 | 12 | `worktree/phase-5-sync` |
| P6 | 출시 준비 | 5 | `worktree/phase-6-release` |
| 합계 | | 80 | |

화면 번호는 화면 ID와 같다. `P2-S3`은 S-03, `P3-S8`은 S-08이다.

## 시작 전 준비

자동 개발을 시작하기 전에 끝내야 한다.

1. **Node 24 사용.** 이 PC에는 v24.18.0이 설치돼 있지만 v22.23.1이 먼저 실행된다. 명령 앞에 `export PATH="$(brew --prefix node@24)/bin:$PATH"`를 실행한다.
2. **프로젝트 전용 에이전트 정의.** `.claude/agents/`에 만들어 두었다. 전역에 같은 이름의 Next.js용 에이전트가 있으므로, 새 세션을 이 저장소에서 열어 프로젝트용이 쓰이는지 `/agents`로 확인한다.
3. **`/project-bootstrap`은 쓰지 않는다.** Cloudflare Pages Functions, D1, IndexedDB를 지원하지 않고 FastAPI나 Express, Tailwind, Zustand를 설치한다. P0-T0.1~T0.5가 이 역할을 대신한다.
4. **비공개 원격 저장소.** 단계가 끝날 때마다 올릴 곳이 필요하다. 없으면 병합까지만 한다.

## 사람이 해야 하는 일

에이전트가 대신할 수 없다. 끝나지 않으면 오른쪽 단계가 막힌다.

| ID | 할 일 | 필요한 시점 |
|---|---|---|
| H-01 | 자동 인식을 대로 판독으로 바꿀지 결정 (PRD D-02) | **완료.** 2026-12-23 승인 |
| H-02 | PC와 안드로이드에서 최근 라이브 화면 녹화. 각각 색 기준용과 확인용으로 나눔. **7판 이상 이어진 줄, 연속 타이, 대로가 화면 끝까지 차서 밀리는 장면**이 들어 있어야 함 | P3 전 |
| H-03 | P0-T1.3 페이지로 실제 라이브 화면을 30분 공유해 검게 나오는지 확인. 안드로이드는 휴대폰 기본 화면 녹화로 먼저 확인 | P3 전 |
| H-04 | 안드로이드 10, 14, 최신 버전의 실제 기기 준비. 이 PC에는 JDK 26과 SDK 34가 있고, 앱을 만들려면 SDK 플랫폼 37과 빌드 도구 37을 더 받아야 함 | P4-T0.1, P4-S2-T2 |
| H-05 | Cloudflare 계정과 D1 생성, 로그인 메일 서비스(발송기는 Resend로 구현함)의 계정과 도메인 인증 | P5 배포 전 |
| H-06 | 국가별 법률 검토, 라이브 사이트 약관 확인, Google Play 정책 문의. 약관과 개인정보처리방침의 초안은 브라우저와 로그인을 전제로 썼으므로 안드로이드 앱에 맞는 문구도 함께 검토 | 지금 시작, P6 전 완료 |
| H-07 | 서비스명, 도메인, 출시 국가 결정 | P6 전 |
| H-08 | 누적 3,000판 분량의 확인용 녹화 | P6 전 |
| H-09 | 유사 서비스 3개 비교와 사용자 5명 인터뷰 (PRD 10장 미완료 항목) | P2 화면 확정 전 권장 |

## 실행 규칙

- **의존성이 단계 번호보다 우선한다.** P5는 P2까지만 끝나면 시작할 수 있다.
- **다른 단계의 태스크에 의존하면 그 단계가 `main`에 병합된 뒤 시작한다.** 단계마다 작업 폴더가 달라서 병합 전에는 앞 단계의 코드가 보이지 않는다.
- **P3-T0.1이 실패하면 P3와 P4를 시작하지 않는다.** 수동 기록판만 먼저 출시할지는 사용자가 정한다. 그렇게 정하면 P6-T1.5에서 P6-T1.2 의존성을 뺀다.
- **단계마다 작업 폴더 하나를 쓴다.** 같은 단계의 태스크끼리 코드를 이어 쓰기 때문이다. 병렬 태스크는 같은 파일을 고치지 않을 때만 동시에 실행한다.
- **P1부터는 테스트를 먼저 쓴다.** 실패를 확인한 뒤 구현한다. 테스트를 지우거나 기준을 낮춰 통과시키지 않는다.
- **`storage`가 `server` 또는 `synced`인 리소스만 서버 API를 만든다.** 나머지는 계산 모듈이나 기기 저장소다.
- 모든 태스크에 `07-coding-convention.md` 11장의 완료 기준을 함께 적용한다.

---

## Phase 0. 준비와 인식 검증

- **목표**: 저장소 뼈대와 공통 타입을 만들고, 샘플 영상으로 인식 가능성을 기록한다
- **통과 조건**: `npm run check` 통과. `docs/validation/p0-result.md` 작성

```mermaid
flowchart TD
  P0-T0.1["P0-T0.1 저장소 초기화"] --> P0-T0.2["P0-T0.2 빌드와 테스트 도구 설정"]
  P0-T0.2 --> P0-T0.3["P0-T0.3 패키지 경계와 라이선스 검사, CI"]
  P0-T0.2 --> P0-T0.4["P0-T0.4 서버 골격"]
  P0-T0.2 --> P0-T0.5["P0-T0.5 공통 타입 계약"]
  P0-T0.5 --> P0-T1.1["P0-T1.1 샘플 영상 정답 데이터"]
  P0-T1.1 --> P0-T1.2["P0-T1.2 시험 판독기와 결과 보고서"]
  P0-T0.2 --> P0-T1.3["P0-T1.3 PC 캡처 시험 페이지"]
```

### [x] P0-T0.1: 저장소 초기화
- **담당**: frontend-specialist
- **의존성**: 없음
- **파일**: `.gitignore`, `package.json`, `LICENSES/nine-road-baccarat-lab.txt`, `ATTRIBUTION.md`
- **스펙**: 첫 커밋 전에 `.gitignore`부터 만든다. `*.mp4`, `worktree/`, `.dev.vars`, `.env*`, `node_modules/`, `dist/`, `.wrangler/`를 제외한다. npm 작업 공간으로 `apps/web`, `packages/core`, `packages/vision`을 만들고 기준 저장소의 MIT 원문을 `LICENSES/`에 보관한다
- **근거**: TRD 2장, 3장
- **완료 조건**:
  - [x] `git status`에 `evolution-speed-baccarat.mp4`가 보이지 않음 (104MB이고 잔액과 닉네임이 찍혀 있음)
  - [x] `npm install`이 Node 24에서 성공
- **병렬**: 없음

### [x] P0-T0.2: 빌드와 테스트 도구 설정
- **담당**: frontend-specialist
- **의존성**: P0-T0.1
- **파일**: `tsconfig*.json`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`, `apps/web/`
- **스펙**: React 19, TypeScript 6, Vite 8 빈 앱과 Vitest, Playwright, axe, ESLint를 설정한다. `strict`와 `noUncheckedIndexedAccess`를 켜고 Vitest가 `*.test.ts(x)`와 `*.verify.ts`를 모두 읽게 한다
- **근거**: TRD 1장, 코딩 규칙 3장
- **완료 조건**:
  - [x] `npm run check`가 타입 검사, 린트, 테스트, 빌드를 모두 실행
  - [x] 빈 화면 E2E 1개 통과
- **병렬**: 없음

### [x] P0-T0.3: 패키지 경계와 라이선스 검사, CI
- **담당**: backend-specialist
- **의존성**: P0-T0.2
- **파일**: `scripts/check-architecture.mjs`, `scripts/check-licenses.mjs`, `.github/workflows/ci.yml`
- **스펙**: 기준 저장소의 `scripts/check-architecture.mjs`를 새 패키지 경계에 맞게 고친다. 의존성 라이선스 허용 목록 검사와 GitHub Actions를 추가한다
- **근거**: 코딩 규칙 2장, 9장
- **완료 조건**:
  - [x] `packages/core`에서 React를 가져오면 검사가 실패함을 확인
  - [x] GPL·LGPL 의존성을 넣으면 검사가 실패함을 확인
- **병렬**: P0-T0.4, P0-T0.5, P0-T1.3

### [x] P0-T0.4: 서버 골격
- **담당**: backend-specialist
- **의존성**: P0-T0.2
- **파일**: `wrangler.jsonc`, `functions/api/v1/health.ts`, `functions/tsconfig.json`, `tests/functions/health.test.ts`
- **스펙**: Pages Functions와 D1 로컬 실행 환경을 만든다. 기준 저장소의 `wrangler.jsonc`는 복사하지 않고 새로 쓴다
- **근거**: TRD 3장
- **완료 조건**:
  - [x] 원저작자의 Cloudflare 계정 ID, 프로젝트명, D1 ID가 저장소에 하나도 없음
  - [x] 로컬에서 `/api/v1/health`가 200을 반환
- **병렬**: P0-T0.3, P0-T0.5, P0-T1.3

### [x] P0-T0.5: 공통 타입 계약
- **담당**: backend-specialist
- **의존성**: P0-T0.2
- **파일**: `packages/core/src/types.ts`, `packages/vision/src/types.ts`
- **스펙**: `Round`, `Shoe`, `LedgerCommand`, `AskRoadResult`, `ScreenProfile`, `BoardSnapshot`, `CaptureState`를 정의한다. 명세에서 추가한 `Shoe.conflictOf`, `Shoe.deletedAt`, `ScreenProfile.readTarget`과 페어 점 위치를 포함한다
- **근거**: TRD 5장, 6.2, `specs/shared/types.yaml`, G-01, G-02, G-06
- **완료 조건**:
  - [x] `specs/domain/resources.yaml`의 모든 필드가 타입에 있음
- **병렬**: P0-T0.3, P0-T0.4, P0-T1.3

### [x] P0-T1.1: 샘플 영상 정답 데이터
- **담당**: test-specialist
- **의존성**: P0-T0.5
- **파일**: `fixtures/evolution-speed-mobile/shoe-01.json`
- **스펙**: `evolution-speed-baccarat.mp4`의 판별 결과를 JSON으로 만든다. 새로 끝난 34판은 **결과 배너**를 보고 적는다. 대로를 보고 적으면 대로 판독기를 검증할 수 없다. 영상 시작 전에 끝난 판은 `verified: false`로 구분한다
- **근거**: TRD 6.6의 1~2번
- **완료 조건**:
  - [x] 마지막 화면의 판 수와 B/P/T 횟수가 정답과 일치
  - [x] JSON에 잔액, 닉네임, 주소가 없음
- **병렬**: 없음

### [x] P0-T1.2: 시험 판독기와 결과 보고서
- **담당**: backend-specialist
- **의존성**: P0-T1.1
- **파일**: `scripts/p0/read-video.ts`, `docs/validation/p0-result.md`
- **스펙**: 영상 파일에서 대로와 구슬판을 읽어 정답과 비교하는 개발용 스크립트를 만들고 결과를 보고서로 남긴다. 보고서 맨 앞에 판정 값 네 개를 둔다. `d02`는 2026-12-23에 사용자가 승인했으므로 `approved`, 나머지 `pc_capture`, `android_capture`, `recent_footage`는 `pending`이다. 이 값은 사람이 확인한 뒤에만 바꾼다
- **근거**: TRD 6.6의 3번, G-01
- **완료 조건**:
  - [x] 구슬판과 대로의 결과를 따로 보고
  - [x] 색 기준을 맞춘 영상과 확인용 영상이 같다는 한계를 적음
  - [x] 영상에 나오지 않아 확인하지 못한 모양(꺾인 줄, 화면 밀림, 연속 타이)을 적음
- **병렬**: 없음

### [x] P0-T1.3: PC 캡처 시험 페이지
- **담당**: frontend-specialist
- **의존성**: P0-T0.2
- **파일**: `apps/web/capture-probe.html`, `apps/web/src/dev/`
- **스펙**: 화면을 공유받아 검은 화면 여부, 초당 처리 장수, 메모리를 30분 동안 기록하는 개발 전용 페이지를 만든다. 영상은 저장하지 않고 숫자만 보여 준다
- **근거**: TRD 6.4, 6.6의 4번
- **완료 조건**:
  - [x] 운영 빌드에 이 페이지가 포함되지 않음
  - [x] 화면을 숨긴 탭에서도 처리 장수를 기록
- **병렬**: P0-T0.3, P0-T0.4, P0-T0.5

---

## Phase 1. 로드 엔진과 問路

- **목표**: 화면 없이 동작하는 계산 모듈을 완성한다
- **통과 조건**: 무작위 6,000슈 검증과 실제 화면 4장면 검증 통과. `packages/core` 커버리지 줄 90%, 분기 85% 이상

```mermaid
flowchart TD
  P0-T0.3["P0-T0.3 패키지 경계와 라이선스 검사, CI"] --> P1-R1-T1["P1-R1-T1 로드 엔진 이식과 좌표 수정"]
  P0-T0.5["P0-T0.5 공통 타입 계약"] --> P1-R1-T1
  P1-R1-T1 --> P1-R2-T1["P1-R2-T1 問路 계산"]
  P0-T0.3 --> P1-R3-T1["P1-R3-T1 슈 기록 명령과 되돌리기"]
  P0-T0.5 --> P1-R3-T1
  P0-T0.3 --> P1-R4-T1["P1-R4-T1 집계 계산"]
  P0-T0.5 --> P1-R4-T1
  P0-T0.3 --> P1-R5-T1["P1-R5-T1 내보내기와 기록 형식 검증"]
  P0-T0.5 --> P1-R5-T1
  P1-R1-T1 --> P1-T1.1["P1-T1.1 로드 엔진 무작위 검증"]
  P1-R2-T1 --> P1-T1.1
```

### [x] P1-R1-T1: 로드 엔진 이식과 좌표 수정
- **담당**: backend-specialist
- **의존성**: P0-T0.3, P0-T0.5
- **리소스**: `roads` (derived)
- **필드**: beadPlate, bigRoad, eye, small, cockroach
- **파일**: `packages/core/src/roads.test.ts` → `packages/core/src/roads.ts`
- **스펙**: 기준 저장소의 `src/game/roads.ts`를 옮기고 입력 타입을 `RoadInput`으로 줄인다. 한 번 꺾인 줄은 끝까지 오른쪽으로 가도록 `layoutSequence`를 고친다
- **근거**: TRD 4.1, 4.2
- **완료 조건**:
  - [x] 옮긴 기존 로드 테스트 통과
  - [x] `B×8, P×8`의 마지막 칸이 `(4, 4)`. 수정 전 코드에서는 실패해야 함
  - [x] 두 판이 같은 칸에 놓이지 않음
- **Worktree**: `worktree/phase-1-core`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P1-R3-T1, P1-R4-T1, P1-R5-T1

### [x] P1-R2-T1: 問路 계산
- **담당**: backend-specialist
- **의존성**: P1-R1-T1
- **리소스**: `ask_road` (derived)
- **필드**: banker, player, previewCells
- **파일**: `packages/core/src/askRoad.test.ts` → `packages/core/src/askRoad.ts`
- **스펙**: `buildAskRoad`와 예상 칸 위치를 구하는 함수를 만든다. 색은 `deriveRoadSequence`, 위치는 가상 판을 넣은 `buildDerivedRoad`의 마지막 칸에서 얻는다
- **근거**: TRD 4.3, 4.4
- **완료 조건**:
  - [x] 표시 시작: 대안로 2열, 소로 3열, 갑충로 4열
  - [x] 뱅커와 플레이어의 색은 항상 반대이거나 둘 다 없음
  - [x] 타이를 추가해도 바뀌지 않음
- **Worktree**: `worktree/phase-1-core`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: 없음

### [x] P1-R3-T1: 슈 기록 명령과 되돌리기
- **담당**: backend-specialist
- **의존성**: P0-T0.3, P0-T0.5
- **리소스**: `rounds` (synced)
- **필드**: id, winner, playerPair, bankerPair, source, recordedAt
- **파일**: `packages/core/src/ledger.test.ts` → `packages/core/src/ledger.ts`
- **스펙**: `LedgerCommand` 6종을 순수 함수로 구현한다. 시각과 ID는 인자로 받는다. 되돌리기는 자동 추가와 전체 교체를 포함해 마지막 변경 하나를 취소하며 여러 번 할 수 있다
- **근거**: TRD 5장
- **완료 조건**:
  - [x] 명령을 임의로 100번 적용하고 모두 되돌리면 처음 상태와 같음
  - [x] 201번째 판은 거절
  - [x] 없는 `roundId`는 오류로 알림
- **Worktree**: `worktree/phase-1-core`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P1-R1-T1, P1-R4-T1, P1-R5-T1

### [x] P1-R4-T1: 집계 계산
- **담당**: backend-specialist
- **의존성**: P0-T0.3, P0-T0.5
- **리소스**: `shoe_stats` (derived)
- **필드**: roundCount, bankerCount, playerCount, tieCount, bankerPairCount, playerPairCount, recentRounds
- **파일**: `packages/core/src/stats.test.ts` → `packages/core/src/stats.ts`
- **스펙**: 판 수, B/P/T 횟수, 페어 횟수, 최근 6판을 구한다. 퍼센트는 만들지 않는다
- **근거**: `specs/domain/resources.yaml` shoe_stats
- **완료 조건**:
  - [x] 빈 슈에서 모두 0
- **Worktree**: `worktree/phase-1-core`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P1-R1-T1, P1-R3-T1, P1-R5-T1

### [x] P1-R5-T1: 내보내기와 기록 형식 검증
- **담당**: backend-specialist
- **의존성**: P0-T0.3, P0-T0.5
- **리소스**: `shoes` (synced)
- **필드**: id, title, status, rounds, startedAt, updatedAt, revision, schemaVersion, deletedAt, conflictOf
- **파일**: `packages/core/src/shoeFormat.test.ts` → `packages/core/src/shoeFormat.ts`
- **스펙**: CSV와 JSON 내보내기, 그리고 기기와 서버가 함께 쓰는 `rounds_json` 검증기를 만든다. `historyExport.ts`에서 필요한 부분만 옮긴다
- **근거**: TRD 8장, DB 설계 4장
- **완료 조건**:
  - [x] `=`, `+`, `-`, `@`로 시작하는 값 앞에 작은따옴표를 붙임
  - [x] JSON으로 내보낸 슈를 검증기가 그대로 통과시킴
  - [x] ID 중복, 200판 초과, 허용하지 않는 값은 거절
- **Worktree**: `worktree/phase-1-core`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P1-R1-T1, P1-R3-T1, P1-R4-T1

### [x] P1-T1.1: 로드 엔진 무작위 검증
- **담당**: test-specialist
- **의존성**: P1-R1-T1, P1-R2-T1
- **파일**: `packages/core/src/roads.property.test.ts`, `packages/core/src/testing/independentRoads.ts`
- **스펙**: 규칙 설명만 보고 따로 작성한 판정기와 비교한다. `roads.ts`의 함수를 가져다 쓰지 않는다. 시드를 고정하고 실패하면 시드와 판 순서를 출력한다
- **근거**: TRD 4.4, 코딩 규칙 8장
- **완료 조건**:
  - [x] 무작위 6,000슈에서 색과 問路가 모두 일치
  - [x] 샘플 영상 12, 22, 34, 43판째 問路가 화면과 일치
  - [x] 판정기에 일부러 오류를 넣으면 테스트가 실패함을 확인
- **Worktree**: `worktree/phase-1-core`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: 없음

---

## Phase 2. 수동 기록판

- **목표**: 로그인과 자동 인식 없이 쓸 수 있는 기록판을 3개 언어로 완성한다
- **통과 조건**: US-01, US-02, US-03, US-08 시나리오 통과

```mermaid
flowchart TD
  P1-R3-T1["P1-R3-T1 슈 기록 명령과 되돌리기"] --> P2-R1-T1["P2-R1-T1 슈 기기 저장"]
  P1-R5-T1["P1-R5-T1 내보내기와 기록 형식 검증"] --> P2-R1-T1
  P2-R1-T1 --> P2-R2-T1["P2-R2-T1 설정 저장"]
  P2-R1-T1 --> P2-R3-T1["P2-R3-T1 저장 상태와 기록 권한"]
  P0-T0.3["P0-T0.3 패키지 경계와 라이선스 검사, CI"] --> P2-R4-T1["P2-R4-T1 3개 언어 문구"]
  P2-R4-T1 --> P2-S0-T1["P2-S0-T1 공통 틀과 디자인 토큰"]
  P2-R2-T1 --> P2-S0-T1
  P2-S0-T1 --> P2-S0-T2["P2-S0-T2 로드 표시 컴포넌트"]
  P1-R1-T1["P1-R1-T1 로드 엔진 이식과 좌표 수정"] --> P2-S0-T2
  P1-R2-T1["P1-R2-T1 問路 계산"] --> P2-S0-T2
  P2-S0-T1 --> P2-S0-T3["P2-S0-T3 오프라인 실행"]
  P2-S0-T2 --> P2-S1-T1["P2-S1-T1 기록판 표시"]
  P2-R3-T1 --> P2-S1-T1
  P1-R4-T1["P1-R4-T1 집계 계산"] --> P2-S1-T1
  P2-S1-T1 --> P2-S1-T2["P2-S1-T2 기록판 입력과 수정"]
  P2-S1-T2 --> P2-S1-T3["P2-S1-T3 기록판 통합 테스트"]
  P2-R1-T1 --> P2-S1-T3
  P2-S1-T3 --> P2-S1-V["P2-S1-V 기록판 연결점 검증"]
  P2-S0-T2 --> P2-S3-T1["P2-S3-T1 슈 기록 화면"]
  P2-R1-T1 --> P2-S3-T1
  P1-R4-T1 --> P2-S3-T1
  P2-S3-T1 --> P2-S3-T2["P2-S3-T2 슈 기록 통합 테스트"]
  P2-S3-T2 --> P2-S3-V["P2-S3-V 슈 기록 연결점 검증"]
  P2-S4-T1["P2-S4-T1 슈 상세 화면"] --> P2-S3-V
  P2-S0-T2 --> P2-S4-T1
  P2-R1-T1 --> P2-S4-T1
  P1-R4-T1 --> P2-S4-T1
  P2-S4-T1 --> P2-S4-T2["P2-S4-T2 슈 상세 통합 테스트"]
  P2-S1-T2 --> P2-S4-T2
  P2-S4-T2 --> P2-S4-V["P2-S4-V 슈 상세 연결점 검증"]
  P2-S0-T1 --> P2-S5-T1["P2-S5-T1 설정 화면"]
  P2-R1-T1 --> P2-S5-T1
  P2-S5-T1 --> P2-S5-T2["P2-S5-T2 설정 통합 테스트"]
  P2-S1-T2 --> P2-S5-T2
  P2-S5-T2 --> P2-S5-V["P2-S5-V 설정 연결점 검증"]
  P2-S7-T1["P2-S7-T1 안내와 약관 화면"] --> P2-S5-V
  P2-S0-T2 --> P2-S7-T1
  P2-S7-T1 --> P2-S7-T2["P2-S7-T2 안내와 약관 통합 테스트"]
  P2-S0-T3 --> P2-S7-T2
  P2-S7-T2 --> P2-S7-V["P2-S7-V 안내와 약관 연결점 검증"]
```

### [x] P2-R1-T1: 슈 기기 저장
- **담당**: backend-specialist
- **의존성**: P1-R3-T1, P1-R5-T1
- **리소스**: `shoes` (synced)
- **필드**: id, title, status, rounds, startedAt, updatedAt, revision, schemaVersion, deletedAt, conflictOf
- **파일**: `apps/web/src/storage/shoeStore.test.ts` → `apps/web/src/storage/shoeStore.ts`
- **스펙**: IndexedDB에 `shoes`, `settings`, `calibrations`, `outbox`를 만든다. 슈 저장과 `outbox` 기록은 한 트랜잭션으로 처리한다. create, close, reopen, rename, hide, restore, purge를 제공한다
- **근거**: DB 설계 6장, G-05
- **완료 조건**:
  - [x] 저장 중 오류가 나면 `shoes`와 `outbox` 모두 바뀌지 않음
  - [x] reopen하면 기록 중이던 다른 슈가 닫힘
  - [x] 숨긴 슈는 되돌리기 시간이 끝난 뒤에만 `outbox`에 들어감
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P2-R4-T1

### [x] P2-R2-T1: 설정 저장
- **담당**: backend-specialist
- **의존성**: P2-R1-T1
- **리소스**: `settings` (local)
- **필드**: locale, markStyle, haptics, leftHanded, shortcutsEnabled, holdSound, onboardingAcceptedAt
- **파일**: `apps/web/src/storage/settingsStore.test.ts` → `apps/web/src/storage/settingsStore.ts`
- **스펙**: 설정 7종을 저장하고 기본값을 제공한다. 전체 내보내기와 기기 기록 삭제를 포함한다
- **근거**: `specs/domain/resources.yaml` settings
- **완료 조건**:
  - [x] 확인 요청 소리의 기본값은 꺼짐
  - [x] 기기 기록을 지워도 언어와 설정은 유지
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P2-R3-T1

### [x] P2-R3-T1: 저장 상태와 기록 권한
- **담당**: backend-specialist
- **의존성**: P2-R1-T1
- **리소스**: `device_status` (runtime)
- **필드**: saveState, isWriter, isOnline, canCapture, canFloat, platform
- **파일**: `apps/web/src/state/deviceStatus.test.ts` → `apps/web/src/state/deviceStatus.ts`
- **스펙**: 저장 중, 저장됨, 실패를 구분하고 Web Locks로 한 탭만 기록하게 한다. 화면 공유와 떠 있는 창 지원 여부, 연결 상태를 알려 준다. 기준 저장소의 `tableLease.ts`를 참고한다
- **근거**: TRD 5장, 사용자 플로우 9장
- **완료 조건**:
  - [x] 저장에 실패하면 "저장됨"이 되지 않음
  - [x] 다른 탭이 권한을 가져가면 기존 탭은 읽기 전용
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P2-R2-T1

### [x] P2-R4-T1: 3개 언어 문구
- **담당**: frontend-specialist
- **의존성**: P0-T0.3
- **파일**: `apps/web/src/i18n/dictionary.test.ts` → `apps/web/src/i18n/`
- **스펙**: `ko`, `en`, `zh-Hans` 사전 객체를 만든다. 빠진 번역은 타입 오류가 되게 한다. 중국어 글꼴은 중국어를 고를 때만 불러온다
- **근거**: TRD 10장, 디자인 시스템 3장, 8장
- **완료 조건**:
  - [x] 한 언어에서 키를 빼면 타입 검사가 실패
  - [x] 예측, 추천, 승률에 해당하는 표현이 고지문 밖에 있으면 테스트 실패
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P2-R1-T1

### [x] P2-S0-T1: 공통 틀과 디자인 토큰
- **담당**: frontend-specialist
- **의존성**: P2-R4-T1, P2-R2-T1
- **파일**: `apps/web/src/layout/AppShell.test.tsx` → `apps/web/src/layout/`, `apps/web/src/styles/tokens.css`
- **스펙**: 색, 글꼴, 간격 토큰과 라우터, 주 메뉴, 하단 고지, 되돌리기 알림, 저장 오류 알림을 만든다. 나중 단계 화면으로 가는 링크는 기능 표시값으로 숨긴다. 개발 전용 `/demo` 경로를 만든다
- **근거**: 디자인 시스템 2~4장, `specs/shared/components.yaml`
- **완료 조건**:
  - [x] 본문 대비 4.5:1 이상
  - [x] 휴대폰에서는 메뉴가 아래, 기록판에서만 위
  - [x] Tailwind를 쓰지 않고 토큰 변수만 사용
  - [x] 운영 빌드에 `/demo`가 없음
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/p2-s0-t1` (loading, empty, normal, error)
- **병렬**: 없음

### [x] P2-S0-T2: 로드 표시 컴포넌트
- **담당**: frontend-specialist
- **의존성**: P2-S0-T1, P1-R1-T1, P1-R2-T1
- **파일**: `apps/web/src/components/RoadBoard.test.tsx` → `apps/web/src/components/RoadBoard.tsx`, `AskRoadRows.tsx`
- **스펙**: `road_board`와 `ask_road_rows`를 만든다. 로드별 모양, 최신 열로 이동, 예상 칸 점멸, 화면 낭독기 요약을 포함한다
- **근거**: 디자인 시스템 5~7장, 9장
- **완료 조건**:
  - [x] 직접 옮긴 뒤에는 자동으로 이동하지 않고 "최신으로" 표시
  - [x] 값이 없는 問路는 회색 줄
  - [x] 동작 줄이기에서는 점멸 대신 점선
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/p2-s0-t2` (empty, 12판, 80판, 긴 꼬리)
- **병렬**: P2-S0-T3, P2-S5-T1

### [x] P2-S0-T3: 오프라인 실행
- **담당**: frontend-specialist
- **의존성**: P2-S0-T1
- **파일**: `tests/e2e/offline.spec.ts` → `apps/web/src/sw.ts`
- **스펙**: 서비스 워커로 앱과 약관 본문을 저장해 인터넷 없이도 열리게 한다. 새 버전은 기록 중에 강제로 적용하지 않는다
- **근거**: 사용자 플로우 9장
- **완료 조건**:
  - [x] 오프라인에서 기록하고 새로고침해도 기록 유지
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P2-S0-T2, P2-S5-T1

### [x] P2-S1-T1: 기록판 표시
- **담당**: frontend-specialist
- **의존성**: P2-S0-T2, P2-R3-T1, P1-R4-T1
- **화면**: S-01 기록판 (`/`)
- **컴포넌트**: status_bar, writer_banner, main_roads, derived_roads, ask_road_panel, stats
- **데이터 요구**: device_status, roads, ask_road, shoe_stats
- **파일**: `apps/web/src/screens/scoreboard/ScoreboardView.test.tsx` → `apps/web/src/screens/scoreboard/`
- **스펙**: 상태 줄, 읽기 전용 안내, 로드 5개, 問路, 집계를 배치한다. 휴대폰과 PC 배치를 모두 만든다
- **근거**: `specs/screens/scoreboard.yaml`
- **완료 조건**:
  - [x] 360×740px 첫 화면에 로드 5개와 問路가 모두 보임
  - [x] 첫 판 전에는 안내 문구 표시
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/scoreboard` (loading, empty, normal, 저장 실패, 읽기 전용)
- **병렬**: P2-S3-T1, P2-S4-T1, P2-S7-T1

### [x] P2-S1-T2: 기록판 입력과 수정
- **담당**: frontend-specialist
- **의존성**: P2-S1-T1
- **화면**: S-01 기록판 (`/`)
- **컴포넌트**: input_panel, action_bar
- **데이터 요구**: rounds, device_status
- **파일**: `apps/web/src/screens/scoreboard/InputPanel.test.tsx` → `apps/web/src/screens/scoreboard/`, `apps/web/src/dialogs/`
- **스펙**: 결과 버튼, 페어 토글, 되돌리기, 단축키, 새 슈와 대화상자 M-01, M-02, M-03을 만든다
- **근거**: `specs/screens/scoreboard.yaml`, `specs/shared/components.yaml` dialogs
- **완료 조건**:
  - [x] 연속으로 빠르게 10번 눌러도 10판 모두 기록
  - [x] 글을 입력하는 칸에서는 단축키가 동작하지 않음
  - [x] M-01 연령 기준은 임시값이며 출시 전 확정 표시를 남김
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/scoreboard` (페어 켜짐, 왼손 배치)
- **병렬**: P2-S3-T2, P2-S7-T2

### [x] P2-S1-T3: 기록판 통합 테스트
- **담당**: test-specialist
- **의존성**: P2-S1-T2, P2-R1-T1
- **화면**: S-01 기록판 (`/`)
- **파일**: `tests/e2e/scoreboard.spec.ts`
- **시나리오**: `specs/screens/scoreboard.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 한 번 눌러 기록 (US-01)
  - [x] 問路가 실제 카지노 화면과 같음 (US-03)
  - [x] 지난 판 수정 (US-02)
  - [x] 저장 실패를 숨기지 않음 (US-01)
- **완료 조건**:
  - [x] 80판이 있는 슈에서 입력 후 100ms 안에 갱신
  - [x] axe 위반 0건
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S3-V, P2-S4-T2, P2-S5-T2, P2-S7-V

### [x] P2-S1-V: 기록판 연결점 검증
- **담당**: test-specialist
- **의존성**: P2-S1-T3
- **화면**: S-01 기록판 (`/`)
- **파일**: `tests/integration/scoreboard.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `shoes`.[id, title, status, startedAt] 존재
  - [x] Field Coverage: `rounds`.[id, winner, playerPair, bankerPair, source, recordedAt] 존재
  - [x] Field Coverage: `roads`.[beadPlate, bigRoad, eye, small, cockroach] 존재
  - [x] Field Coverage: `ask_road`.[banker, player, previewCells] 존재
  - [x] Field Coverage: `shoe_stats`.[roundCount, bankerCount, playerCount, tieCount, bankerPairCount, playerPairCount] 존재
  - [x] Field Coverage: `device_status`.[saveState, isWriter, canCapture, canFloat, platform] 존재
  - [x] Field Coverage: `settings`.[markStyle, haptics, leftHanded, shortcutsEnabled, holdSound, onboardingAcceptedAt] 존재
  - [x] Navigation: `action_bar` → `/capture` 버튼은 P3 전까지 숨김
  - [x] Navigation: `action_bar` → 떠 있는 창 버튼은 P3 전까지 숨김
  - [x] Navigation: `main_nav` → `/shoes` 이동
  - [x] Navigation: `main_nav` → `/settings` 이동
  - [x] 대화상자: `first_visit`, `edit_round`, `new_shoe` 열기와 닫기
  - [x] 공통 컴포넌트: `main_nav`, `legal_footer`, `road_board`, `ask_road_rows`, `result_buttons`, `save_error`, `undo_toast` 표시
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S4-V, P2-S5-V

### [x] P2-S3-T1: 슈 기록 화면
- **담당**: frontend-specialist
- **의존성**: P2-S0-T2, P2-R1-T1, P1-R4-T1
- **화면**: S-03 슈 기록 (`/shoes`)
- **컴포넌트**: date_filter, shoe_list, shoe_row
- **데이터 요구**: shoes
- **파일**: `apps/web/src/screens/shoes/ShoeListScreen.test.tsx` → `apps/web/src/screens/shoes/`
- **스펙**: 날짜 필터, 슈 목록, 삭제와 되돌리기를 만든다. 작은 대로를 줄마다 표시한다
- **근거**: `specs/screens/shoe-list.yaml`
- **완료 조건**:
  - [x] 슈 300개에서도 보이는 줄만 그림
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/shoe-list` (loading, empty, normal, error)
- **병렬**: P2-S1-T1, P2-S4-T1, P2-S7-T1

### [x] P2-S3-T2: 슈 기록 통합 테스트
- **담당**: test-specialist
- **의존성**: P2-S3-T1
- **화면**: S-03 슈 기록 (`/shoes`)
- **파일**: `tests/e2e/shoe-list.spec.ts`
- **시나리오**: `specs/screens/shoe-list.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 지난 슈 찾기 (US-08)
  - [x] 삭제와 되돌리기 (US-08)
  - [x] 기록 없음 (US-08)
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-T2, P2-S7-T2

### [x] P2-S3-V: 슈 기록 연결점 검증
- **담당**: test-specialist
- **의존성**: P2-S3-T2, P2-S4-T1
- **화면**: S-03 슈 기록 (`/shoes`)
- **파일**: `tests/integration/shoe-list.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `shoes`.[id, title, status, startedAt, updatedAt, deletedAt, conflictOf] 존재
  - [x] Field Coverage: `shoe_stats`.[roundCount, bankerCount, playerCount, tieCount] 존재
  - [x] Field Coverage: `roads`.[bigRoad] 존재
  - [x] Navigation: `shoe_row` → `/shoes/:shoeId` 이동
  - [x] Navigation: `shoe_list` → `/` 이동
  - [x] 공통 컴포넌트: `main_nav`, `legal_footer`, `save_error`, `undo_toast` 표시
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-T3, P2-S4-T2, P2-S5-T2, P2-S7-V

### [x] P2-S4-T1: 슈 상세 화면
- **담당**: frontend-specialist
- **의존성**: P2-S0-T2, P2-R1-T1, P1-R4-T1
- **화면**: S-04 슈 상세 (`/shoes/:shoeId`)
- **컴포넌트**: shoe_header, replay_roads, replay_slider, replay_ask_road, round_table, shoe_actions
- **데이터 요구**: shoes, roads, rounds, ask_road
- **파일**: `apps/web/src/screens/shoes/ShoeDetailScreen.test.tsx` → `apps/web/src/screens/shoes/`
- **스펙**: 되짚기 슬라이더, 읽기 전용 로드, 판별 목록, 이름 변경, 내보내기, 이어서 기록, 삭제를 만든다
- **근거**: `specs/screens/shoe-detail.yaml`, G-05
- **완료 조건**:
  - [x] 슬라이더를 움직여도 저장된 기록이 바뀌지 않음
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/shoe-detail` (loading, normal, 없는 슈)
- **병렬**: P2-S1-T1, P2-S3-T1, P2-S7-T1

### [x] P2-S4-T2: 슈 상세 통합 테스트
- **담당**: test-specialist
- **의존성**: P2-S4-T1, P2-S1-T2
- **화면**: S-04 슈 상세 (`/shoes/:shoeId`)
- **파일**: `tests/e2e/shoe-detail.spec.ts`
- **시나리오**: `specs/screens/shoe-detail.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 지난 시점 되짚기 (US-08)
  - [x] 내보내기 (US-08)
  - [x] 이어서 기록 (US-08)
  - [x] 없는 슈 (US-08)
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-T3, P2-S3-V, P2-S5-T2, P2-S7-V

### [x] P2-S4-V: 슈 상세 연결점 검증
- **담당**: test-specialist
- **의존성**: P2-S4-T2
- **화면**: S-04 슈 상세 (`/shoes/:shoeId`)
- **파일**: `tests/integration/shoe-detail.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `shoes`.[id, title, status, startedAt, updatedAt, conflictOf] 존재
  - [x] Field Coverage: `rounds`.[id, winner, playerPair, bankerPair, source, recordedAt] 존재
  - [x] Field Coverage: `roads`.[beadPlate, bigRoad, eye, small, cockroach] 존재
  - [x] Field Coverage: `ask_road`.[banker, player, previewCells] 존재
  - [x] Field Coverage: `shoe_stats`.[roundCount, bankerCount, playerCount, tieCount, bankerPairCount, playerPairCount] 존재
  - [x] Navigation: `shoe_actions` → `/` 이동
  - [x] Navigation: `shoe_actions` → `/shoes` 이동
  - [x] 공통 컴포넌트: `main_nav`, `legal_footer`, `road_board`, `ask_road_rows`, `save_error`, `undo_toast` 표시
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-V, P2-S5-V

### [x] P2-S5-T1: 설정 화면
- **담당**: frontend-specialist
- **의존성**: P2-S0-T1, P2-R1-T1
- **화면**: S-05 설정 (`/settings`)
- **컴포넌트**: language_section, input_section, data_section, link_list
- **데이터 요구**: settings, shoes
- **파일**: `apps/web/src/screens/settings/SettingsScreen.test.tsx` → `apps/web/src/screens/settings/`
- **스펙**: 언어와 표시 문자, 입력, 데이터, 링크 영역을 만든다. 자동 인식 영역은 P3-S5-T1에서 추가한다
- **근거**: `specs/screens/settings.yaml`
- **완료 조건**:
  - [x] 기기 기록 삭제 전에 슈 수와 되돌릴 수 없음을 표시
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/settings` (normal, 진동 없는 기기)
- **병렬**: P2-S0-T2, P2-S0-T3

### [x] P2-S5-T2: 설정 통합 테스트
- **담당**: test-specialist
- **의존성**: P2-S5-T1, P2-S1-T2
- **화면**: S-05 설정 (`/settings`)
- **파일**: `tests/e2e/settings.spec.ts`
- **시나리오**: `specs/screens/settings.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 언어 바꾸기 (COMMON)
  - [x] 표시 문자는 언어와 별개 (COMMON)
  - [x] 전체 내보내기 (US-08)
  - [x] 기기 기록 삭제 (COMMON)
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-T3, P2-S3-V, P2-S4-T2, P2-S7-V

### [x] P2-S5-V: 설정 연결점 검증
- **담당**: test-specialist
- **의존성**: P2-S5-T2, P2-S7-T1
- **화면**: S-05 설정 (`/settings`)
- **파일**: `tests/integration/settings.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `settings`.[locale, markStyle, haptics, leftHanded, shortcutsEnabled, holdSound] 존재
  - [x] Field Coverage: `shoes`.[id] 존재
  - [x] Field Coverage: `device_status`.[platform] 존재
  - [x] Navigation: `main_nav` → `/` 이동
  - [x] Navigation: `link_list` → `/account` 버튼은 P5 전까지 숨김
  - [x] Navigation: `link_list` → `/about` 이동
  - [x] Navigation: `link_list` → `/terms` 이동
  - [x] Navigation: `link_list` → `/privacy` 이동
  - [x] 공통 컴포넌트: `main_nav`, `legal_footer` 표시
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-V, P2-S4-V

### [x] P2-S7-T1: 안내와 약관 화면
- **담당**: frontend-specialist
- **의존성**: P2-S0-T2
- **화면**: S-07 안내와 약관 (`/about`)
- **컴포넌트**: doc_tabs, road_guide, tool_notice, legal_text, open_source, back_button
- **데이터 요구**: settings
- **파일**: `apps/web/src/screens/about/AboutScreen.test.tsx` → `apps/web/src/screens/about/`
- **스펙**: 읽는 법, 예측하지 않는다는 고지, 약관 틀, 오픈소스 고지를 만든다. 약관 본문은 "검토 전 초안"으로 표시하고 P6에서 바꾼다
- **근거**: `specs/screens/about.yaml`, TRD 3장
- **완료 조건**:
  - [x] 기준 저장소의 MIT 원문과 글꼴 라이선스 표시
  - [x] 중국점의 색이 뱅커와 플레이어가 아니라는 설명 포함
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/about` (normal)
- **병렬**: P2-S1-T1, P2-S3-T1, P2-S4-T1

### [x] P2-S7-T2: 안내와 약관 통합 테스트
- **담당**: test-specialist
- **의존성**: P2-S7-T1, P2-S0-T3
- **화면**: S-07 안내와 약관 (`/about`)
- **파일**: `tests/e2e/about.spec.ts`
- **시나리오**: `specs/screens/about.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 바로 접속 (COMMON)
  - [x] 필수 고지 (COMMON)
  - [x] 오프라인 (COMMON)
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-T2, P2-S3-T2

### [x] P2-S7-V: 안내와 약관 연결점 검증
- **담당**: test-specialist
- **의존성**: P2-S7-T2
- **화면**: S-07 안내와 약관 (`/about`)
- **파일**: `tests/integration/about.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `settings`.[locale] 존재
  - [x] Navigation: `doc_tabs` → `/about` 이동
  - [x] Navigation: `doc_tabs` → `/terms` 이동
  - [x] Navigation: `doc_tabs` → `/privacy` 이동
  - [x] Navigation: `back_button` → `/` 이동
  - [x] 공통 컴포넌트: `main_nav`, `legal_footer` 표시
- **Worktree**: `worktree/phase-2-manual`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P2-S1-T3, P2-S3-V, P2-S4-T2, P2-S5-T2

---

## Phase 3. PC 자동 인식과 떠 있는 창

- **목표**: PC 화면을 읽어 자동으로 기록한다
- **통과 조건**: US-04~07 시나리오 통과. 확인용 녹화에서 자동 기록 오류 0건
- **주의**: 대로를 읽고 집계와 중국점으로 검산한다 (PRD D-02). 샘플 영상에 나오지 않은 모양은 P3-T0.2에서 새 녹화로 먼저 확인한다.

```mermaid
flowchart TD
  P0-T1.2["P0-T1.2 시험 판독기와 결과 보고서"] --> P3-T0.1["P3-T0.1 P3 시작 조건 확인"]
  P0-T1.3["P0-T1.3 PC 캡처 시험 페이지"] --> P3-T0.1
  P3-T0.1 --> P3-T0.2["P3-T0.2 새 녹화로 인식 설계 확인"]
  P3-T0.2 --> P3-R1-T1["P3-R1-T1 화면 프로필과 칸 판독"]
  P3-R1-T1 --> P3-R1-T2["P3-R1-T2 대로에서 판 순서 복원"]
  P1-R1-T1["P1-R1-T1 로드 엔진 이식과 좌표 수정"] --> P3-R1-T2
  P3-R1-T2 --> P3-R1-T3["P3-R1-T3 집계와 중국점으로 검산"]
  P1-R2-T1["P1-R2-T1 問路 계산"] --> P3-R1-T3
  P1-R4-T1["P1-R4-T1 집계 계산"] --> P3-R1-T3
  P3-R1-T3 --> P3-R1-T4["P3-R1-T4 안정화와 대조"]
  P1-R3-T1["P1-R3-T1 슈 기록 명령과 되돌리기"] --> P3-R1-T4
  P3-R1-T4 --> P3-R1-T5["P3-R1-T5 인식 회귀 시험"]
  P3-R1-T4 --> P3-R2-T1["P3-R2-T1 PC 화면 공유와 자동 인식 상태"]
  P2-R3-T1["P2-R3-T1 저장 상태와 기록 권한"] --> P3-R2-T1
  P3-T0.2 --> P3-R3-T1["P3-R3-T1 화면 영역 저장"]
  P2-R1-T1["P2-R1-T1 슈 기기 저장"] --> P3-R3-T1
  P3-R1-T1 --> P3-R4-T1["P3-R4-T1 화면 프로필 원격 끄기"]
  P3-R2-T1 --> P3-S2-T1["P3-S2-T1 화면 연결 1단계"]
  P3-R4-T1 --> P3-S2-T1
  P2-S0-T1["P2-S0-T1 공통 틀과 디자인 토큰"] --> P3-S2-T1
  P3-S2-T1 --> P3-S2-T2["P3-S2-T2 영역 맞추기와 결과 확인"]
  P3-R3-T1 --> P3-S2-T2
  P3-S2-T2 --> P3-S2-T3["P3-S2-T3 화면 연결 통합 테스트"]
  P3-R1-T5 --> P3-S2-T3
  P3-S2-T3 --> P3-S2-V["P3-S2-V 화면 연결 연결점 검증"]
  P3-R2-T1 --> P3-S1-T1["P3-S1-T1 기록판에 자동 인식 연결"]
  P2-S1-T2["P2-S1-T2 기록판 입력과 수정"] --> P3-S1-T1
  P3-S1-T1 --> P3-S1-T2["P3-S1-T2 기록판 자동 인식 통합 테스트"]
  P3-S1-T2 --> P3-S1-V["P3-S1-V 기록판 자동 인식 연결점 검증"]
  P3-S2-T1 --> P3-S1-V
  P3-S8-T1["P3-S8-T1 PC 떠 있는 창"] --> P3-S1-V
  P3-R3-T1 --> P3-S5-T1["P3-S5-T1 설정에 자동 인식 영역 추가"]
  P2-S5-T1["P2-S5-T1 설정 화면"] --> P3-S5-T1
  P3-S1-T1 --> P3-S8-T1
  P2-S0-T2["P2-S0-T2 로드 표시 컴포넌트"] --> P3-S8-T1
  P3-S8-T1 --> P3-S8-T2["P3-S8-T2 떠 있는 창 통합 테스트"]
  P3-S8-T2 --> P3-S8-V["P3-S8-V 떠 있는 창 연결점 검증"]
```

### [ ] P3-T0.1: P3 시작 조건 확인
- **담당**: test-specialist
- **의존성**: P0-T1.2, P0-T1.3
- **파일**: `scripts/check-p0-gate.test.mjs` → `scripts/check-p0-gate.mjs`
- **스펙**: `docs/validation/p0-result.md`의 네 값을 검사하는 스크립트를 만들고 실행한다. 하나라도 `pass` 또는 `approved`가 아니면 **실패로 보고하고 멈춘다.** 에이전트가 값을 대신 바꾸지 않는다
- **근거**: PRD 9장
- **완료 조건**:
  - [ ] `d02: approved`, `pc_capture: pass`, `android_capture: pass`, `recent_footage: pass`
- **진행**: 스크립트를 만들어 2026-12-23에 실행했고 **실패했다.** `d02`만 충족. 사용자가 남은 태스크를 이어서 구현해 달라고 해서, 녹화와 실제 화면이 필요 없는 부분을 먼저 만들었다. 관문 값은 그대로 두었고, 통과하기 전에는 `scripts/release-guard.mjs`가 운영 배포를 막는다. 실제 화면이 검게 잡히면 아래 구현은 쓰지 못할 수 있다
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: 없음

### [ ] P3-T0.2: 새 녹화로 인식 설계 확인
- **담당**: backend-specialist
- **의존성**: P3-T0.1
- **파일**: `docs/planning/02-trd.md`, `specs/screens/index.yaml`
- **스펙**: TRD 6.3에서 가설로 남긴 항목을 새 녹화로 확인하고 문서를 고친다. 꺾인 줄의 배치, 화면이 밀리는 단위, 연속 타이와 첫 결과 전 타이의 표시, 타이 판의 페어 표시를 확인한다
- **근거**: TRD 6.3, G-01, G-06
- **완료 조건**:
  - [ ] 가설마다 확인한 녹화와 결과를 적음. 녹화에 나오지 않은 항목은 가설로 남김
  - [x] 꺾인 줄을 확인하지 못한 화면은 `tailRule: unverified`로 두고 정식 지원으로 올리지 않음
  - [ ] 규칙이 바뀌면 아래 P3-R1 태스크도 고침
- **진행**: 새 녹화가 없어 가설을 확인하지 못했다(H-02). 가설 목록은 TRD 6.3과 `docs/validation/p3-recognition.md`의 "확인하지 못한 것"에 있다. 아래 태스크는 가설대로 먼저 만들었으므로, 녹화에서 다르면 다시 고친다
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (문서 또는 뼈대)
- **병렬**: 없음

### [x] P3-R1-T1: 화면 프로필과 칸 판독
- **담당**: backend-specialist
- **의존성**: P3-T0.2
- **리소스**: `screen_profiles` (local)
- **필드**: id, name, status, readTarget, columns, enabled
- **파일**: `packages/vision/src/readCells.test.ts` → `packages/vision/src/readCells.ts`, `profiles/`
- **스펙**: 영역을 칸으로 나누고 빈칸, 뱅커, 플레이어, 타이, 페어와 신뢰도를 구한다. 색 기준, 열 수, 페어 점 위치는 프로필에서 읽는다
- **근거**: TRD 6.2, G-06
- **완료 조건**:
  - [x] CI에서는 합성한 로드 그림으로, 로컬에서는 실제 영상으로 시험
  - [x] 어둡게 바뀐 화면과 가려진 화면을 낮은 신뢰도로 판정
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P3-R3-T1

### [x] P3-R1-T2: 대로에서 판 순서 복원
- **담당**: backend-specialist
- **의존성**: P3-R1-T1, P1-R1-T1
- **파일**: `packages/vision/src/decodeBigRoad.test.ts` → `packages/vision/src/decodeBigRoad.ts`
- **스펙**: 처음 연결할 때 쓸 순서 복원 함수를 만든다. 읽은 대로에 맞는 순서를 **모두** 구하고, 꺾인 줄과 타이 표시를 처리한다. 후보를 추려 하나로 만드는 일은 P3-R1-T3이 한다
- **근거**: TRD 6.3의 처음 연결
- **완료 조건**:
  - [x] 무작위 6,000슈를 `buildBigRoad`로 그린 뒤 되돌리면 원래 순서가 항상 후보에 있음
  - [x] `B×8 P×1 B×5`와 `B×7 P×1 B×6`은 그림이 같으므로 후보 2개를 돌려줌
  - [x] 왼쪽 열이 밀려난 화면은 복원하지 않고 실패로 돌려줌
  - [x] 샘플 영상 정답과 일치
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P3-R4-T1, P3-S5-T1

### [x] P3-R1-T3: 집계와 중국점으로 검산
- **담당**: backend-specialist
- **의존성**: P3-R1-T2, P1-R2-T1, P1-R4-T1
- **파일**: `packages/vision/src/crossCheck.test.ts` → `packages/vision/src/crossCheck.ts`
- **스펙**: 화면의 판 수, B/P/T 횟수, 중국점 3개를 읽어 후보와 비교한다. 問路가 보이면 마지막에 함께 확인한다. 후보가 하나로 정해지지 않으면 남은 후보를 모두 돌려준다
- **근거**: TRD 6.2, 6.3
- **완료 조건**:
  - [x] 복원한 기록에서 임의의 한 판을 바꾸면 검산이 잡아내는 비율을 보고
  - [x] 타이가 없고 화면이 밀리지 않은 무작위 6,000슈에서 중국점 3개를 함께 보면 처음 연결의 후보가 하나로 정해짐. 타이가 있으면 가능한 후보를 모두 보여 주고, 그 비율을 보고
  - [x] 검산 표시가 없는 화면에서는 "검산 못 함"으로 구분
- **진행**: 검산이 잡아내는 비율과 후보가 하나로 정해지는 비율은 `docs/validation/p3-recognition.md`에 적었다
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: 없음

### [x] P3-R1-T4: 안정화와 대조
- **담당**: backend-specialist
- **의존성**: P3-R1-T3, P1-R3-T1
- **파일**: `packages/vision/src/reconcile.test.ts` → `packages/vision/src/reconcile.ts`
- **스펙**: 연속 프레임 확인과 대조 규칙표를 구현한다. 그림을 거꾸로 풀지 않고, 기록 뒤에 0~3판을 붙인 후보를 그려 화면과 비교한다. 결과는 유지, 추가, 대기, 확인 요청 중 하나다. 자동 기록한 판은 다음 화면에서 다시 읽어 확인한다
- **근거**: TRD 6.3
- **완료 조건**:
  - [x] 규칙표의 모든 행에 테스트가 있음
  - [x] 판 수가 줄어든 화면에서는 기록을 바꾸지 않음
  - [x] 무작위 누락 시험에서 칸 오류율 0%일 때 잘못 기록된 판 0
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: 없음

### [ ] P3-R1-T5: 인식 회귀 시험
- **담당**: test-specialist
- **의존성**: P3-R1-T4
- **파일**: `packages/vision/src/regression.test.ts`, `scripts/vision-report.ts`
- **스펙**: 영상 파일로 전체 인식 과정을 돌려 정답과 비교하는 명령을 만든다. 화질 저하, 크기 변경, 알림 겹침을 넣어 다시 시험한다
- **근거**: TRD 6.6의 6번, 11장
- **완료 조건**:
  - [x] 오류율과 확인 요청 비율을 화면별로 출력
  - [ ] 색 기준을 맞춘 영상과 확인용 영상을 나눔
  - [x] 영상이 없는 CI에서는 건너뛰었다고 표시
- **진행**: 영상을 나눠 읽는 명령과 시험은 만들었다. 확인용 영상이 0개라 나눈 것이 없고 정확도를 말할 수 없다(H-02)
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P3-R2-T1

### [x] P3-R2-T1: PC 화면 공유와 자동 인식 상태
- **담당**: frontend-specialist
- **의존성**: P3-R1-T4, P2-R3-T1
- **리소스**: `capture_session` (runtime)
- **필드**: state, holdReason, lostReason, profileId, preview, isBlack, board, candidates, minConfidence, diff, relation, lastSeenAt
- **파일**: `apps/web/src/capture/captureSession.test.ts` → `apps/web/src/capture/`
- **스펙**: `getDisplayMedia`로 받은 화면을 Worker에서 인식한다. 상태 6개의 전환을 구현하고, 앞 프레임을 처리하는 중이면 새 프레임은 버린다
- **근거**: TRD 6.4, 사용자 플로우 5장, 코딩 규칙 6장
- **완료 조건**:
  - [x] 공유를 끝내면 연결 끊김으로 바뀌고 트랙이 해제됨
  - [x] 프레임이 저장소, 로그, 오류 보고에 남지 않음
  - [x] 30분 실행 뒤 메모리가 계속 늘지 않음
- **진행**: 그린 로드 판을 크로미움의 진짜 탭 공유로 35분 돌려 확인했다. 실제 라이브 화면으로 30분은 사람이 할 일이다(H-03)
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P3-R1-T5

### [x] P3-R3-T1: 화면 영역 저장
- **담당**: backend-specialist
- **의존성**: P3-T0.2, P2-R1-T1
- **리소스**: `calibrations` (local)
- **필드**: id, profileId, region, sourceSize, savedAt
- **파일**: `apps/web/src/storage/calibrationStore.test.ts` → `apps/web/src/storage/calibrationStore.ts`
- **스펙**: 맞춘 로드 판 영역을 화면 크기에 대한 비율로 저장한다. 영역은 하나이고, 그 안의 대로와 집계 위치는 화면 프로필이 정한다
- **근거**: DB 설계 6장, G-01
- **완료 조건**:
  - [x] 창 크기가 바뀌어도 같은 위치를 가리킴
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P3-R1-T1

### [x] P3-R4-T1: 화면 프로필 원격 끄기
- **담당**: backend-specialist
- **의존성**: P3-R1-T1
- **리소스**: `screen_profiles` (local)
- **필드**: id, name, status, readTarget, columns, enabled
- **파일**: `apps/web/src/capture/profileFlags.test.ts` → `apps/web/src/capture/profileFlags.ts`, `apps/web/public/config/profiles.json`
- **스펙**: 배포된 정적 파일 `config/profiles.json`을 읽어 문제가 생긴 프로필을 끈다. 별도 API는 만들지 않는다. 파일을 못 읽으면 앱에 포함된 값을 쓴다
- **근거**: TRD 11장, G-03
- **완료 조건**:
  - [x] 끈 프로필은 연결 화면에서 이유를 안내
  - [x] 실행 중에 꺼지면 자동 기록을 멈추고 수동 입력으로 전환
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P3-R1-T2, P3-S5-T1

### [x] P3-S2-T1: 화면 연결 1단계
- **담당**: frontend-specialist
- **의존성**: P3-R2-T1, P3-R4-T1, P2-S0-T1
- **화면**: S-02 화면 연결 (`/capture`)
- **컴포넌트**: step_indicator, screen_picker, unsupported_notice, profile_select
- **데이터 요구**: capture_session, device_status, screen_profiles
- **파일**: `apps/web/src/screens/capture/ScreenPicker.test.tsx` → `apps/web/src/screens/capture/`
- **스펙**: 단계 표시, 화면 선택, 미지원 안내, 프로필 선택을 만든다
- **근거**: `specs/screens/capture.yaml`
- **완료 조건**:
  - [x] 미지원 브라우저에서는 시작 버튼 대신 지원 브라우저 안내
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/capture` (선택 전, 검은 화면, 미지원, 꺼진 프로필)
- **병렬**: P3-S1-T1

### [x] P3-S2-T2: 영역 맞추기와 결과 확인
- **담당**: frontend-specialist
- **의존성**: P3-S2-T1, P3-R3-T1
- **화면**: S-02 화면 연결 (`/capture`)
- **컴포넌트**: region_editor, board_review, start_panel
- **데이터 요구**: calibrations, capture_session, shoes
- **파일**: `apps/web/src/screens/capture/RegionEditor.test.tsx` → `apps/web/src/screens/capture/`
- **스펙**: 네 모서리 조정, 읽은 결과 겹쳐 보기와 수정, 현재 슈와의 관계에 따른 시작 선택을 만든다
- **근거**: `specs/screens/capture.yaml`
- **완료 조건**:
  - [x] 방향키 1px, Shift+방향키 10px 이동
  - [x] 손잡이 44×44px 이상
  - [x] 확인 전에는 기록이 바뀌지 않음
  - [x] 순서 후보가 둘 이상이면 고르기 전에는 시작할 수 없음
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/capture` (맞추는 중, 낮은 신뢰도, 순서 후보 2개, 현재 슈와 다름)
- **병렬**: P3-S1-T2, P3-S8-T1

### [x] P3-S2-T3: 화면 연결 통합 테스트
- **담당**: test-specialist
- **의존성**: P3-S2-T2, P3-R1-T5
- **화면**: S-02 화면 연결 (`/capture`)
- **파일**: `tests/e2e/capture.spec.ts`
- **시나리오**: `specs/screens/capture.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 처음 연결 (US-04)
  - [x] 슈 중간에 연결 (US-05)
  - [x] 현재 슈와 다른 화면 (US-05)
  - [x] 검은 화면 (US-04)
  - [x] 두 번째 연결은 짧게 (US-04)
- **완료 조건**:
  - [x] 시험 영상을 화면 공유 대신 넣어 실행
- **진행**: 그린 로드 판의 영상을 화면 공유 대신 넣는다. 샘플 영상을 화면으로 틀어 14판을 읽고 이어진 3판을 기록한 것은 따로 한 번 확인했다. 실제 화면 선택 창은 자동으로 시험하지 못한다
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P3-S1-V, P3-S8-T2

### [x] P3-S2-V: 화면 연결 연결점 검증
- **담당**: test-specialist
- **의존성**: P3-S2-T3
- **화면**: S-02 화면 연결 (`/capture`)
- **파일**: `tests/integration/capture.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `capture_session`.[state, profileId, preview, isBlack, board, candidates, minConfidence, relation] 존재
  - [x] Field Coverage: `screen_profiles`.[id, name, status, readTarget, columns, enabled] 존재
  - [x] Field Coverage: `calibrations`.[id, profileId, region, sourceSize] 존재
  - [x] Field Coverage: `device_status`.[canCapture, platform] 존재
  - [x] Field Coverage: `shoes`.[id, rounds] 존재
  - [x] Navigation: `start_panel` → `/` 이동
  - [x] Navigation: `unsupported_notice` → `/` 이동
  - [x] Navigation: `screen_picker` → `/` 이동
  - [x] 공통 컴포넌트: `legal_footer` 표시
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P3-S8-V

### [x] P3-S1-T1: 기록판에 자동 인식 연결
- **담당**: frontend-specialist
- **의존성**: P3-R2-T1, P2-S1-T2
- **화면**: S-01 기록판 (`/`)
- **컴포넌트**: capture_status, hold_panel
- **데이터 요구**: capture_session
- **파일**: `apps/web/src/screens/scoreboard/HoldPanel.test.tsx` → `apps/web/src/screens/scoreboard/`
- **스펙**: 자동 인식 상태, 확인 요청 패널, 새 슈 자동 시작과 되돌리기 알림을 추가하고 숨겨 둔 시작 버튼을 켠다
- **근거**: `specs/screens/scoreboard.yaml`, 사용자 플로우 6~7장, G-04
- **완료 조건**:
  - [x] 확인 요청의 네 가지 선택을 모두 되돌릴 수 있음
  - [x] 자동 인식 중에도 수동 입력 가능
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/scoreboard` (자동 기록 중, 확인 필요, 연결 끊김)
- **병렬**: P3-S2-T1

### [x] P3-S1-T2: 기록판 자동 인식 통합 테스트
- **담당**: test-specialist
- **의존성**: P3-S1-T1
- **화면**: S-01 기록판 (`/`)
- **파일**: `tests/e2e/scoreboard.spec.ts`
- **시나리오**: `specs/screens/scoreboard.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 화면과 기록이 다르면 멈춤 (US-06)
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P3-S2-T2, P3-S8-T1

### [x] P3-S1-V: 기록판 자동 인식 연결점 검증
- **담당**: test-specialist
- **의존성**: P3-S1-T2, P3-S2-T1, P3-S8-T1
- **화면**: S-01 기록판 (`/`)
- **파일**: `tests/integration/scoreboard.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `capture_session`.[state, holdReason, lostReason, diff, candidates] 존재
  - [x] Navigation: `action_bar` → `/capture` 이동
  - [x] Navigation: `capture_status` → `/capture` 이동
  - [x] Navigation: `action_bar` → 떠 있는 창 이동
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P3-S2-T3, P3-S8-T2

### [x] P3-S5-T1: 설정에 자동 인식 영역 추가
- **담당**: frontend-specialist
- **의존성**: P3-R3-T1, P2-S5-T1
- **화면**: S-05 설정 (`/settings`)
- **컴포넌트**: capture_section
- **데이터 요구**: calibrations
- **파일**: `apps/web/src/screens/settings/CaptureSection.test.tsx` → `apps/web/src/screens/settings/CaptureSection.tsx`
- **스펙**: 확인 요청 소리와 저장된 화면 영역 목록을 추가한다
- **근거**: `specs/screens/settings.yaml`
- **완료 조건**:
  - [x] 영역을 지우면 다음 연결에서 다시 맞춤
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/settings` (저장된 영역 없음, 여러 개)
- **병렬**: P3-R1-T2, P3-R4-T1

### [x] P3-S8-T1: PC 떠 있는 창
- **담당**: frontend-specialist
- **의존성**: P3-S1-T1, P2-S0-T2
- **화면**: S-08 떠 있는 창
- **컴포넌트**: float_status, float_ask_road, float_recent, float_input
- **데이터 요구**: capture_session, ask_road, shoe_stats, rounds
- **파일**: `apps/web/src/floating/FloatingWindow.test.tsx` → `apps/web/src/floating/`
- **스펙**: Document Picture-in-Picture로 상태, 問路, 최근 6판, 입력 버튼을 표시한다. 기록판과 같은 상태를 읽고 별도 상태를 만들지 않는다
- **근거**: `specs/screens/floating-window.yaml`, TRD 6.4
- **완료 조건**:
  - [x] 지원하지 않는 브라우저에서는 버튼을 숨김
  - [x] 260×180px에서 잘리지 않음
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/floating-window` (기본 크기, 최소 크기, 확인 필요)
- **병렬**: P3-S2-T2, P3-S1-T2

### [x] P3-S8-T2: 떠 있는 창 통합 테스트
- **담당**: test-specialist
- **의존성**: P3-S8-T1
- **화면**: S-08 떠 있는 창
- **파일**: `tests/e2e/floating-window.spec.ts`
- **시나리오**: `specs/screens/floating-window.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 기록판과 같은 상태 (US-07, US-01)
  - [x] 크기와 위치 바꾸기 (US-07)
  - [x] 확인 요청 알림 (US-06)
  - [x] 기록판을 닫음 (US-07)
- **완료 조건**:
  - [x] headless에서 열 수 없으면 컴포넌트 시험과 직접 확인 기록으로 대신하고 그 사실을 적음
- **진행**: 크기는 자동 시험이 본다. 위치는 크로미움의 창 제어 명령으로 진짜 창을 두 번 옮기고 260×178px로 줄여 한 번 확인했다. 잘린 것 없이 이어서 기록됐고 기록판과 같았다
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P3-S2-T3, P3-S1-V

### [x] P3-S8-V: 떠 있는 창 연결점 검증
- **담당**: test-specialist
- **의존성**: P3-S8-T2
- **화면**: S-08 떠 있는 창
- **파일**: `tests/integration/floating-window.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `capture_session`.[state, holdReason, lostReason] 존재
  - [x] Field Coverage: `ask_road`.[banker, player] 존재
  - [x] Field Coverage: `shoe_stats`.[roundCount, recentRounds] 존재
  - [x] Field Coverage: `rounds`.[id, winner, playerPair, bankerPair] 존재
  - [x] Field Coverage: `device_status`.[saveState, isWriter, platform] 존재
  - [x] Field Coverage: `settings`.[markStyle, haptics, leftHanded] 존재
  - [x] Navigation: `float_status` → `/` 이동
  - [x] 공통 컴포넌트: `ask_road_rows`, `result_buttons`, `capture_status` 표시
- **Worktree**: `worktree/phase-3-capture`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P3-S2-V

---

## Phase 4. 안드로이드 앱

- **목표**: 안드로이드에서 자동 인식과 떠 있는 창을 제공한다
- **통과 조건**: 실제 기기에서 P3와 같은 기준 통과
- **주의**: 에이전트 정의에 Kotlin과 Capacitor가 포함돼 있어야 한다. 실제 기기가 필요한 완료 조건은 사람이 함께 확인한다. 지금은 에뮬레이터로만 확인했고, 실제 기기가 필요한 T0.1과 S2-T2는 남겼다.

```mermaid
flowchart TD
  P3-R2-T1["P3-R2-T1 PC 화면 공유와 자동 인식 상태"] --> P4-T0.1["P4-T0.1 안드로이드 앱 뼈대와 백그라운드 시험"]
  P4-T0.1 --> P4-R1-T1["P4-R1-T1 안드로이드 화면 캡처"]
  P4-R1-T1 --> P4-S2-T1["P4-S2-T1 안드로이드 연결 흐름"]
  P3-S2-T2["P3-S2-T2 영역 맞추기와 결과 확인"] --> P4-S2-T1
  P4-R1-T1 --> P4-S8-T1["P4-S8-T1 안드로이드 떠 있는 창"]
  P3-S8-T1["P3-S8-T1 PC 떠 있는 창"] --> P4-S8-T1
  P4-S2-T1 --> P4-S2-T2["P4-S2-T2 안드로이드 실제 기기 시험"]
  P4-S8-T1 --> P4-S2-T2
```

### [ ] P4-T0.1: 안드로이드 앱 뼈대와 백그라운드 시험
- **담당**: frontend-specialist
- **의존성**: P3-R2-T1
- **파일**: `apps/android/`, `docs/validation/android-background.md`
- **스펙**: Capacitor 앱을 만들고, 앱이 뒤로 갔을 때 WebView의 인식 코드가 계속 도는지 실제 기기에서 확인한다. 멈추면 `packages/vision`을 Kotlin으로 옮기는 태스크를 추가하고 사용자에게 알린다
- **근거**: TRD 1장, 6.5
- **완료 조건**:
  - [x] 최소 버전 안드로이드 10
  - [ ] 10분 동안 뒤에 둔 상태의 처리 장수를 기록
- **진행**: 에뮬레이터(안드로이드 17)에서 앱을 뒤에 둔 10분 동안 1,205장을 끊김 없이 처리했다. 실제 기기는 아직이다
- **Worktree**: `worktree/phase-4-android`
- **TDD**: 해당 없음 (문서 또는 뼈대)
- **병렬**: 없음

### [x] P4-R1-T1: 안드로이드 화면 캡처
- **담당**: frontend-specialist
- **의존성**: P4-T0.1
- **리소스**: `capture_session` (runtime)
- **필드**: state, holdReason, lostReason, profileId, preview, isBlack, isCovered, board, candidates, minConfidence, diff, relation, lastSeenAt
- **파일**: `apps/android/app/src/test/` → `apps/android/app/src/main/`, `apps/web/src/capture/`, `apps/web/src/android/`
- **스펙**: Kotlin 플러그인의 `MediaProjection` 캡처를 웹의 캡처 세션에 연결한다. 포그라운드 서비스, 종료 처리, 크기 변경을 포함한다. 로드 계산과 기록 판단은 플러그인에 넣지 않는다
- **근거**: TRD 6.5, 코딩 규칙 2장
- **완료 조건**:
  - [x] 화면을 잠그면 연결 끊김으로 바뀜
  - [x] 세션마다 동의를 다시 받음
  - [x] 접근성 서비스를 쓰지 않음
- **진행**: 에뮬레이터에서 확인했다. 실제 기기는 P4-S2-T2에서 본다
- **Worktree**: `worktree/phase-4-android`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: 없음

### [x] P4-S2-T1: 안드로이드 연결 흐름
- **담당**: frontend-specialist
- **의존성**: P4-R1-T1, P3-S2-T2
- **화면**: S-02 화면 연결 (`/capture`)
- **컴포넌트**: android_permission, screen_picker, go_live, active_panel
- **데이터 요구**: device_status, capture_session
- **파일**: `apps/web/src/screens/capture/AndroidPermission.test.tsx` → `apps/web/src/screens/capture/`, `tests/e2e/android.spec.ts`
- **스펙**: 권한이 필요한 이유, 권한 거절, 잠금 뒤 다시 연결 화면을 추가한다
- **근거**: 사용자 플로우 4장, `specs/screens/capture.yaml`
- **시나리오**: `specs/screens/capture.yaml`과 `specs/screens/scoreboard.yaml`의 `tests` 가운데 P4 (When/Then은 명세를 따른다)
  - [x] 안드로이드에서 권한을 거절 (US-04)
  - [x] 안드로이드에서 처음 연결 (US-04)
  - [x] 안드로이드에서 앱을 보는 동안 멈춤 (US-06)
- **완료 조건**:
  - [x] 권한을 거절해도 수동 입력 가능
- **Worktree**: `worktree/phase-4-android`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/capture` (권한 설명, 거절, 다시 연결)
- **병렬**: P4-S8-T1

### [x] P4-S8-T1: 안드로이드 떠 있는 창
- **담당**: frontend-specialist
- **의존성**: P4-R1-T1, P3-S8-T1
- **화면**: S-08 떠 있는 창
- **컴포넌트**: float_header, float_setup, overlap_warning
- **데이터 요구**: capture_session
- **파일**: `apps/android/app/src/test/` → `apps/android/app/src/main/`, `apps/web/src/floating/`
- **스펙**: 다른 앱 위에 창을 띄우고, 읽을 로드를 가리면 옮겨 달라고 안내한다
- **근거**: TRD 6.5, `specs/screens/floating-window.yaml`
- **시나리오**: `specs/screens/floating-window.yaml`의 `tests` 가운데 안드로이드 (When/Then은 명세를 따른다)
  - [x] 로드 판을 가림 (US-07, US-06)
  - [x] 화면 돌리기 (US-07, US-06)
  - [x] 창에서 시작하기 (US-04, US-05)
- **완료 조건**:
  - [x] 겹치는 동안 자동 기록을 하지 않음
- **Worktree**: `worktree/phase-4-android`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/floating-window` (겹침, 겹치지 않음)
- **병렬**: P4-S2-T1

### [ ] P4-S2-T2: 안드로이드 실제 기기 시험
- **담당**: test-specialist
- **의존성**: P4-S2-T1, P4-S8-T1
- **파일**: `docs/validation/android-devices.md`
- **스펙**: 안드로이드 10, 14, 최신 버전에서 잠금, 회전, 앱 전환을 시험하고 기록한다. 기기가 없는 버전은 통과가 아니라 "미확인"으로 적는다
- **근거**: TRD 11장
- **완료 조건**:
  - [ ] 확인용 녹화에서 자동 기록 오류 0건
- **진행**: 에뮬레이터(안드로이드 10, 14, 17)로 잠금, 회전, 앱 전환을 확인해 적었다. 실제 기기와 확인용 녹화가 없어 남긴다
- **Worktree**: `worktree/phase-4-android`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: 없음

---

## Phase 5. 로그인과 동기화

- **목표**: 여러 기기에서 같은 기록을 본다
- **통과 조건**: US-09 시나리오와 보안 점검 통과
- **주의**: P3와 P4에 의존하지 않는다. 인식 검증에 실패해도 진행할 수 있다.

```mermaid
flowchart TD
  P0-T0.4["P0-T0.4 서버 골격"] --> P5-R1-T1["P5-R1-T1 서버 DB 스키마"]
  P5-R1-T1 --> P5-R2-T1["P5-R2-T1 로그인 API"]
  P5-R2-T1 --> P5-R3-T1["P5-R3-T1 계정 API"]
  P5-R2-T1 --> P5-R4-T1["P5-R4-T1 슈 동기화 API"]
  P1-R5-T1["P1-R5-T1 내보내기와 기록 형식 검증"] --> P5-R4-T1
  P5-R4-T1 --> P5-R5-T1["P5-R5-T1 동기화 엔진"]
  P2-R1-T1["P2-R1-T1 슈 기기 저장"] --> P5-R5-T1
  P2-R3-T1["P2-R3-T1 저장 상태와 기록 권한"] --> P5-R5-T1
  P5-R3-T1 --> P5-S6-T1["P5-S6-T1 계정 화면"]
  P5-R5-T1 --> P5-S6-T1
  P2-S0-T1["P2-S0-T1 공통 틀과 디자인 토큰"] --> P5-S6-T1
  P5-S6-T1 --> P5-S6-T2["P5-S6-T2 계정 통합 테스트"]
  P5-S6-T2 --> P5-S6-V["P5-S6-V 계정 연결점 검증"]
  P5-R5-T1 --> P5-S3-T1["P5-S3-T1 슈 기록에 동기화 표시 추가"]
  P2-S3-T1["P2-S3-T1 슈 기록 화면"] --> P5-S3-T1
  P5-S3-T1 --> P5-S3-T2["P5-S3-T2 슈 기록 동기화 통합 테스트"]
  P5-S6-T1 --> P5-S3-T2
  P5-S3-T2 --> P5-S3-V["P5-S3-V 슈 기록 동기화 연결점 검증"]
  P5-S6-T2 --> P5-T1.1["P5-T1.1 보안 점검"]
  P5-S3-T2 --> P5-T1.1
```

### [x] P5-R1-T1: 서버 DB 스키마
- **담당**: backend-specialist
- **의존성**: P0-T0.4
- **파일**: `tests/functions/api/v1/_lib/schema.test.ts` → `migrations/0001_initial.sql`
- **스펙**: DB 설계 3장의 SQL로 첫 마이그레이션을 만들고 로컬 D1에서 실행한다
- **근거**: DB 설계 3장
- **완료 조건**:
  - [x] 로컬 D1에서 생성, 충돌 감지, 계정 삭제 연동 확인. 기획 때는 SQLite에서만 확인했음
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: 없음

### [x] P5-R2-T1: 로그인 API
- **담당**: backend-specialist
- **의존성**: P5-R1-T1
- **리소스**: `login` (server)
- **엔드포인트**: `POST /api/v1/auth/code`, `POST /api/v1/auth/verify`, `POST /api/v1/auth/logout`
- **필드**: email, code, attemptsRemaining, expiresAt
- **파일**: `tests/functions/api/v1/auth/auth.test.ts` → `functions/api/v1/auth/`
- **스펙**: 코드 발송, 확인, 로그아웃과 요청 제한을 만든다. 메일 발송은 인터페이스로 분리하고 개발 환경에서는 가짜 발송기를 쓴다
- **근거**: TRD 7장, 8장
- **완료 조건**:
  - [x] 코드 원문이 DB와 로그에 없음
  - [x] 가입 여부와 관계없이 응답이 같음
  - [x] 5회 실패하면 올바른 코드도 거절
  - [x] `Origin`이 다르면 거절
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: RED → GREEN → REFACTOR
- **헌법**: `docs/planning/07-coding-convention.md` 7장, `02-trd.md` 7~8장, `~/.claude/constitutions/common/uuid.md`
- **병렬**: 없음

### [x] P5-R3-T1: 계정 API
- **담당**: backend-specialist
- **의존성**: P5-R2-T1
- **리소스**: `account` (server)
- **엔드포인트**: `GET /api/v1/me`, `DELETE /api/v1/me`
- **필드**: email, locale, plan
- **파일**: `tests/functions/api/v1/me.test.ts` → `functions/api/v1/me.ts`
- **스펙**: 계정 조회와 삭제를 만든다. 이용 권한 행이 없으면 `free`로 본다
- **근거**: TRD 7장, DB 설계 7~8장
- **완료 조건**:
  - [x] 삭제하면 세션, 슈, 이용 권한이 모두 사라짐
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: RED → GREEN → REFACTOR
- **헌법**: `docs/planning/07-coding-convention.md` 7장, `02-trd.md` 7~8장, `~/.claude/constitutions/common/uuid.md`
- **병렬**: P5-R4-T1

### [x] P5-R4-T1: 슈 동기화 API
- **담당**: backend-specialist
- **의존성**: P5-R2-T1, P1-R5-T1
- **리소스**: `shoes` (synced)
- **엔드포인트**: `GET /api/v1/shoes`, `PUT /api/v1/shoes/:id`, `DELETE /api/v1/shoes/:id`
- **필드**: id, title, status, rounds, startedAt, updatedAt, revision, schemaVersion, deletedAt
- **파일**: `tests/functions/api/v1/shoes/shoes.test.ts` → `functions/api/v1/shoes/`
- **스펙**: 변경분 조회, 저장, 삭제 표시를 만든다. 저장할 때 이전 `revision`을 비교한다. `conflictOf`는 기기에만 두는 값이므로 받지도 저장하지도 않는다
- **근거**: TRD 7장, DB 설계 5장
- **완료 조건**:
  - [x] `revision`이 다르면 409
  - [x] 다른 사용자의 슈는 조회도 변경도 불가
  - [x] 시각이 같은 행 51개를 나눠 가져와도 빠지지 않음
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: RED → GREEN → REFACTOR
- **헌법**: `docs/planning/07-coding-convention.md` 7장, `02-trd.md` 7~8장, `~/.claude/constitutions/common/uuid.md`
- **병렬**: P5-R3-T1

### [x] P5-R5-T1: 동기화 엔진
- **담당**: backend-specialist
- **의존성**: P5-R4-T1, P2-R1-T1, P2-R3-T1
- **리소스**: `sync_status` (runtime)
- **필드**: state, lastSyncedAt, pendingCount
- **파일**: `apps/web/src/sync/syncEngine.test.ts` → `apps/web/src/sync/syncEngine.ts`
- **스펙**: `outbox`를 보내고 변경분을 받는다. 충돌하면 서버 슈를 원래 ID로 두고 기기 슈를 `conflictOf`가 있는 사본으로 저장한다
- **근거**: TRD 7장, DB 설계 5~6장, G-02
- **완료 조건**:
  - [x] 두 기기에서 같은 슈를 고쳐도 판이 하나도 사라지지 않음
  - [x] 커서보다 5초 앞에서 다시 받아도 중복되지 않음
  - [x] 로그아웃해도 기기 기록 유지
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: 없음

### [x] P5-S6-T1: 계정 화면
- **담당**: frontend-specialist
- **의존성**: P5-R3-T1, P5-R5-T1, P2-S0-T1
- **화면**: S-06 계정 (`/account`)
- **컴포넌트**: email_form, code_form, account_info, session_actions, delete_account
- **데이터 요구**: login, account
- **파일**: `apps/web/src/screens/account/AccountScreen.test.tsx` → `apps/web/src/screens/account/`
- **스펙**: 이메일, 코드 입력, 계정 정보, 로그아웃, 계정 삭제를 만들고 설정의 계정 링크를 켠다
- **근거**: `specs/screens/account.yaml`
- **완료 조건**:
  - [x] 로그인이 만료돼도 기록은 계속할 수 있음
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/account` (이메일, 코드, 코드 오류, 로그인됨)
- **병렬**: P5-S3-T1

### [x] P5-S6-T2: 계정 통합 테스트
- **담당**: test-specialist
- **의존성**: P5-S6-T1
- **화면**: S-06 계정 (`/account`)
- **파일**: `tests/e2e/account.spec.ts`
- **시나리오**: `specs/screens/account.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 로그인하면 기기 기록이 올라감 (US-09)
  - [x] 코드 5회 실패 (US-09)
  - [x] 로그아웃해도 기록 유지 (US-09)
  - [x] 계정 삭제 (US-09)
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P5-S3-T2

### [x] P5-S6-V: 계정 연결점 검증
- **담당**: test-specialist
- **의존성**: P5-S6-T2
- **화면**: S-06 계정 (`/account`)
- **파일**: `tests/integration/account.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `login`.[email, code, attemptsRemaining, expiresAt] 존재
  - [x] Endpoint: `POST /api/v1/auth/code` 응답 정상
  - [x] Endpoint: `POST /api/v1/auth/verify` 응답 정상
  - [x] Endpoint: `POST /api/v1/auth/logout` 응답 정상 + 로그인 없으면 401
  - [x] Field Coverage: `account`.[email, plan] 존재
  - [x] Endpoint: `GET /api/v1/me` 응답 정상 + 로그인 없으면 401
  - [x] Endpoint: `DELETE /api/v1/me` 응답 정상 + 로그인 없으면 401
  - [x] Auth: `account`는 로그인한 경우에만 요청
  - [x] Field Coverage: `sync_status`.[state, lastSyncedAt, pendingCount] 존재
  - [x] Navigation: `account_info` → `/shoes` 이동
  - [x] Navigation: `main_nav` → `/settings` 이동
  - [x] 공통 컴포넌트: `main_nav`, `legal_footer` 표시
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P5-S3-V, P5-T1.1

### [x] P5-S3-T1: 슈 기록에 동기화 표시 추가
- **담당**: frontend-specialist
- **의존성**: P5-R5-T1, P2-S3-T1
- **화면**: S-03 슈 기록 (`/shoes`)
- **컴포넌트**: sync_bar
- **데이터 요구**: sync_status
- **파일**: `apps/web/src/screens/shoes/SyncBar.test.tsx` → `apps/web/src/screens/shoes/SyncBar.tsx`
- **스펙**: 동기화 상태 줄과 충돌 사본 표시를 추가한다
- **근거**: `specs/screens/shoe-list.yaml`
- **완료 조건**:
  - [x] 실패해도 "기록은 이 기기에 있어요" 표시
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: RED → GREEN → REFACTOR
- **데모**: `/demo/shoe-list` (꺼짐, 동기화 중, 실패, 충돌)
- **병렬**: P5-S6-T1

### [x] P5-S3-T2: 슈 기록 동기화 통합 테스트
- **담당**: test-specialist
- **의존성**: P5-S3-T1, P5-S6-T1
- **화면**: S-03 슈 기록 (`/shoes`)
- **파일**: `tests/e2e/shoe-list.spec.ts`
- **시나리오**: `specs/screens/shoe-list.yaml`의 `tests` (When/Then은 명세를 따른다)
  - [x] 충돌한 슈 (US-09)
- **완료 조건**:
  - [x] 브라우저 두 개로 같은 계정을 사용
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P5-S6-T2

### [x] P5-S3-V: 슈 기록 동기화 연결점 검증
- **담당**: test-specialist
- **의존성**: P5-S3-T2
- **화면**: S-03 슈 기록 (`/shoes`)
- **파일**: `tests/integration/shoe-list.verify.ts`
- **검증 항목**:
  - [x] Field Coverage: `sync_status`.[state, lastSyncedAt, pendingCount] 존재
  - [x] Navigation: `sync_bar` → `/account` 이동
  - [x] Endpoint: `GET /api/v1/shoes` 응답 정상 + 로그인 없으면 401
  - [x] Endpoint: `PUT /api/v1/shoes/:id` 응답 정상 + 로그인 없으면 401
  - [x] Endpoint: `DELETE /api/v1/shoes/:id` 응답 정상 + 로그인 없으면 401
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P5-S6-V, P5-T1.1

### [x] P5-T1.1: 보안 점검
- **담당**: test-specialist
- **의존성**: P5-S6-T2, P5-S3-T2
- **파일**: `tests/security/api.test.ts`, `docs/validation/security.md`
- **스펙**: 권한, 세션, 요청 제한, 비밀값, 로그를 점검하고 실패 사례를 테스트로 남긴다
- **근거**: TRD 8장, 코딩 규칙 7장, 10장
- **완료 조건**:
  - [x] 모든 슈 쿼리에 `user_id` 조건이 있음
  - [x] 오류 보고에 이메일, 슈 내용, 화면 이미지가 없음
- **Worktree**: `worktree/phase-5-sync`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P5-S6-V, P5-S3-V

---

## Phase 6. 출시 준비

- **목표**: 전체 점검과 배포를 마친다
- **통과 조건**: 법률 검토 완료, 누적 3,000판 자동 기록 오류 0건

```mermaid
flowchart TD
  P2-S1-V["P2-S1-V 기록판 연결점 검증"] --> P6-T1.1["P6-T1.1 전체 점검"]
  P2-S3-V["P2-S3-V 슈 기록 연결점 검증"] --> P6-T1.1
  P2-S4-V["P2-S4-V 슈 상세 연결점 검증"] --> P6-T1.1
  P2-S5-V["P2-S5-V 설정 연결점 검증"] --> P6-T1.1
  P2-S7-V["P2-S7-V 안내와 약관 연결점 검증"] --> P6-T1.1
  P5-T1.1["P5-T1.1 보안 점검"] --> P6-T1.1
  P3-S1-V["P3-S1-V 기록판 자동 인식 연결점 검증"] --> P6-T1.2["P6-T1.2 누적 인식 정확도 보고"]
  P3-S2-V["P3-S2-V 화면 연결 연결점 검증"] --> P6-T1.2
  P3-S8-V["P3-S8-V 떠 있는 창 연결점 검증"] --> P6-T1.2
  P3-S5-T1["P3-S5-T1 설정에 자동 인식 영역 추가"] --> P6-T1.2
  P4-S2-T2["P4-S2-T2 안드로이드 실제 기기 시험"] --> P6-T1.2
  P2-S7-T1["P2-S7-T1 안내와 약관 화면"] --> P6-T1.3["P6-T1.3 법적 문구와 정책 반영"]
  P0-T0.4["P0-T0.4 서버 골격"] --> P6-T1.4["P6-T1.4 배포 스크립트"]
  P5-R1-T1["P5-R1-T1 서버 DB 스키마"] --> P6-T1.4
  P6-T1.1 --> P6-T1.5["P6-T1.5 운영 배포 준비 완료 확인"]
  P6-T1.2 --> P6-T1.5
  P6-T1.3 --> P6-T1.5
  P6-T1.4 --> P6-T1.5
```

### [x] P6-T1.1: 전체 점검
- **담당**: test-specialist
- **의존성**: P2-S1-V, P2-S3-V, P2-S4-V, P2-S5-V, P2-S7-V, P5-T1.1
- **파일**: `tests/e2e/release.spec.ts`, `docs/validation/release-qa.md`
- **스펙**: 3개 언어, 접근성, 성능을 화면 전체에서 점검한다
- **근거**: TRD 9장, 11장
- **완료 조건**:
  - [x] 4G 휴대폰 조건에서 LCP 2.5초 이하
  - [x] 200% 확대에서 입력 버튼과 상태가 잘리지 않음
  - [x] 키보드만으로 모든 기능 사용
- **Worktree**: `worktree/phase-6-release`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P6-T1.2, P6-T1.3, P6-T1.4

### [ ] P6-T1.2: 누적 인식 정확도 보고
- **담당**: test-specialist
- **의존성**: P3-S1-V, P3-S2-V, P3-S8-V, P3-S5-T1, P4-S2-T2
- **파일**: `docs/validation/recognition-3000.md`, `scripts/vision-report.ts`, `scripts/lib/visionTotals.ts`
- **스펙**: 확인용 녹화 전체를 돌려 화면별 오류와 확인 요청 비율을 보고한다. 색 기준을 맞추는 데 쓴 녹화는 세지 않는다
- **근거**: PRD 7장
- **완료 조건**:
  - [ ] 누적 3,000판 이상, 자동 기록 오류 0건
  - [ ] 기준에 못 미친 화면은 실험 상태로 두고 정식 지원에서 뺌
- **진행**: 확인용 녹화를 화면별로 더해 기준과 비교하는 명령과 절차만 만들었다. 녹화가 0개라 아직 센 판이 없다(H-08)
- **Worktree**: `worktree/phase-6-release`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: P6-T1.1, P6-T1.3, P6-T1.4

### [ ] P6-T1.3: 법적 문구와 정책 반영
- **담당**: frontend-specialist
- **의존성**: P2-S7-T1
- **파일**: `apps/web/src/screens/about/legal.test.ts` → `apps/web/src/screens/about/legal/`
- **스펙**: 검토가 끝난 약관, 개인정보처리방침, 연령 기준, 국가별 상담 안내를 넣고 "초안" 표시를 뺀다. 검토받지 않은 문구를 지어내지 않는다
- **근거**: PRD 8장 R1~R3
- **완료 조건**:
  - [ ] 3개 언어 모두 시행일이 있음
  - [x] 초안 표시가 남아 있으면 배포 점검이 실패
- **진행**: 규칙 시험과 배포 점검은 만들었다. 검토받은 문구(H-06)를 기다린다
- **Worktree**: `worktree/phase-6-release`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P6-T1.1, P6-T1.2, P6-T1.4

### [ ] P6-T1.4: 배포 스크립트
- **담당**: backend-specialist
- **의존성**: P0-T0.4, P5-R1-T1
- **파일**: `scripts/release-guard.test.mjs` → `scripts/release-guard.mjs`, `scripts/deploy-pages.mjs`
- **스펙**: 기준 저장소의 배포 점검 스크립트를 새 값으로 옮긴다. 비밀값 확인, 사전 점검, DB 변경, 배포, 동작 확인 순서를 지킨다
- **근거**: TRD 3장, 11장
- **완료 조건**:
  - [ ] 미리보기와 운영이 서로 다른 D1과 비밀값을 사용
  - [ ] 미리보기 환경 배포와 동작 확인 성공
- **진행**: 스크립트와 시험은 만들었다. 실제 D1과 비밀값(H-05)이 없어 미리보기 배포는 하지 못했다
- **Worktree**: `worktree/phase-6-release`
- **TDD**: RED → GREEN → REFACTOR
- **병렬**: P6-T1.1, P6-T1.2, P6-T1.3

### [ ] P6-T1.5: 운영 배포 준비 완료 확인
- **담당**: test-specialist
- **의존성**: P6-T1.1, P6-T1.2, P6-T1.3, P6-T1.4
- **파일**: `docs/validation/release-checklist.md`
- **스펙**: 출시 조건을 모두 확인하고 결과를 보고한다. **운영 배포와 앱스토어 제출은 실행하지 않는다.** 사용자가 직접 승인한 뒤에 한다
- **근거**: PRD 9장 P6
- **완료 조건**:
  - [ ] 법률 검토 완료 근거가 있음
  - [x] 남은 위험과 되돌리는 방법을 적음
- **진행**: 문서를 만들었고 지금 판정은 "배포할 수 없음"이다
- **Worktree**: `worktree/phase-6-release`
- **TDD**: 해당 없음 (검증 태스크)
- **병렬**: 없음

---

## 추적표

### 사용자 스토리

| 스토리 | 검증 태스크 |
|---|---|
| US-01 한 번 눌러 기록 | P2-S1-T3, P3-S8-T2 |
| US-02 지난 판 수정 | P2-S1-T3 |
| US-03 問路 미리 보기 | P2-S1-T3 |
| US-04 라이브 화면 연결 | P3-S2-T3 |
| US-05 슈 중간에 연결 | P3-S2-T3 |
| US-06 인식 이상 알림 | P3-S1-T2, P3-S8-T2 |
| US-07 떠 있는 창 | P3-S8-T2 |
| US-08 지난 슈 보기와 내보내기 | P2-S3-T2, P2-S4-T2, P2-S5-T2 |
| US-09 기기 간 동기화 | P5-S6-T2, P5-S3-T2 |

### 리소스

| 리소스 | 저장 | 구현 태스크 |
|---|---|---|
| `shoes` | synced | P1-R5-T1, P2-R1-T1, P5-R4-T1 |
| `rounds` | synced | P1-R3-T1 |
| `roads` | derived | P1-R1-T1 |
| `ask_road` | derived | P1-R2-T1 |
| `shoe_stats` | derived | P1-R4-T1 |
| `capture_session` | runtime | P3-R2-T1, P4-R1-T1 |
| `screen_profiles` | local | P3-R1-T1, P3-R4-T1 |
| `calibrations` | local | P3-R3-T1 |
| `settings` | local | P2-R2-T1 |
| `device_status` | runtime | P2-R3-T1 |
| `sync_status` | runtime | P5-R5-T1 |
| `login` | server | P5-R2-T1 |
| `account` | server | P5-R3-T1 |

### 명세에서 찾은 빈틈

| 빈틈 | 처리 태스크 |
|---|---|
| G-01 샘플 화면에서는 구슬판으로 자동 기록을 할 수 없음 | P0-T0.5, P0-T1.2, P3-T0.2, P3-R3-T1 |
| G-02 충돌로 만든 사본을 구분할 값이 없음 | P0-T0.5, P5-R5-T1 |
| G-03 화면 프로필을 원격으로 끄는 API가 없음 | P3-R4-T1 |
| G-04 확인 요청을 처리하는 화면 요소가 06-screens.md에 없음 | P3-S1-T1 |
| G-05 이어서 기록할 때 기록 중인 다른 슈의 처리가 없음 | P2-R1-T1, P2-S4-T1 |
| G-06 페어 점의 위치가 화면마다 다름 | P0-T0.5, P3-T0.2, P3-R1-T1 |
