# 바카라 중국점(問路 포함) 상용 서비스 프로젝트 계획

작성일: 2026-12-23 (KST)
기준 저장소: [tony070926-sudo/nine-road-baccarat-lab](https://github.com/tony070926-sudo/nine-road-baccarat-lab) (MIT)

## 1. 핵심 아키텍처 및 라이선스 전략

### LGPL-3.0 코드 직접 추출 배제
- `soltez/bacc-ui-wasm`은 **LGPL-3.0** 라이선스입니다. 코드를 직접 복사하거나 이식하면 파생 저작물 의무가 따라붙어 비공개 상용 서비스에 법적 부담이 생깁니다.
- 따라서 `soltez` 계열 코드는 추출하지 않고, **MIT 라이선스**인 `nine-road-baccarat-lab`을 단일 기반으로 유지합니다.

### 問路(Ask Road) 클린룸 구현 방식
- `nine-road-baccarat-lab`의 `src/game/roads.ts`에는 표준 카지노 규칙과 무작위 슈 6,000회 검증에서 100% 일치하는 `buildDerivedRoad(records, 1 | 2 | 3)` 함수가 이미 구현되어 있습니다.
- 현재 `records` 배열에 가상의 다음 1판(`winner: 'banker'` 또는 `'player'`)을 임시로 추가해 `buildDerivedRoad`를 호출하고 새로 생성된 마지막 칸의 색상(`red` / `blue`)만 추출하면, 외부 코드 없이 20~30줄의 순수 TypeScript로 問路를 완성할 수 있습니다.
- UI 역시 `src/components/RoadBoard.tsx`의 기존 `DerivedMark`(`eye`, `small`, `cockroach`) 컴포넌트를 그대로 재사용하므로 별도 WASM이나 외부 SVG 엔진이 필요 없습니다.

## 2. 기술 스택 (기존 저장소 기반)

- 프론트엔드: React 19, TypeScript, Vite 8
- 백엔드 및 DB: Cloudflare Pages Functions, Cloudflare D1 (`wrangler.jsonc`, `migrations/`)
- 품질 및 테스트: Vitest (커버리지 포함), Playwright E2E, `@axe-core/playwright` 접근성 검사, ESLint

## 3. 단계별 실행 계획 (MVP 기준 1~2주)

### 1단계. 기반 정리, 라이선스 점검 및 한국어화 (1~2일)
- [ ] `nine-road-baccarat-lab` 포크 후 자체 저장소 초기화
- [ ] 서비스 방향(수동 기록·분석 스코어보드 vs 시뮬레이터 포함)에 맞춰 불필요한 실험실 기능 분리
- [ ] `src/components/RoadBoard.tsx` 등의 중국어 라벨(`庄`, `闲`, `和`)을 한국어·다국어(i18n) 구조로 전환
- [ ] `@fontsource-variable/noto-sans-sc` 폰트를 한국어 지원 폰트(`Pretendard` 또는 `Noto Sans KR`)로 교체
- [ ] `public/assets/audio/ATTRIBUTION.md` 및 `public/assets/*.webp` 에셋의 상용 이용 조건 확인 및 필요 시 교체

### 2단계. 問路(Ask Road) 클린룸 구현 및 검증 (2~3일)
- [ ] **엔진 (`src/game/roads.ts`)**: `buildAskRoad(records)` 순수 함수 구현
  - 반환 구조 예시:
    ```ts
    export interface AskRoadOutcome {
      eye: RoadColor | null
      small: RoadColor | null
      cockroach: RoadColor | null
    }

    export interface AskRoadResult {
      banker: AskRoadOutcome
      player: AskRoadOutcome
    }
    ```
  - 현재 `records`에 가상 1판(`banker`, `player`)을 붙여 `buildDerivedRoad(nextRecords, 1 | 2 | 3)` 길이가 늘어난 경우 마지막 셀의 색상을 반환하고, 시작 조건 미만이면 `null`을 반환합니다.
- [ ] **UI (`src/components/RoadBoard.tsx`)**:
  - 기존 `DerivedMark`를 재사용해 "다음이 뱅커(B)일 때 / 플레이어(P)일 때" 問路 패널 추가
  - 버튼 클릭 또는 호버 시 각 중국점 보드의 마지막 예상 칸에 점멸 미리보기 표시
- [ ] **단위 테스트 (`src/game/roads.test.ts`)**:
  - 초기 1~3열(중국점 미생성 구간)에서 `null` 반환 확인
  - 타이(Tie) 직후 예측 일관성 확인
  - 6연승 이상 드래곤 테일 진행 중 예측 확인
  - 열 전환(뱅커↔플레이어 교차) 시점 예측 확인
  - 무작위 슈 시뮬레이션으로 표준 카지노 규칙과 100% 일치 검증

### 3단계. 상용 서비스 핵심 기능 구축 (3~5일)
- [ ] **핵심 입력 및 기록 UX**:
  - 수동 기록 모드: B/P/T 빠른 입력, 뱅커/플레이어 페어 토글, 되돌리기(Undo), 슈 초기화, 슈별 기록 저장 및 CSV/JSON 내보내기
  - 시뮬레이션 모드(선택): 기존 `tableEngine` 연동 유지 여부 결정
- [ ] **계정, 동기화 및 유료화**:
  - 기존 Cloudflare Pages Functions + D1 구조를 활용해 로그인, 사용자별 슈 히스토리 클라우드 저장, 구독/유료 플랜 권한 제어 연동
- [ ] **모바일 및 PWA 최적화**:
  - 모바일 한 손 입력 레이아웃, 5개 로드 + 問路 동시 가독성 확보
  - `manifest.webmanifest` 및 서비스 워커 적용으로 홈 화면 설치 지원

### 4단계. QA, 정책 점검 및 프로덕션 배포 (2일)
- [ ] 기존 CI 검증 파이프라인 전체 통과 (`npm run check`, `vitest --coverage`, `playwright test`, 접근성 검사)
- [ ] **상용 정책 및 법적 고지**:
  - 실제 금전 베팅·환전 기능이 없는 기록·분석·시뮬레이션 도구임을 이용약관과 화면 하단에 명시
  - 결제사(PG) 및 앱스토어 심사 기준(사행성·연령 등급 정책) 사전 검토
- [ ] Cloudflare Pages 프리뷰 환경 실사용 점검 후 프로덕션 배포 (`npm run deploy:production`)
- [ ] 에러 추적 및 사용량 모니터링 연결

## 4. 착수 전 확정할 사항

1. **서비스 유형**: 수동 입력형 중국점 스코어보드·분석 툴인지, 카드 시뮬레이터까지 포함할지 결정
2. **수익 모델**: 무료(광고), 일회성 구매, 월 구독 중 어떤 방식으로 운영할지 결정
3. **배포 도메인 및 호스팅**: 기존 Cloudflare Pages + D1 구조를 그대로 쓸지, 별도 호스팅을 쓸지 결정
