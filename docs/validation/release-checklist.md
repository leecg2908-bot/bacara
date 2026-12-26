# 운영 배포 준비 확인 (P6-T1.5)

- **작성일**: 2026-12-23
- **판정**: **배포할 수 없음.** 아래 "막는 것"이 남아 있다
- 운영 배포와 앱스토어 제출은 사람이 직접 승인하고 실행한다. 배포 스크립트도 터미널에서 사람이 `production`을 입력해야 진행한다

## 막는 것

| 조건 | 지금 상태 | 할 사람과 할 일 |
|---|---|---|
| 법률 검토 완료 | **안 됨.** 약관과 개인정보처리방침이 초안이고 이용 연령(만 21세)도 임시값 | H-06. 검토 결과를 `apps/web/src/screens/about/legal/`과 `ageRequirement.ts`에 반영 |
| 실제 화면에서 자동 인식 확인 (`npm run gate:p3`) | **1차 선출시에서 제외 (`features.capture = false`).** 운영 기본 빌드에서는 자동 인식을 꺼 두어 `release-guard`가 막지 않는다. 2차(자동 인식) 출시 전에는 H-02, H-03 완료 후 `p0-result.md` 갱신 필요 | 2차 출시 전 H-02, H-03 |
| 누적 3,000판 자동 기록 오류 0건 | **1차 선출시에서 제외.** 자동 인식을 켜고 출시하기 전에 충족해야 함 | 2차 출시 전 H-08. 절차는 [recognition-3000.md](recognition-3000.md) |
| Cloudflare 계정과 D1 2개 | **계정 생성 대기.** `wrangler.jsonc`에 가짜 ID가 있음 | H-05. `wrangler d1 create` 실행 후 ID 반영 |
| 로그인 메일 서비스 | **발송기 구현 완료(Resend).** `functions/api/v1/_lib/email.ts`와 `EMAIL_SECRET = 'RESEND_API_KEY'` 연동 완료. 실제 배포 환경 시크릿(`RESEND_API_KEY`, `EMAIL_FROM`) 등록만 남음 | H-05. Pages 환경에 `RESEND_API_KEY`, `EMAIL_FROM` 등록 |
| 미리보기 배포와 동작 확인 | **도구 준비 완료 (`release:smoke -- <주소> --verify-ip-limit`).** 실제 Cloudflare 계정 연결 후 실행 | 위 두 가지가 끝난 뒤 |
| 서비스명, 도메인, 출시 국가 | **서비스명·도메인·출시 국가 미정.** 안드로이드 `applicationId`는 정식 기본값(`io.github.leecg2908.bacara`, `-PapplicationId`로 변경 가능)으로 교체 완료 | H-07. 스토어 등록 전 최종 도메인/ID 확정 |
| 안드로이드 실제 기기 확인 | **안 됨.** 에뮬레이터로만 확인함 (물리 기기 미연결로 미확인 유지) | H-04. 절차는 [android-devices.md](android-devices.md) |
| 안드로이드 앱 서명 및 R8 | **설정 완료.** R8 코드/리소스 축소(`minifyEnabled`, `shrinkResources`)와 환경변수 기반 `signingConfigs.release` 적용, `android:check`가 릴리스 APK와 Google Play용 묶음(.aab)까지 만든다. 업로드 키는 아직 없음 | 아래 [Google Play에 올릴 파일](#google-play에-올릴-파일) |

지금 기본 빌드는 자동 기록 없이 수동 기록만 먼저 출시하는 구성이다. `apps/web/src/features.ts`의 `capture`가 기본으로 꺼져 있어 실제 화면 확인과 누적 3,000판 조건은 1차 출시에 필요 없다. PRD의 출시 범위를 바꾸는 결정이라 이대로 출시할지는 사용자가 정해야 한다.

## 끝난 것

| 조건 | 근거 |
|---|---|
| 전체 검사와 브라우저 시험 | `npm run check`, `npm run test:e2e` |
| 보안 점검 | [security.md](security.md) |
| 언어, 접근성, 성능 점검 | [release-qa.md](release-qa.md). 실제 기기는 남음 |
| 안드로이드 앱 만들기와 검사 | `npm run android:check`. 에뮬레이터 결과는 [android-devices.md](android-devices.md) |
| 배포 점검과 동작 확인 스크립트 | `scripts/release-guard.test.mjs`. Cloudflare에는 접속해 보지 않음 |

## 처음 준비할 때

1. `npx wrangler login`으로 배포할 계정에 로그인하고 `CLOUDFLARE_ACCOUNT_ID` 환경 변수를 정한다. 이 값은 저장소에 적지 않는다.
2. `npx wrangler d1 create baccarat-scoreboard-preview`와 `...-production`으로 D1을 두 개 만들고 `wrangler.jsonc`의 가짜 ID를 바꾼다.
3. `npx wrangler pages project create baccarat-scoreboard --production-branch main`으로 프로젝트를 만든다.
4. 환경마다 **서로 다른** `AUTH_SECRET`과 메일 설정(`RESEND_API_KEY`, `EMAIL_FROM`)을 넣는다: `openssl rand -hex 32`로 만든 값을 `npx wrangler pages secret put AUTH_SECRET --project-name baccarat-scoreboard --env preview`에 입력하고, `RESEND_API_KEY`와 `EMAIL_FROM`도 등록한다. 운영도 새 값으로 반복한다. 비밀값은 다시 읽을 수 없어 스크립트가 같은 값인지 확인하지 못한다.
5. 미리보기 주소는 누구나 열 수 있다. 법률 검토 전에는 Cloudflare Access로 막는다. 그러면 배포 스크립트의 동작 확인도 막히므로 Access에서 서비스 토큰을 만들어 이 주소에 Service Auth 정책으로 허용하고, `CLOUDFLARE_ACCESS_CLIENT_ID`와 `CLOUDFLARE_ACCESS_CLIENT_SECRET` 환경 변수에 넣는다. 이 값도 저장소에 적지 않는다.

## 배포 순서

| 단계 | 명령 |
|---|---|
| 점검만 하기 | `npm run release:check -- preview` (Cloudflare에 접속하지 않으려면 `--local` 추가). "알림"은 배포를 막지 않지만 읽고 넘어간다 |
| 미리보기 배포 | `npm run release:deploy -- preview` (main이 아닌 브랜치에서) |
| 동작 확인만 다시 | `npm run release:smoke -- <주소>` (`CF-Connecting-IP` 위조 제한까지 확인하려면 `--verify-ip-limit` 추가) |
| 운영 배포 | `npm run release:deploy -- production` (main, 커밋하지 않은 변경 없음, 사람이 확인) |

미리보기를 배포한 뒤 한 번은 `npm run release:smoke -- <주소> --verify-ip-limit`를 실행해 `cf-connecting-ip` 헤더 위조로 요청 제한을 피할 수 없는지 확인한다.

### 정기 삭제 Worker

만료된 세션, 로그인 코드, 요청 제한 기록과 지운 지 30일이 지난 슈를 한 시간마다 지운다. 사이트와 따로 배포하며, 환경마다 처음 한 번과 `workers/`를 고쳤을 때만 한다. 사이트를 먼저 배포해 표를 만든 뒤에 한다.

1. D1을 만들 때 받은 ID를 `workers/maintenance/wrangler.jsonc`에도 넣는다. 루트의 `wrangler.jsonc`와 다르면 `npm test`가 실패한다.
2. `npx wrangler deploy --config workers/maintenance/wrangler.jsonc --env preview`로 배포한다. 운영은 `--env production`이며 사람이 실행한다.
3. 한 시간 뒤 대시보드 → Workers → `baccarat-scoreboard-maintenance-<환경>`의 로그에 `cleanup done`이 있는지 본다. 실패하면 오류로 남고 다음 시간에 다시 지운다.

`release:check`와 `release:deploy`는 그 환경에 이 Worker가 없으면 알린다. 막지는 않는다. 예약이 켜져 있는지와 최신 코드인지는 보지 않으므로 3번으로 확인한다.

지운 데이터는 D1 Time Travel로만 되돌릴 수 있다. 멈추려면 대시보드에서 Cron Trigger를 지운다.

### 서버 오류 보기

`npx wrangler pages deployment tail --project-name baccarat-scoreboard --environment <환경>`을 켜 두면 서버 쪽 실패가 `api error <메서드> <코드>` 한 줄로 나온다. 이메일, 주소, 기록 내용은 나오지 않는다.

| 코드 | 뜻 |
|---|---|
| `EMAIL_UNAVAILABLE` | 로그인 메일을 보내지 못함. Resend 상태와 `RESEND_API_KEY`, `EMAIL_FROM` 확인 |
| `NOT_CONFIGURED` | `AUTH_SECRET`이 없거나 짧음. 확률 실험 API를 부른 때에도 나옴 |
| `DECISION_UNAVAILABLE` | 확률 실험의 영상 분석을 Google에서 받지 못함. `GCP_*` 값을 넣은 서버에서만 나온다. 배포한 환경에서 보이면 영상을 Google로 보낼 수 있는 상태이므로 `GCP_PROJECT_ID`, `GCP_CLIENT_EMAIL`, `GCP_PRIVATE_KEY`를 지운다 |
| `RATE_LIMITED` | 요청 제한에 걸림. 갑자기 늘면 공격이거나 한도가 좁은 것. 확률 실험의 큰 영상이 한꺼번에 몰려도 나옴 |
| 그 밖의 이름(`Error`, `TypeError` 등) | 예상하지 못한 오류 |

이 로그는 보고 있는 동안만 나온다. 쌓아 두고 알림을 받는 방법은 계정을 만든 뒤 정한다.

## Google Play에 올릴 파일

`npm run android:check`가 `apps/android/app/build/outputs/bundle/release/app-release.aab`를 만든다. 키를 넣지 않으면 서명되지 않은 파일이라 올릴 수 없다.

1. 업로드 키를 한 번만 만든다: `keytool -genkeypair -v -keystore <저장소 밖의 경로>/upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000`. 비밀번호는 명령에 적지 않고 물을 때 입력한다.
2. 키 파일과 비밀번호를 서로 다른 안전한 곳에 백업한다. 저장소, 메신저, CI 로그에 남기지 않는다.
3. Play Console에서 Play 앱 서명을 켠다. 앱 서명 키는 Google이 보관하고 위의 키는 올릴 때만 쓴다. 그래서 업로드 키를 잃어도 다시 등록할 수 있다.
4. `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`와 `ANDROID_SERVER_ORIGIN`을 넣고 `npm run android:check`를 다시 실행한다. `ANDROID_KEYSTORE_*`와 `ANDROID_KEY_*` 가운데 하나라도 없으면 오류 없이 서명하지 않은 파일이 나온다.
5. `jarsigner -verify apps/android/app/build/outputs/bundle/release/app-release.aab`가 `jar verified`라고 하는지 본다.
6. 올릴 때마다 `apps/android/app/build.gradle`의 `versionCode`를 올린다. 같은 번호는 받지 않는다.

`applicationId`는 한 번 올리면 바꿀 수 없으므로 서비스명과 도메인(H-07)을 정한 뒤에 올린다.

## 되돌리는 방법

| 문제 | 방법 |
|---|---|
| 화면이나 API가 잘못됨 | Cloudflare 대시보드 → Pages → 프로젝트 → Deployments에서 이전 운영 배포의 "Rollback". DB는 바뀌지 않는다 |
| DB 변경이 잘못됨 | 배포된 마이그레이션 파일은 고치지 않는다. 바로잡는 새 파일을 추가한다. 데이터가 망가졌으면 D1 Time Travel(`wrangler d1 time-travel restore`)로 되돌린다. 그 뒤에 저장된 기록은 서버에서 사라지지만 기기에는 남는다. 되돌린 다음 `AUTH_SECRET`을 바꾸고 `sessions` 표를 비운다. 그러면 계정 ID가 바뀌어, 기기가 다음에 로그인할 때 받은 곳을 잊고 처음부터 다시 맞춘다. 이렇게 하지 않으면 되돌린 뒤의 판 번호가 우연히 같아 기기의 판이 올라가지 않을 수 있다 |
| 비밀값이 새어 나감 | `AUTH_SECRET`을 바꾼다. 진행 중이던 로그인 코드는 못 쓰게 된다. 로그인된 세션은 이 값을 쓰지 않으므로 `sessions` 표도 비운다. 계정 ID가 바뀌므로 기기는 다음에 로그인할 때 처음부터 다시 맞춘다 |
| 오래된 화면이 계속 보임 | 앱을 열면 뒤에서 새 버전을 받는다. "새 버전 적용"을 누르거나 앱의 탭을 모두 닫았다가 다시 열면 바뀐다. 되돌린 배포와 `_headers`만 바꾼 배포도 새 버전으로 받는다 |

## 남은 위험

- [security.md](security.md)의 "남은 위험" 전부
- 라이브 사이트의 약관이 화면 인식을 금지할 수 있다 (PRD 8장). 자동 기록을 내기 전에 확인한다
- Google Play가 도박 관련 앱으로 보고 거절할 수 있다. 정책 문의(H-06)가 먼저다
- 안드로이드 앱에 든 웹은 서버에 배포해도 바뀌지 않는다. 고치려면 앱을 새로 내보내야 한다. 자동 인식은 `ANDROID_SERVER_ORIGIN`을 넣고 만든 앱만 서버의 `/config/profiles.json`으로 끌 수 있고, 넣지 않은 앱은 새로 내보내야 끌 수 있다
