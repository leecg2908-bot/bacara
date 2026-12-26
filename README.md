# 바카라 스코어보드

라이브 바카라 화면을 보면서 판 결과를 기록하고 구슬판, 대로, 대안로, 소로, 갑충로와 問路(Ask Road)를 그리는 기록 도구다. 결과를 손으로 넣거나, 공유한 화면에서 자동으로 읽는다. 읽은 값이 확실하지 않으면 기록을 멈추고 사용자에게 묻는다.

**다음 결과를 예측하지 않고, 베팅 기능이 없다.** 서비스명은 아직 정하지 않았다.

## 지금 상태

실제 라이브 화면 30분 캡처와 신규 녹화 관문(`npm run gate:p3`)이 아직 비어 있어, **운영 기본 빌드에서는 자동 인식을 끄고(`features.capture = false`) 수동 기록판 + 떠 있는 창 + 기기 간 동기화 웹앱을 1차 선출시 대상으로 구성**했다. 자동 인식 개발·회귀 시험은 `VITE_ENABLE_CAPTURE=true`(`npm run dev:capture`, `npm test`, `npm run test:e2e`)에서 계속 검증하며, 법률 검토와 서버 계정이 끝나면 1차 출시할 수 있다. 남은 조건은 [운영 배포 준비 확인](docs/validation/release-checklist.md)에 있다.

| 쓰는 곳 | 손으로 입력 | 자동 인식 |
|---|---|---|
| PC 웹 (Chrome, Edge 최신 2개 버전) | 됨 (1차 출시 범위) | 기본 비활성 — `gate:p3`·3,000판 검증 후 활성화 |
| 모바일 웹 | 됨 (1차 출시 범위) | 브라우저가 화면 공유를 지원하지 않음 |
| 안드로이드 앱 (안드로이드 10 이상, WebView 111 이상) | 됨 | 기본 비활성 — 실기기·라이브 화면 검증 후 활성화 |

- 한국어, 영어, 중국어 간체를 지원한다.
- 로그인하지 않아도 쓸 수 있다. 기록은 기기에 저장하고, 로그인하면 기기끼리 맞춘다.
- 화면 이미지는 기기 안에서만 읽고 저장하거나 보내지 않는다.
- 설정에서 모든 기록을 JSON 파일로 내보내고 다시 가져올 수 있다. 가져올 때 이미 같은 기록은 건너뛰고, 같은 슈 ID인데 판 내용이 다르면 어느 쪽도 잃지 않도록 사본으로 함께 보관한다.
- 웹은 PWA 매니페스트(`manifest.webmanifest`)와 오프라인 서비스 워커를 갖추고 있어 홈 화면에 설치할 수 있고 인터넷이 없어도 열린다.

## 시작하기

Node.js 24.2 이상이 필요하다. 안드로이드 앱까지 확인하려면 JDK 21 이상(`JAVA_HOME`)과 안드로이드 SDK 37(`ANDROID_HOME`, 플랫폼 37·빌드 도구 37)이 필요하다.

```bash
npm ci
npm run dev
```

로그인과 동기화까지 보려면 `npm run dev:login`을 실행하고 http://localhost:8788 을 연다. 계정과 기록은 `.wrangler/local`에 남는다. 로그인 코드는 메일로 가지 않고 http://localhost:8789 에 나온다. 실제 메일로 받으려면 `.dev.vars.example`을 `.dev.vars`로 복사해 `RESEND_API_KEY`와 `EMAIL_FROM`을 넣고 다시 켠다. 인증한 도메인이 없으면 `EMAIL_FROM=onboarding@resend.dev`로 두며, 이때는 Resend에 가입한 본인 주소로만 온다. `.dev.vars`는 커밋하지 않는다.

## 자주 쓰는 명령

