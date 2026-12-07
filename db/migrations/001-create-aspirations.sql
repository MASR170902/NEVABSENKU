CREATE TABLE IF NOT EXISTS aspirations (
  id VARCHAR(64) PRIMARY KEY,
  request_id VARCHAR(64) NULL UNIQUE,
  staff_id VARCHAR(64) NULL,
  status VARCHAR(20) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_aspirations_owner (staff_id),
  INDEX idx_aspirations_status (status)
) ENGINE=InnoDB;
