CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  username VARCHAR(32) NOT NULL,
  username_key VARCHAR(32) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('STAF', 'KOOR KP', 'HRD') NOT NULL,
  division VARCHAR(40) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  password_fingerprint CHAR(64) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_auth_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_auth_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS login_attempts (
  username_key VARCHAR(64) PRIMARY KEY,
  failures INT UNSIGNED NOT NULL DEFAULT 0,
  locked_until DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(64) PRIMARY KEY,
  creator_id VARCHAR(64) NULL,
  division VARCHAR(40) NULL,
  event_date DATE NULL,
  active TINYINT(1) NOT NULL DEFAULT 0,
  attendance_submitted TINYINT(1) NOT NULL DEFAULT 0,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_sessions_creator (creator_id),
  INDEX idx_sessions_date (event_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS attendance (
  id VARCHAR(64) PRIMARY KEY,
  session_id VARCHAR(64) NULL,
  user_id VARCHAR(64) NULL,
  event_date DATE NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_attendance_session_user (session_id, user_id),
  INDEX idx_attendance_user (user_id),
  INDEX idx_attendance_date (event_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS permits (
  id VARCHAR(64) PRIMARY KEY,
  session_id VARCHAR(64) NULL,
  user_id VARCHAR(64) NULL,
  status VARCHAR(20) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_permits_owner (user_id),
  INDEX idx_permits_session (session_id),
  INDEX idx_permits_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS warnings (
  id VARCHAR(64) PRIMARY KEY,
  target_id VARCHAR(64) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_warnings_target (target_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS complaints (
  id VARCHAR(64) PRIMARY KEY,
  request_id VARCHAR(64) NULL UNIQUE,
  staff_id VARCHAR(64) NULL,
  status VARCHAR(20) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_complaints_owner (staff_id),
  INDEX idx_complaints_status (status)
) ENGINE=InnoDB;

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

CREATE TABLE IF NOT EXISTS staff_evaluations (
  id VARCHAR(64) PRIMARY KEY,
  staff_id VARCHAR(64) NULL,
  evaluator_id VARCHAR(64) NULL,
  period VARCHAR(32) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_evaluations_staff (staff_id),
  INDEX idx_evaluations_evaluator (evaluator_id),
  UNIQUE KEY uq_evaluation_period (staff_id, evaluator_id, period)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS evaluation_forms (
  id VARCHAR(64) PRIMARY KEY,
  creator_id VARCHAR(64) NULL,
  target_division VARCHAR(40) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_eval_forms_status (status),
  INDEX idx_eval_forms_division (target_division)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS evaluation_responses (
  id VARCHAR(64) PRIMARY KEY,
  request_id VARCHAR(64) NULL UNIQUE,
  form_id VARCHAR(64) NOT NULL,
  staff_id VARCHAR(64) NOT NULL,
  payload JSON NOT NULL,
  submitted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_eval_resp_form (form_id),
  INDEX idx_eval_resp_staff (staff_id),
  UNIQUE KEY uq_eval_resp_form_staff (form_id, staff_id),
  CONSTRAINT fk_eval_resp_form FOREIGN KEY (form_id) REFERENCES evaluation_forms(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS attendance_corrections (
  id VARCHAR(64) PRIMARY KEY,
  staff_id VARCHAR(64) NULL,
  status VARCHAR(20) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_corrections_owner (staff_id),
  INDEX idx_corrections_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS documents (
  id VARCHAR(64) PRIMARY KEY,
  status VARCHAR(20) NULL,
  payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_documents_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS profile_photos (
  user_id VARCHAR(64) PRIMARY KEY,
  media_id VARCHAR(64) NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS media (
  id VARCHAR(64) PRIMARY KEY,
  owner_id VARCHAR(64) NULL,
  mime_type VARCHAR(80) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  content LONGBLOB NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_media_owner (owner_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS app_settings (
  id TINYINT UNSIGNED PRIMARY KEY,
  payload JSON NOT NULL,
  CONSTRAINT chk_settings_singleton CHECK (id = 1)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  timestamp DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  actor_id VARCHAR(64) NULL,
  actor_name VARCHAR(100) NULL,
  actor_role VARCHAR(20) NULL,
  actor_division VARCHAR(40) NULL,
  action VARCHAR(64) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(64) NULL,
  summary VARCHAR(500) NOT NULL,
  INDEX idx_audit_timestamp (timestamp),
  INDEX idx_audit_actor (actor_id)
) ENGINE=InnoDB;

INSERT IGNORE INTO app_settings (id, payload)
VALUES (1, JSON_OBJECT(
  'officeLat', NULL,
  'officeLng', NULL,
  'radius', 100,
  'geofenceEnabled', FALSE
));
