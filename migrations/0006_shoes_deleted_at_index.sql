-- 정기 삭제 Worker가 모든 사용자의 30일 지난 삭제 슈를 범위 색인(SEARCH)으로 지우게 한다.
CREATE INDEX idx_shoes_deleted_at ON shoes (deleted_at) WHERE deleted_at IS NOT NULL;
