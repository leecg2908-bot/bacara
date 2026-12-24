-- 계정마다 저장한 슈의 수. 새 슈를 받을 때마다 모두 세지 않고 한도를 확인한다.
ALTER TABLE users ADD COLUMN shoe_count INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER shoe_added AFTER INSERT ON shoes BEGIN
  UPDATE users SET shoe_count = shoe_count + 1 WHERE id = NEW.user_id;
END;
CREATE TRIGGER shoe_removed AFTER DELETE ON shoes BEGIN
  UPDATE users SET shoe_count = shoe_count - 1 WHERE id = OLD.user_id;
END;
UPDATE users SET shoe_count = (SELECT count(*) FROM shoes WHERE user_id = users.id);

-- 오래된 행을 지울 때 표를 모두 훑지 않는다.
CREATE INDEX idx_shoes_deleted ON shoes (user_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX idx_login_codes_expiry ON login_codes (expires_at);
CREATE INDEX idx_sessions_expiry ON sessions (expires_at);
CREATE INDEX idx_rate_limits_window ON rate_limits (window_started_at);
