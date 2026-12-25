-- 예측 API(/api/v1/predict) 요청 제한 버킷(predict)을 허용한다.
CREATE TABLE rate_limits_next (
  subject_hash TEXT NOT NULL CHECK (length(subject_hash) = 64),
  bucket TEXT NOT NULL CHECK (bucket IN ('code-request', 'code-verify', 'sync-write', 'sync-read', 'sync-ip', 'predict')),
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 1),
  PRIMARY KEY (subject_hash, bucket)
) STRICT, WITHOUT ROWID;

INSERT INTO rate_limits_next (subject_hash, bucket, window_started_at, request_count)
SELECT subject_hash, bucket, window_started_at, request_count FROM rate_limits;

DROP TABLE rate_limits;
ALTER TABLE rate_limits_next RENAME TO rate_limits;
CREATE INDEX idx_rate_limits_window ON rate_limits (window_started_at);
