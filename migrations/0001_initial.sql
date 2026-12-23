-- 첫 서버 스키마 (DB 설계 3장). 배포한 뒤에는 고치지 않고 새 파일을 추가한다.
-- 시각은 모두 UTC 밀리초 정수다.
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
  bucket TEXT NOT NULL CHECK (bucket IN ('code-request', 'code-verify', 'sync-write')),
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 1),
  PRIMARY KEY (subject_hash, bucket)
) STRICT, WITHOUT ROWID;
