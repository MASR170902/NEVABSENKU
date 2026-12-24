-- Non-destructive additive migration for HRD-STAF evaluation questionnaires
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
