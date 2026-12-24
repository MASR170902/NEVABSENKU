-- Non-destructive additive migration for NEV Achievements
CREATE TABLE IF NOT EXISTS achievements (
  id VARCHAR(64) PRIMARY KEY,
  request_id VARCHAR(64) NULL UNIQUE,
  staff_id VARCHAR(64) NULL,
  status VARCHAR(20) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_achievements_owner (staff_id),
  INDEX idx_achievements_status (status)
) ENGINE=InnoDB;

CREATE INDEX IF NOT EXISTS idx_achievements_owner ON achievements (staff_id);
CREATE INDEX IF NOT EXISTS idx_achievements_status ON achievements (status);