| 명령 | 하는 일 |
|---|---|
| `npm run check` | 타입, 린트, 단위 시험, 빌드, 패키지 경계, 라이선스, 서버 코드를 한 번에 검사 |
| `VITE_ENABLE_PREDICTION=true npm run dev` | 다음 판 확률 계산 패널을 켠 개발 서버 ([설계](docs/planning/09-prediction-design.md)). 기록된 카드로 남은 슈를 추적해 정확히 계산한다. Gemini Decision 2로 판 영상에서 카드를 읽는 기능은 로그인과 서버가 필요해 이 명령만으로는 되지 않는다. `.dev.vars`에 `GCP_PROJECT_ID`, `GCP_CLIENT_EMAIL`, `GCP_PRIVATE_KEY`도 넣고 `VITE_ENABLE_PREDICTION=true npm run dev:login`으로 연다. 이때 영상은 Google로 보내지며, 배포 점검이 막으므로 로컬에서만 쓴다. 기본 빌드의 "예측하지 않는다"는 약속은 그대로다 |
| `npm test` | 단위 시험만 |
| `npm run test:e2e` | 브라우저 시험. 처음 한 번은 `npx playwright install chromium` 필요 |
| `npm run android:check` | 안드로이드 앱 단위 시험, 라이선스 검사, 디버그 및 R8 축소 릴리스 빌드(`io.github.leecg2908.bacara`), Google Play용 묶음(.aab). JDK 21 이상과 안드로이드 SDK 37 필요. `ANDROID_SERVER_ORIGIN=https://...` 환경 변수를 주면 Android Keystore 기반 로그인·원격 프로필 킬스위치가 켜지고(`-PserverOrigin`은 gradlew를 직접 부를 때만 동작), `ANDROID_KEYSTORE_*` 환경변수를 주면 릴리스 서명까지 적용 |
| `npm run gate:p3` | 실제 화면 확인이 끝났는지 검사. 아직 끝나지 않아 실패하는 것이 정상 |
| `npm run release:check -- preview --local` | 배포 전 점검. Cloudflare에 접속하지 않으며, 배포 설정을 마치기 전이나 `main`에서는 실패한다 |

녹화 영상은 저장소에 없다. 영상이 없으면 영상으로 하는 인식 시험은 건너뛴다.

## 구조

| 위치 | 내용 |
|---|---|
| `packages/core` | 로드 계산, 問路, 판 기록, 저장 형식. 화면과 네트워크를 모른다 |
| `packages/vision` | 화면에서 대로를 읽고 기록과 대조하는 규칙 |
| `apps/web` | React 화면, 기기 저장소, 동기화 |
| `apps/android` | 웹 화면을 담은 안드로이드 앱. 화면 캡처와 떠 있는 창 |
| `functions`, `migrations` | Cloudflare Pages Functions API와 D1 표 |
| `workers/maintenance` | 기한이 지난 서버 데이터를 한 시간마다 지우는 예약 Worker. 사이트와 따로 배포한다 |
| `replay-lab` | 녹화본에서 읽은 판을 하나씩 되짚어 보는 복기실. HTML 한 파일로 만들며 앱과 함께 배포하지 않는다 ([사용법](replay-lab/README.md)) |
| `fixtures` | 인식 정답 데이터 |
| `tests` | 브라우저, 서버, 연결점 시험 |
| `scripts/harness` | 여러 에이전트가 한 워크트리에서 나눠 일하게 하는 작업판과 훅 ([사용법](scripts/harness/README.md)) |

## 문서

- 기획과 설계: [요구사항](docs/planning/01-prd.md), [기술 설계](docs/planning/02-trd.md), [화면](docs/planning/06-screens.md), [태스크](docs/planning/06-tasks.md)
- 고치기 전에: [코딩 규칙](docs/planning/07-coding-convention.md)
- 확인 결과: [출시 전 점검](docs/validation/release-qa.md), [보안](docs/validation/security.md), [안드로이드](docs/validation/android-devices.md), [화면 인식](docs/validation/p3-recognition.md)

## 출처와 라이선스

가져다 쓴 코드와 글꼴은 [ATTRIBUTION.md](ATTRIBUTION.md)와 `LICENSES/`에 있다. LGPL이나 GPL로 배포되는 로드 구현의 코드는 보거나 가져오지 않는다. 이 저장소 자체의 코드는 누구에게도 사용을 허락하지 않은 상태다(`UNLICENSED`). 공개하거나 허락할 조건은 아직 정하지 않았다.
