# 04. 데이터베이스 설계

## 1. 저장 위치

| 데이터 | 기기 (IndexedDB) | 서버 (D1) |
|---|---|---|
| 슈와 판 기록 | 항상 | 로그인한 경우 |
| 설정, 화면 영역 | 항상 | 저장하지 않음 |
| 화면 영상과 이미지 | **저장하지 않음** | **저장하지 않음** |
| 계정, 세션 | 계정 ID와 이메일, 코드를 보낸 이메일과 만료 시각. 로그인 값은 웹에서는 쿠키에만, 안드로이드 앱에서는 Android Keystore의 키로 암호화한 저장소에만 있음 | 저장 |

판을 처음 저장하면 브라우저에 이 사이트의 저장소를 지우지 말아 달라고 한 번 요청한다(`navigator.storage.persist`). 요청하지 않거나 거절되면 디스크가 찰 때 브라우저가 기록을 통째로 지울 수 있다.

## 2. ERD

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : has
    USERS ||--o{ SHOES : owns
    USERS ||--o| ENTITLEMENTS : has
    USERS {
        text id PK
        text email UK
        text locale
        int shoe_count
    }
    SESSIONS {
        text token_hash PK
        text user_id FK
        text client
        int expires_at
    }
    SHOES {
        text user_id PK
        text id PK
        text rounds_json
        int round_count
        int revision
        int deleted_at
    }
    ENTITLEMENTS {
        text user_id PK
        text plan
        int valid_until
    }
    LOGIN_CODES {
        text id PK
        text email_hash
        text code_hash
        int attempts
    }
    RATE_LIMITS {
        text subject_hash PK
        text bucket PK
        int request_count
    }
```

## 3. 서버 스키마

기준 저장소의 리더보드 테이블은 쓰지 않는다. 새 D1에 `0001_initial.sql`부터 시작한다. 아래 SQL은 SQLite와 로컬 D1에서 생성, 충돌 감지, 계정 삭제 연동을 확인했다.

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND length(email) BETWEEN 3 AND 254),
  locale TEXT NOT NULL DEFAULT 'ko' CHECK (locale IN ('ko', 'en', 'zh-Hans')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE login_codes (
  id TEXT PRIMARY KEY NOT NULL,
  email_hash TEXT NOT NULL CHECK (length(email_hash) = 64),
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX idx_login_codes_email ON login_codes (email_hash, created_at DESC);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  client TEXT NOT NULL CHECK (client IN ('web', 'android')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX idx_sessions_user ON sessions (user_id);

CREATE TABLE shoes (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (length(id) = 36),
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 60),
  status TEXT NOT NULL CHECK (status IN ('active', 'closed')),
  rounds_json TEXT NOT NULL CHECK (json_valid(rounds_json) AND length(rounds_json) <= 65536),
  round_count INTEGER NOT NULL CHECK (round_count BETWEEN 0 AND 200),
  schema_version INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (user_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX idx_shoes_sync ON shoes (user_id, updated_at, id);

CREATE TABLE entitlements (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
  valid_until INTEGER,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE rate_limits (
  subject_hash TEXT NOT NULL CHECK (length(subject_hash) = 64),
  bucket TEXT NOT NULL CHECK (bucket IN ('code-request', 'code-verify', 'sync-write', 'sync-read', 'sync-ip', 'predict')),
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 1),
  PRIMARY KEY (subject_hash, bucket)
) STRICT, WITHOUT ROWID;
```

시각은 모두 UTC 기준 밀리초 정수다.

배포한 마이그레이션은 고치지 않고 새 파일을 더한다. `0002`~`0006` 마이그레이션이 더한 것은 다음과 같다.

- `users.shoe_count`: 계정마다 저장한 슈의 수. 트리거가 맞춰 두므로 한도(10,000개)를 확인할 때 슈를 세지 않는다. 삭제 표시만 한 슈도 센다.
- 만료된 행을 지울 때 쓰는 색인(`idx_shoes_deleted`, `idx_shoes_deleted_at`, `idx_login_codes_expiry`, `idx_sessions_expiry`, `idx_rate_limits_window`). 없으면 요청이나 정기 삭제마다 표 전체를 읽어 D1의 하루 읽기 한도를 빨리 쓴다.
- `rate_limits.bucket`: 동기화 읽기(`sync-read`), IP 전체 제한(`sync-ip`), 영상 분석 실험(`predict`) 버킷을 단계별로 추가했다.

## 4. 판을 한 칸에 저장하는 이유

판 기록은 `shoes.rounds_json` 한 칸에 묶어 저장한다.

- 한 슈는 항상 통째로 읽고 쓰며, 보통 60~85판으로 작다.
- 한 번의 갱신으로 전체 판과 `revision`이 함께 바뀌어 중간 상태가 생기지 않는다.
- 판별 서버 통계는 첫 출시에 없다. 필요해지면 별도 집계 테이블을 추가한다.

```json
{
  "v": 1,
  "rounds": [
    { "id": "01J...", "w": "B", "pp": 0, "bp": 1, "s": "a", "t": 1798006678290 }
  ]
}
```

| 키 | 의미 | 값 |
|---|---|---|
| `w` | 결과 | `B`, `P`, `T` |
| `pp`, `bp` | 플레이어 페어, 뱅커 페어 | `0`, `1` |
| `c` | 인식한 카드 값 (선택) | 딜 순서의 `0`~`9` 정수 4~6개 배열 |
| `s` | 입력 방식 | `m` 수동, `a` 자동, `c` 확인됨 |
| `t` | 기록 시각 | 밀리초 |

서버는 형식, 허용 값, ID 중복, `round_count` 일치를 검사한 뒤 저장한다.

- 판 ID는 영문, 숫자, `_`, `-`로 1~64자다. 이 범위면 200판을 채워도 65,536자를 넘지 않는다. 슈 ID는 UUID다.
- 모르는 키가 있으면 거절한다.
- `conflictOf`는 서버로 보내지 않는다. 사용자가 내려받는 JSON에는 사본을 구분할 수 있게 넣는다.

### 형식을 늘릴 때

예전 앱은 새 형식의 슈를 읽지 못한다. 그런 슈는 건너뛰고 커서를 옮기되, 그때 알던 형식(`SYNC_FORMAT`)을 `sync` 항목에 적어 둔다. 모르는 버전이었으면 그 `schemaVersion`도 적는다. 업데이트해서 아는 형식이 달라지면 처음부터 다시 받는다. 이 동작이 깨지지 않게 다음을 지킨다.

- 없어도 되는 값은 선택 키로 더하고 버전은 그대로 둔다. 키는 `packages/core/src/shoeFormat.ts`의 키 목록에 넣는다. `SYNC_FORMAT`은 그 목록에서 만들어지므로 따로 올릴 번호가 없다.
- 꼭 있어야 하는 키를 더하거나, 키를 빼거나, 이미 있는 키의 뜻이나 허용 값을 바꿀 때는 `schemaVersion`을 올린다. 버전이 그대로면 예전 앱은 깨진 슈로 보고, 적어 두지 않은 채 지나간다. 지금 서버는 `schemaVersion`을 늘 1로 돌려주므로 서버도 함께 고친다.
- 서버를 앱보다 먼저 배포한다. 서버도 같은 검증을 써서, 모르는 키가 든 슈는 400으로 거절한다.
- 새 키가 든 슈를 저장한 뒤에는 그 키를 모르는 서버로 되돌리지 않는다. 그런 서버는 그 슈를 목록에서 빼고 커서만 옮기므로, 그사이 맞춘 앱은 빠진 슈가 있는지 알 수 없다.
- 새 키를 모두 채운 200판도 65,536자를 넘지 않는지 시험으로 확인한다.

## 5. 주요 쿼리

**저장:** 변경된 행이 0개면 충돌로 처리한다.

```sql
UPDATE shoes
SET title = ?, status = ?, rounds_json = ?, round_count = ?,
    revision = revision + 1, updated_at = ?
WHERE user_id = ? AND id = ? AND revision = ? AND deleted_at IS NULL;
```

**변경분 가져오기:** 시각이 같은 행을 빠뜨리지 않도록 ID까지 비교한다.

```sql
SELECT id, title, status, rounds_json, round_count, revision,
       started_at, updated_at, deleted_at
FROM shoes
WHERE user_id = ? AND (updated_at, id) > (?, ?)
ORDER BY updated_at, id
LIMIT 50;
```

`updated_at`은 기기 시각이 아니라 서버 시각으로 기록한다. 동시에 처리된 요청이 늦게 저장되는 경우에 대비해, 앱은 마지막 커서보다 5초 앞에서부터 다시 가져오고 `revision`으로 중복을 거른다.

**받은 슈를 기기에 반영하기:** 기기의 내용, 받은 내용, 둘이 마지막으로 같았던 내용(`outbox.base`)을 견준다. 판과 이름을 따로 본다.

| 두 기기가 한 일 | 결과 |
|---|---|
| 한쪽만 바꿨다 | 바꾼 쪽을 따른다. 슈를 닫거나 다시 연 것만으로는 판을 바꾼 것이 아니다 |
| 한쪽이 다른 쪽의 판 뒤에 이어 적었다 | 판이 더 많은 쪽을 따른다 |
| 판을 서로 다르게 바꿨다 | 받은 것을 원래 ID에 두고, 기기의 판은 새 ID의 사본(`conflictOf`)으로 옮긴다. 합치지 않는다 |
| 한쪽이 지우고 다른 쪽이 고쳤다 | 고친 것이 남는다. 기기에서 고쳤으면 사본으로 남고, 다른 기기에서 고쳤으면 목록에 다시 보인다. 되돌리기를 기다리는 동안 이름만 바뀐 것은 지운 쪽을 따른다 |
| 기기에서 지우고 되돌리기를 기다리는데, 서버에서도 지워졌거나 판이 서로 다르게 바뀌었다 | 정해질 때까지 반영하지 않고 커서도 옮기지 않는다 |

## 6. 기기 저장소

| 저장소 | 키 | 내용 |
|---|---|---|
| `shoes` | `id` | 슈 전체. `updatedAt`, `status`, `startedAt` 색인 |
| `settings` | `key` | 언어, 표시 문자, 배치, 안내 확인 여부. `writer` 키에는 지금 기록하는 탭의 토큰을 둔다 (화면에 쓰지 않음). `sync` 키에는 서버가 준 계정 ID, 로그인한 이메일, 만료 여부, 받은 곳까지의 커서, 마지막 동기화 시각, 읽지 못해 건너뛴 슈가 있으면 그때 알던 형식과 그 슈의 버전을 둔다 |
| `calibrations` | `id` | 화면 프로필, 비율로 저장한 영역, 창 크기 |
| `outbox` | `shoeId` | 서버로 보낼 변경. 슈마다 최신 것만 유지. `base`에는 서버와 마지막으로 같았던 판과 이름을(지울 때도), `sent`에는 마지막으로 보낸 판과 이름을 둔다. 서버가 409로 거절했으면 `sent`에 `isRefused`를 표시한다 |

`shoes`와 `outbox`는 하나의 트랜잭션으로 기록한다. 그래야 저장된 변경이 동기화에서 빠지지 않는다.

- 응답을 받지 못한 요청은 서버에 저장됐을 수도 있다. 다음 동기화 때 서버 슈가 `sent`와 같거나 `sent`에 이어 적은 것이면 저장된 것으로 본다. `revision`이 하나만 올랐거나 409로 거절됐으면 저장되지 않은 것으로 본다. 알 수 없으면 `base`와 `sent`를 모두 기준으로 견주어, 답이 같을 때만 한쪽을 고르고 다르면 사본을 만든다.
- 삭제를 보낼 때 서버의 판과 이름이 마지막으로 같았던 것 그대로면 `revision`이 올랐어도 지운다. 바뀌었으면 되살린다.
- 이름은 사본을 만들지 않고 고른다. 이름이 올라갔는지 모르는데 서버의 이름이 보내기 전 그대로면, 올라가지 않은 사이 다른 기기가 열고 닫기만 한 것인지 올라간 이름을 지운 것인지 구별할 수 없다. 이 기기에서 붙인 이름을 지킨다. 그래서 응답을 잃은 사이 다른 기기에서 지운 이름은 되살아날 수 있다.
- 동기화를 시작할 때마다 되돌릴 시간이 지난 숨긴 슈를 먼저 정리한다. 지우던 탭이 닫혀도 삭제가 끝난다. 되돌리기 알림이 떠 있는 슈는 정리하지 않는다. 알림을 띄운 탭이 슈마다 Web Locks 잠금을 쥐고 있고, 탭이 닫히면 저절로 풀린다.
- 지난번과 다른 계정으로 로그인하면 모든 슈를 처음 올리는 것으로 되돌린다. 계정은 서버가 주는 ID로 견준다. 계정을 지우고 같은 이메일로 다시 만들거나 서버를 되돌리면서 `AUTH_SECRET`을 바꾸면 ID가 달라져, 옛 `revision`과 커서를 쓰지 않는다.
- 다른 계정으로 되돌릴 때 올리지 않은 삭제는 버린다. 그래서 삭제를 올리지 않은 채 다른 계정을 썼다가 돌아오면 지운 슈가 다시 내려온다. 그런 일이 드물어 계정마다 삭제를 따로 기억하지 않는다. 마지막으로 같았던 내용도 잊으므로, 돌아왔을 때 한쪽이 이어 적은 모양이면 긴 쪽을 고른다. 그사이 다른 기기에서 되돌린 판은 되살아날 수 있고, 지운 슈는 사본으로 남을 수 있다.
- 백업 파일을 가져올 때는 기기의 슈를 바꾸지 않는다. 기기의 슈가 백업의 판을 모두 담고 있으면 건너뛰고, 같은 ID인데 판이 다르면 새 ID의 사본(`conflictOf`)으로 넣는다. 되돌리기를 기다리는 슈나 아직 올리지 않은 삭제와 ID가 겹치면 새 ID를 쓴다. 넣은 슈는 닫힌 채로, `revision` 0으로 두어 처음 올리는 슈처럼 동기화한다. 서버에서 이미 지운 슈면 동기화가 새 ID로 바꾼다.
- 기기 기록을 모두 지우면 커서도 비운다. 로그인한 상태면 서버의 슈를 처음부터 다시 받는다.
- 연결이 끊기면(사파리가 저장 프로세스를 끝냈거나 사용자가 사이트 데이터를 지움) 다시 열고 하던 저장을 한 번 더 한다.
- 로그인 코드를 받은 이메일은 IndexedDB가 아니라 `localStorage`에 코드가 만료될 때까지 둔다. 메일 앱에 다녀오는 사이 화면이 다시 열려도 받은 코드를 넣을 수 있다.
- 서버 계정은 지웠지만 이 기기의 정리를 마치지 못했다는 표시도 `localStorage`의 `baccarat-scoreboard:account-removed`에 둔다. 값은 `1`뿐이고 계정 정보는 없다. 이 표시가 있으면 새로고침한 뒤의 401을 로그인 만료로 알리지 않고, 남은 정리를 마치게 한다. 정리를 마치거나 새로 로그인하면 지운다. `localStorage`에 쓸 수 없으면 그 탭을 떠나지 않는 동안만 기억한다.

## 7. 보관과 삭제

| 데이터 | 기간 |
|---|---|
| 로그인 코드 | 만료 후 24시간 안에 삭제 |
| 세션 | 30일. 로그아웃 시 즉시 삭제 |
| 삭제한 슈 | 다른 기기에 알리기 위해 30일 보관 후 완전 삭제 |
| 계정 삭제 | 연결된 세션, 슈, 이용 권한을 즉시 삭제 |
| 요청 제한 기록 | 24시간 |

만료 데이터는 관련 요청이 올 때 지우고, 요청이 없어도 남지 않게 예약 Worker(`workers/maintenance`)가 한 시간마다 다시 지운다. Pages Functions에는 예약 실행이 없어 Worker를 따로 배포한다. 보관 기간은 법률 검토 후 확정한다. 기간을 바꾸면 `functions`와 `workers/maintenance`의 값을 함께 고친다.

## 8. 구독 추가 시

`entitlements`가 유일한 권한 기준이다. 결제사를 정하면 `subscriptions`와 결제 알림 중복 방지용 `payment_events`를 추가한다. 첫 출시에서는 모두 `free`이며, 행이 없어도 `free`로 본다.
