import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import vm from "node:vm";

process.env.NODE_ENV = "test";
process.env.NEV_NO_AUTO_START = "1";

const serverMod = await import("../server/index.mjs");
const { app, setPoolForTest, hashPassword } = serverMod;

/* =========================================================
   1. SCHEMA, MIGRATION, UI ROUTES & BACKUP CONFIG
========================================================= */
{
  const schemaSql = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
  const migrationSql = fs.readFileSync(new URL("../db/migrations/003-create-evaluation-forms.sql", import.meta.url), "utf8");
  const importerJs = fs.readFileSync(new URL("./import-legacy-json.mjs", import.meta.url), "utf8");
  const serverJs = fs.readFileSync(new URL("../server/index.mjs", import.meta.url), "utf8");
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const evalJs = fs.readFileSync(new URL("../evaluations.js", import.meta.url), "utf8");
  const staffMobileJs = fs.readFileSync(new URL("../staff-mobile.js", import.meta.url), "utf8");

  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS staff_evaluations\b/, "Legacy staff_evaluations table must remain preserved");
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS evaluation_forms\b/);
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS evaluation_responses\b/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS evaluation_forms\b/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS evaluation_responses\b/);
  assert.match(migrationSql, /uq_eval_resp_form_staff\s*\(form_id,\s*staff_id\)/);
  assert.match(migrationSql, /ON DELETE CASCADE/);
  assert.doesNotMatch(migrationSql, /\bDROP\s+TABLE\b|\bTRUNCATE\b/i, "Migration must be non-destructive");

  assert.match(importerJs, /EvaluationForms:\s*"evaluation_forms"/);
  assert.match(importerJs, /EvaluationResponses:\s*"evaluation_responses"/);
  assert.match(serverJs, /\["Evaluation Forms",\s*"SELECT id, creator_id, target_division, status, payload, updated_at FROM evaluation_forms ORDER BY id"\]/);
  assert.match(serverJs, /\["Evaluation Responses",\s*"SELECT id, request_id, form_id, staff_id, payload, submitted_at FROM evaluation_responses ORDER BY id"\]/);

  assert.match(html, /id="page-hrd-evaluations"/);
  assert.match(html, /id="page-staf-evaluations"/);
  assert.match(html, /"STAF":\[[^\]]*"staf-evaluations"/);
  assert.match(html, /"HRD":\[[^\]]*"hrd-evaluations"/);
  assert.doesNotMatch(html, /"KOOR KP":\[[^\]]*(hrd-evaluations|staf-evaluations)/);
  assert.match(html, /src="evaluations\.js\?v=\d+"/);
  assert.match(evalJs, /window\.loadHrdEvaluations/);
  assert.match(evalJs, /window\.loadStafEvaluations/);
  assert.match(evalJs, /eval-q-opt-input/);
  assert.match(evalJs, /eval-q-pie-svg/);
  assert.match(evalJs, /window\.NEVMandatoryEval/);
  assert.match(evalJs, /mandatoryEvalModal/);
  assert.match(evalJs, /evalCompleteModal/);
  assert.match(staffMobileJs, /page:"staf-evaluations"/);
  assert.match(staffMobileJs, /page:"hrd-evaluations"/);
  console.log("PASS [Schema/Migration/UI]: evaluation tables, UI routes, backup queries, and legacy safety verified.");
}

/* =========================================================
   2. TRANSACTIONAL MOCK POOL OR REAL MARIADB TEST DB
========================================================= */
function createMockDbState() {
  return {
    users: new Map(),
    auth_sessions: new Map(),
    login_attempts: new Map(),
    app_settings: new Map(),
    sessions: new Map(),
    attendance: new Map(),
    permits: new Map(),
    warnings: new Map(),
    evaluation_forms: new Map(),
    evaluation_responses: new Map(),
    audit_logs: []
  };
}

function cloneState(state) {
  return {
    users: new Map([...state.users.entries()].map(([k, v]) => [k, { ...v }])),
    auth_sessions: new Map([...state.auth_sessions.entries()].map(([k, v]) => [k, { ...v }])),
    login_attempts: new Map([...state.login_attempts.entries()].map(([k, v]) => [k, { ...v }])),
    app_settings: new Map([...state.app_settings.entries()].map(([k, v]) => [k, { ...v }])),
    sessions: new Map([...state.sessions.entries()].map(([k, v]) => [k, { ...v }])),
    attendance: new Map([...state.attendance.entries()].map(([k, v]) => [k, { ...v }])),
    permits: new Map([...state.permits.entries()].map(([k, v]) => [k, { ...v }])),
    warnings: new Map([...state.warnings.entries()].map(([k, v]) => [k, { ...v }])),
    evaluation_forms: new Map([...state.evaluation_forms.entries()].map(([k, v]) => [k, { ...v }])),
    evaluation_responses: new Map([...state.evaluation_responses.entries()].map(([k, v]) => [k, { ...v }])),
    audit_logs: state.audit_logs.slice()
  };
}

function createMockPool(rootState) {
  function runQuery(state, sql, params = []) {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q === "SELECT 1" || q.startsWith("CREATE TABLE IF NOT EXISTS")) return [[{ 1: 1 }], []];

    if (q.startsWith("SELECT failures, locked_until FROM login_attempts WHERE username_key =")) {
      const row = state.login_attempts.get(params[0]);
      return [row ? [row] : [], []];
    }
    if (q.startsWith("DELETE FROM login_attempts WHERE username_key =")) {
      state.login_attempts.delete(params[0]);
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("SELECT id, name, username, username_key, password_hash, role, division FROM users WHERE username_key =")) {
      const match = [...state.users.values()].find(u => u.username_key === params[0]);
      return [match ? [match] : [], []];
    }
    if (q.startsWith("SELECT payload FROM app_settings WHERE id =")) {
      const row = state.app_settings.get(params[0]);
      return [row ? [{ payload: row.payload }] : [], []];
    }
    if (q.startsWith("SELECT u.*, s.password_fingerprint, s.expires_at FROM auth_sessions s JOIN users u")) {
      const sess = state.auth_sessions.get(params[0]);
      if (!sess) return [[], []];
      const user = state.users.get(sess.user_id);
      return [user ? [{ ...user, password_fingerprint: sess.password_fingerprint, expires_at: sess.expires_at }] : [], []];
    }
    if (q.startsWith("SELECT id, name, username, username_key, password_hash, role, division FROM users")) {
      return [[...state.users.values()], []];
    }
    if (q.startsWith("SELECT payload, staff_id FROM evaluation_responses WHERE request_id =")) {
      const match = [...state.evaluation_responses.values()].find(r => r.request_id === params[0]);
      return [match ? [{ payload: match.payload, staff_id: match.staff_id }] : [], []];
    }
    if (q.startsWith("SELECT id, payload FROM evaluation_responses WHERE form_id = ? AND staff_id =") ||
        q.startsWith("SELECT id FROM evaluation_responses WHERE form_id = ? AND staff_id =")) {
      const match = [...state.evaluation_responses.values()].find(r => r.form_id === params[0] && r.staff_id === params[1]);
      return [match ? [{ id: match.id, payload: match.payload }] : [], []];
    }
    if (q.startsWith("DELETE FROM evaluation_responses WHERE form_id =")) {
      for (const [k, v] of state.evaluation_responses.entries()) {
        if (v.form_id === params[0]) state.evaluation_responses.delete(k);
      }
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("DELETE FROM auth_sessions WHERE token_hash =")) {
      state.auth_sessions.delete(params[0]);
      return [{ affectedRows: 1 }, []];
    }

    const selectByIdMatch = q.match(/^SELECT payload FROM (\w+) WHERE id = \?(?: FOR UPDATE)?$/);
    if (selectByIdMatch) {
      const row = state[selectByIdMatch[1]].get(params[0]);
      return [row ? [{ payload: row.payload }] : [], []];
    }
    const selectAllMatch = q.match(/^SELECT payload FROM (\w+)$/);
    if (selectAllMatch) {
      return [[...state[selectAllMatch[1]].values()].map(r => ({ payload: r.payload })), []];
    }

    const insertMatch = q.match(/^(INSERT INTO (\w+) \(([^)]+)\) VALUES \(([^)]+)\))/);
    if (insertMatch) {
      const table = insertMatch[2];
      const cols = insertMatch[3].split(",").map(s => s.trim());
      if (table === "audit_logs") {
        state.audit_logs.push(Object.fromEntries(cols.map((c, i) => [c, params[i]])));
        return [{ affectedRows: 1 }, []];
      }
      const row = Object.fromEntries(cols.map((c, i) => [c, params[i]]));
      if (table === "auth_sessions") {
        state.auth_sessions.set(row.token_hash, { ...row, expires_at: new Date(Date.now() + 86400_000) });
        return [{ affectedRows: 1 }, []];
      }
      if (table === "evaluation_responses" && !q.includes("ON DUPLICATE KEY UPDATE")) {
        const dupReq = row.request_id && [...state.evaluation_responses.values()].find(r => r.request_id === row.request_id);
        const dupPair = [...state.evaluation_responses.values()].find(r => r.form_id === row.form_id && r.staff_id === row.staff_id);
        if (dupReq || dupPair) {
          const err = new Error("Duplicate entry");
          err.code = "ER_DUP_ENTRY";
          throw err;
        }
      }
      state[table].set(row.id || row.token_hash || row.username_key, row);
      return [{ affectedRows: 1 }, []];
    }

    const deleteByIdMatch = q.match(/^DELETE FROM (\w+) WHERE id = \?$/);
    if (deleteByIdMatch) {
      state[deleteByIdMatch[1]].delete(params[0]);
      return [{ affectedRows: 1 }, []];
    }

    throw new Error("Unsupported mock SQL query: " + q);
  }

  return {
    execute(sql, params) { return Promise.resolve(runQuery(rootState, sql, params)); },
    query(sql, params) { return Promise.resolve(runQuery(rootState, sql, params)); },
    async getConnection() {
      let txSnapshot = null;
      return {
        execute(sql, params) { return Promise.resolve(runQuery(txSnapshot || rootState, sql, params)); },
        query(sql, params) { return Promise.resolve(runQuery(txSnapshot || rootState, sql, params)); },
        async beginTransaction() { txSnapshot = cloneState(rootState); },
        async commit() {
          if (txSnapshot) {
            for (const key of Object.keys(txSnapshot)) rootState[key] = txSnapshot[key];
            txSnapshot = null;
          }
        },
        async rollback() { txSnapshot = null; },
        release() {}
      };
    }
  };
}

let activeDb = null;
let mariadbPool = null;
let mockState = null;

if (process.env.TEST_MARIADB === "1") {
  const mysql = await import("mysql2/promise");
  const testDbName = process.env.TEST_DB_NAME || "nev_absenku_test";
  assert.notEqual(testDbName, "nev_absenku", "Refusing to run destructive test setup on production DB");
  mariadbPool = mysql.default.createPool({
    host: process.env.TEST_DB_HOST || "127.0.0.1",
    port: Number(process.env.TEST_DB_PORT || 3307),
    database: testDbName,
    user: process.env.TEST_DB_USER || "nev_app",
    password: process.env.TEST_DB_PASSWORD || "",
    multipleStatements: true,
    waitForConnections: true,
    connectionLimit: 10,
    charset: "utf8mb4",
    timezone: "Z"
  });
  const schemaSql = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
  const migrationSql = fs.readFileSync(new URL("../db/migrations/003-create-evaluation-forms.sql", import.meta.url), "utf8");
  await mariadbPool.query(schemaSql);
  await mariadbPool.query(migrationSql);
  for (const tbl of ["evaluation_responses", "evaluation_forms", "auth_sessions", "audit_logs", "users"]) {
    await mariadbPool.query(`DELETE FROM ${tbl}`);
  }
  setPoolForTest(mariadbPool);
  activeDb = {
    async seedUser(u) {
      await mariadbPool.execute(
        "INSERT INTO users (id, name, username, username_key, password_hash, role, division) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [u.id, u.name, u.username, u.username.toLowerCase(), hashPassword("TestPass123"), u.role, u.division]
      );
    },
    async seedAuthToken(userId, rawToken) {
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const user = (await mariadbPool.execute("SELECT password_hash FROM users WHERE id = ?", [userId]))[0][0];
      const fp = crypto.createHash("sha256").update(user.password_hash).digest("hex");
      await mariadbPool.execute(
        "INSERT INTO auth_sessions (token_hash, user_id, password_fingerprint, expires_at) VALUES (?, ?, ?, ?)",
        [tokenHash, userId, fp, new Date(Date.now() + 3600_000)]
      );
    },
    async getResponseCountForForm(formId) {
      const [rows] = await mariadbPool.execute("SELECT COUNT(*) AS count FROM evaluation_responses WHERE form_id = ?", [formId]);
      return Number(rows[0].count);
    },
    async getAuditLogs() {
      const [rows] = await mariadbPool.query("SELECT action, entity_type, entity_id FROM audit_logs ORDER BY id");
      return rows;
    }
  };
} else {
  mockState = createMockDbState();
  setPoolForTest(createMockPool(mockState));
  activeDb = {
    async seedUser(u) {
      mockState.users.set(u.id, {
        id: u.id, name: u.name, username: u.username,
        username_key: u.username.toLowerCase(), password_hash: hashPassword("TestPass123"),
        role: u.role, division: u.division
      });
    },
    async seedAuthToken(userId, rawToken) {
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const user = mockState.users.get(userId);
      const fp = crypto.createHash("sha256").update(user.password_hash).digest("hex");
      mockState.auth_sessions.set(tokenHash, {
        token_hash: tokenHash, user_id: userId, password_fingerprint: fp, expires_at: new Date(Date.now() + 3600_000)
      });
    },
    async getResponseCountForForm(formId) {
      return [...mockState.evaluation_responses.values()].filter(r => r.form_id === formId).length;
    },
    async getAuditLogs() {
      return mockState.audit_logs;
    }
  };
}

const hrd = { id: "U-HRD", name: "Admin HRD", username: "HRD001", role: "HRD", division: null };
const koor = { id: "U-KOOR", name: "Koor Net", username: "KOORNET", role: "KOOR KP", division: "Networking" };
const stafNet = { id: "U-STAF-NET", name: "Staf Networking", username: "109032500010", role: "STAF", division: "Networking" };
const stafCyber = { id: "U-STAF-CYB", name: "Staf Cyber", username: "109032500011", role: "STAF", division: "Cyber" };

for (const u of [hrd, koor, stafNet, stafCyber]) await activeDb.seedUser(u);

const TOKENS = {
  hrd: crypto.randomBytes(32).toString("hex"),
  koor: crypto.randomBytes(32).toString("hex"),
  stafNet: crypto.randomBytes(32).toString("hex"),
  stafCyber: crypto.randomBytes(32).toString("hex")
};
await activeDb.seedAuthToken(hrd.id, TOKENS.hrd);
await activeDb.seedAuthToken(koor.id, TOKENS.koor);
await activeDb.seedAuthToken(stafNet.id, TOKENS.stafNet);
await activeDb.seedAuthToken(stafCyber.id, TOKENS.stafCyber);

const server = http.createServer(app);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

async function callApi(action, authToken, data = {}) {
  const response = await fetch(baseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, authToken, data })
  });
  const body = await response.json();
  return { status: response.status, body };
}

try {
  /* =========================================================
     3. HRD CREATE FORMS & VALIDATION + NON-HRD REJECTIONS
  ========================================================= */
  assert.equal((await callApi("createEvaluationForm", TOKENS.stafNet, {
    title: "Staf Create", questions: [{ label: "Pertanyaan satu?", type: "text" }]
  })).status, 403, "STAF must not create evaluation forms");
  assert.equal((await callApi("createEvaluationForm", TOKENS.koor, {
    title: "Koor Create", questions: [{ label: "Pertanyaan satu?", type: "text" }]
  })).status, 403, "KOOR KP must not create evaluation forms");
  assert.equal((await callApi("getEvaluationForms", TOKENS.koor)).status, 403, "KOOR KP must be denied getEvaluationForms");

  // Validation failures
  assert.equal((await callApi("createEvaluationForm", TOKENS.hrd, { title: "AB", questions: [{ label: "Valid?", type: "text" }] })).status, 400);
  assert.equal((await callApi("createEvaluationForm", TOKENS.hrd, { title: "Tanpa Soal", questions: [] })).status, 400);
  assert.equal((await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Pilihan Kurang", questions: [{ label: "Pilih satu saja", type: "choice", options: ["Satu"] }]
  })).status, 400);

  // HRD creates 2 evaluation forms anytime
  const formAllRes = await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Evaluasi Kepengurusan Q1",
    description: "Silakan isi penilaian objektif mengenai program kerja.",
    targetDivision: "ALL",
    questions: [
      { id: "q-scale", label: "Bagaimana koordinasi antar divisi?", type: "scale", required: true },
      { id: "q-choice", label: "Kegiatan paling bermanfaat?", type: "choice", required: true, options: ["Ngoprek", "Rapat Rutin", "Bootcamp"] },
      { id: "q-text", label: "Saran perbaikan ke depan", type: "text", required: false }
    ]
  });
  assert.equal(formAllRes.status, 200);
  const formAll = formAllRes.body.form;
  assert.equal(formAll.status, "active");
  assert.equal(formAll.questions.length, 3);

  const formNetRes = await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Evaluasi Ngoprek Networking",
    description: "Khusus anggota divisi Networking.",
    targetDivision: "Networking",
    questions: [{ id: "q-net", label: "Kesesuaian materi praktikum", type: "scale", required: true }]
  });
  assert.equal(formNetRes.status, 200);
  const formNet = formNetRes.body.form;
  console.log("PASS [HRD Create Forms & RBAC]: multi-form creation, input validation, and STAF/KOOR blocks verified.");

  /* =========================================================
     4. STAF VISIBILITY, SUBMISSION & ANTI-LEAK ISOLATION
  ========================================================= */
  const netList = await callApi("getEvaluationForms", TOKENS.stafNet);
  assert.equal(netList.status, 200);
  assert.equal(netList.body.forms.length, 2, "Networking STAF must see ALL + Networking forms");

  const cyberList = await callApi("getEvaluationForms", TOKENS.stafCyber);
  assert.equal(cyberList.status, 200);
  assert.equal(cyberList.body.forms.length, 1, "Cyber STAF must NOT see Networking-only form");
  assert.equal(cyberList.body.forms[0].id, formAll.id);

  // Cyber STAF blocked from submitting to Networking-only form
  assert.equal((await callApi("submitEvaluationResponse", TOKENS.stafCyber, {
    requestId: "REQ-CYB-NET", formId: formNet.id, answers: [{ questionId: "q-net", value: 5 }]
  })).status, 403);

  // Invalid answers rejected
  assert.equal((await callApi("submitEvaluationResponse", TOKENS.stafNet, {
    requestId: "REQ-BAD-SCALE", formId: formAll.id,
    answers: [{ questionId: "q-scale", value: 6 }, { questionId: "q-choice", value: "Ngoprek" }]
  })).status, 400);
  assert.equal((await callApi("submitEvaluationResponse", TOKENS.stafNet, {
    requestId: "REQ-BAD-CHOICE", formId: formAll.id,
    answers: [{ questionId: "q-scale", value: 4 }, { questionId: "q-choice", value: "Opsi Palsu" }]
  })).status, 400);
  assert.equal((await callApi("submitEvaluationResponse", TOKENS.stafNet, {
    requestId: "REQ-MISSING-REQ", formId: formAll.id,
    answers: [{ questionId: "q-scale", value: 4 }]
  })).status, 400);

  // Valid submission by STAF Networking + idempotency + duplicate protection
  const subNet = await callApi("submitEvaluationResponse", TOKENS.stafNet, {
    requestId: "REQ-EVR-NET-1",
    formId: formAll.id,
    answers: [
      { questionId: "q-scale", value: 5 },
      { questionId: "q-choice", value: "Ngoprek" },
      { questionId: "q-text", value: "Materi sudah sangat baik." }
    ]
  });
  assert.equal(subNet.status, 200);
  assert.equal(subNet.body.response.staffId, stafNet.id);

  const dupSameReq = await callApi("submitEvaluationResponse", TOKENS.stafNet, {
    requestId: "REQ-EVR-NET-1",
    formId: formAll.id,
    answers: [
      { questionId: "q-scale", value: 5 },
      { questionId: "q-choice", value: "Ngoprek" }
    ]
  });
  assert.equal(dupSameReq.status, 200);
  assert.equal(dupSameReq.body.duplicate, true);

  assert.equal((await callApi("submitEvaluationResponse", TOKENS.stafNet, {
    requestId: "REQ-EVR-NET-2",
    formId: formAll.id,
    answers: [{ questionId: "q-scale", value: 1 }, { questionId: "q-choice", value: "Ngoprek" }]
  })).status, 409, "Same STAF cannot submit twice to the same evaluation form");

  // Privacy isolation: Cyber STAF never sees Networking STAF's answers
  const cyberAfterSub = await callApi("getEvaluationForms", TOKENS.stafCyber);
  assert.equal(cyberAfterSub.body.forms[0].responses, undefined, "STAF payload must never expose responses array");
  assert.equal(cyberAfterSub.body.forms[0].myResponse, null, "Cyber STAF myResponse must remain null");
  console.log("PASS [STAF Submit & Isolation]: division scoping, answer validation, idempotency, and response privacy verified.");

  /* =========================================================
     5. HRD STATUS TOGGLE, VIEW RESPONSES & CLEANUP DELETION
  ========================================================= */
  // HRD updates form while preserving question IDs
  const editRes = await callApi("updateEvaluationForm", TOKENS.hrd, {
    formId: formAll.id,
    title: "Evaluasi Akhir Semester (Revisi)",
    description: "Deskripsi diperbarui.",
    targetDivision: "ALL",
    questions: formAll.questions
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.body.form.title, "Evaluasi Akhir Semester (Revisi)");
  assert.equal((await callApi("updateEvaluationForm", TOKENS.stafNet, { formId: formAll.id, title: "Hack", targetDivision: "ALL", questions: formAll.questions })).status, 403);

  // Cyber STAF saves a partial draft -> status Proses (inProgressCount = 1, completedCount = 1)
  const draftCyb = await callApi("saveEvaluationDraft", TOKENS.stafCyber, {
    formId: formAll.id,
    answers: [{ questionId: "q-scale", value: 4 }]
  });
  assert.equal(draftCyb.status, 200);
  assert.equal(draftCyb.body.response.status, "draft");
  assert.ok(draftCyb.body.response.startedAt);
  assert.equal(draftCyb.body.response.submittedAt, null);

  const hrdDuringDraft = await callApi("getEvaluationForms", TOKENS.hrd);
  const formDuringDraft = hrdDuringDraft.body.forms.find(f => f.id === formAll.id);
  assert.equal(formDuringDraft.targetCount, 2);
  assert.equal(formDuringDraft.completedCount, 1);
  assert.equal(formDuringDraft.inProgressCount, 1);
  assert.equal(formDuringDraft.notStartedCount, 0);
  assert.equal(formDuringDraft.completedCount + formDuringDraft.inProgressCount + formDuringDraft.notStartedCount, formDuringDraft.targetCount);

  // HRD closes form -> Cyber STAF cannot save draft or submit while closed
  assert.equal((await callApi("updateEvaluationFormStatus", TOKENS.hrd, { formId: formAll.id, status: "closed" })).status, 200);
  assert.equal((await callApi("saveEvaluationDraft", TOKENS.stafCyber, { formId: formAll.id, answers: [{ questionId: "q-scale", value: 3 }] })).status, 400);
  assert.equal((await callApi("submitEvaluationResponse", TOKENS.stafCyber, {
    requestId: "REQ-CLOSED-1", formId: formAll.id,
    answers: [{ questionId: "q-scale", value: 4 }, { questionId: "q-choice", value: "Bootcamp" }]
  })).status, 400);

  // HRD reopens form -> Cyber STAF submits -> upgrades draft preserving startedAt & id!
  assert.equal((await callApi("updateEvaluationFormStatus", TOKENS.hrd, { formId: formAll.id, status: "active" })).status, 200);
  const subCyb = await callApi("submitEvaluationResponse", TOKENS.stafCyber, {
    requestId: "REQ-EVR-CYB-1", formId: formAll.id,
    answers: [{ questionId: "q-scale", value: 4 }, { questionId: "q-choice", value: "Bootcamp" }, { questionId: "q-text", value: "Saran esai panjang dari responden." }]
  });
  assert.equal(subCyb.status, 200);
  assert.equal(subCyb.body.response.id, draftCyb.body.response.id, "Submitting must upgrade existing draft row");
  assert.equal(subCyb.body.response.startedAt, draftCyb.body.response.startedAt, "Submitting must preserve original startedAt");
  assert.equal(subCyb.body.response.status, "submitted");
  assert.ok(subCyb.body.response.submittedAt);

  // Cannot save draft after already submitted
  assert.equal((await callApi("saveEvaluationDraft", TOKENS.stafCyber, { formId: formAll.id, answers: [{ questionId: "q-scale", value: 2 }] })).status, 409);

  const hrdView = await callApi("getEvaluationForms", TOKENS.hrd);
  assert.equal(hrdView.status, 200);
  const hrdFormAll = hrdView.body.forms.find(f => f.id === formAll.id);
  assert.equal(hrdFormAll.responses.length, 2, "HRD must view all staff responses across divisions");
  assert.equal(hrdFormAll.targetCount, 2);
  assert.equal(hrdFormAll.completedCount, 2);
  assert.equal(hrdFormAll.inProgressCount, 0);
  assert.equal(hrdFormAll.notStartedCount, 0);

  // STAF cannot delete responses or forms
  assert.equal((await callApi("deleteEvaluationResponse", TOKENS.stafNet, { responseId: subCyb.body.response.id })).status, 403);
  assert.equal((await callApi("deleteEvaluationForm", TOKENS.stafNet, { formId: formAll.id })).status, 403);

  // HRD deletes 1 individual response -> counts recomputed (completed: 1, notStarted: 1)
  assert.equal((await callApi("deleteEvaluationResponse", TOKENS.hrd, { responseId: subCyb.body.response.id })).status, 200);
  assert.equal(await activeDb.getResponseCountForForm(formAll.id), 1);
  const hrdAfterOneDel = (await callApi("getEvaluationForms", TOKENS.hrd)).body.forms.find(f => f.id === formAll.id);
  assert.equal(hrdAfterOneDel.completedCount, 1);
  assert.equal(hrdAfterOneDel.notStartedCount, 1);

  // HRD deletes entire evaluation form -> form + remaining responses cleaned up, formNet preserved
  assert.equal((await callApi("deleteEvaluationForm", TOKENS.hrd, { formId: formAll.id })).status, 200);
  assert.equal(await activeDb.getResponseCountForForm(formAll.id), 0, "Deleting form must delete all its responses");

  const hrdAfterDel = await callApi("getEvaluationForms", TOKENS.hrd);
  assert.equal(hrdAfterDel.body.forms.length, 1);
  assert.equal(hrdAfterDel.body.forms[0].id, formNet.id, "Unrelated evaluation form must stay intact");

  const logs = await activeDb.getAuditLogs();
  for (const expectedAction of ["evaluation_form.create", "evaluation_form.update", "evaluation_form.status", "evaluation_response.draft", "evaluation_response.submit", "evaluation_response.delete", "evaluation_form.delete"]) {
    assert.ok(logs.some(l => l.action === expectedAction), `Audit log must record ${expectedAction}`);
  }
  console.log("PASS [HRD Edit, Draft->Submit, Counts & Cleanup]: edit, draft tracking, upgrade, close/reopen, response counts, cascade delete, and audit logs verified.");

  /* =========================================================
     6. MANDATORY EVALUATIONS, SELECTED STAFF, PRIORITY & LOCK
  ========================================================= */
  // Validate SELECTED requires non-empty valid targetUserIds
  assert.equal((await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Target Kosong",
    targetDivision: "SELECTED",
    targetUserIds: [],
    mandatory: true,
    questions: [{ id: "q1", label: "Bagaimana?", type: "scale", required: true }]
  })).status, 400, "SELECTED without targetUserIds must be rejected");

  assert.equal((await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Tanggal Tidak Valid",
    targetDivision: "ALL",
    mandatory: true,
    dueDate: "2026-13-99",
    questions: [{ id: "q1", label: "Bagaimana?", type: "scale", required: true }]
  })).status, 400, "Invalid dueDate must be rejected");

  // Create two mandatory evaluations targeting ONLY stafNet (via SELECTED and later deadline / earlier deadline)
  const mandLaterRes = await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Evaluasi Wajib Later",
    targetDivision: "SELECTED",
    targetUserIds: [stafNet.id],
    mandatory: true,
    dueDate: "2026-12-31",
    questions: [{ id: "qm1", label: "Penilaian kinerja?", type: "scale", required: true }]
  });
  assert.equal(mandLaterRes.status, 200);
  const mandLater = mandLaterRes.body.form;
  assert.equal(mandLater.mandatory, true);
  assert.equal(mandLater.dueDate, "2026-12-31");
  assert.deepEqual(mandLater.targetUserIds, [stafNet.id]);

  const mandSoonRes = await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Evaluasi Wajib Urgent",
    targetDivision: "Networking",
    mandatory: true,
    dueDate: "2026-12-27",
    questions: [{ id: "qm2", label: "Kedisiplinan minggu ini?", type: "scale", required: true }]
  });
  assert.equal(mandSoonRes.status, 200);
  const mandSoon = mandSoonRes.body.form;

  // Non-targeted STAF (Cyber) must NOT be locked and must NOT see SELECTED/Networking mandatory forms
  const cyberPending = await callApi("getPendingMandatoryEvaluations", TOKENS.stafCyber);
  assert.equal(cyberPending.status, 200);
  assert.equal(cyberPending.body.mandatoryEvaluations.length, 0, "Cyber STAF must NOT be locked");
  assert.equal((await callApi("getAll", TOKENS.stafCyber)).status, 200, "Cyber STAF must retain full access");

  // Targeted STAF (Networking) IS locked -> login returns all: null + priority-sorted mandatoryEvaluations
  const netLoginRes = await callApi("login", "", { username: stafNet.username, password: "TestPass123", role: "STAF" });
  assert.equal(netLoginRes.status, 200);
  assert.equal(netLoginRes.body.ok, true);
  assert.equal(netLoginRes.body.all, null, "Locked STAF login must NOT expose dashboard data");
  assert.equal(netLoginRes.body.mandatoryEvaluations.length, 2);
  assert.equal(netLoginRes.body.mandatoryEvaluations[0].id, mandSoon.id, "Earliest dueDate must be first priority");
  assert.equal(netLoginRes.body.mandatoryEvaluations[1].id, mandLater.id);
  const netFreshToken = netLoginRes.body.authToken;

  // Backend 403 guard blocks protected actions for locked STAF
  for (const blockedAction of ["getAll", "addPermit", "getComplaints", "addAttendance"]) {
    const blocked = await callApi(blockedAction, netFreshToken, {});
    assert.equal(blocked.status, 403, `${blockedAction} must return 403 while mandatory eval is pending`);
    assert.equal(blocked.body.mandatoryEvaluationRequired, true);
    assert.equal(blocked.body.pendingEvaluations.length, 2);
  }

  // Allowed actions still succeed while locked
  const netForms = await callApi("getEvaluationForms", netFreshToken);
  assert.equal(netForms.status, 200);
  assert.equal(netForms.body.mandatoryEvaluations.length, 2);

  // Draft keeps STAF locked and updates status to "proses"
  const draftMand = await callApi("saveEvaluationDraft", netFreshToken, {
    formId: mandSoon.id,
    answers: [{ questionId: "qm2", value: 4 }]
  });
  assert.equal(draftMand.status, 200);
  const stillLocked = await callApi("getPendingMandatoryEvaluations", netFreshToken);
  assert.equal(stillLocked.body.mandatoryEvaluations.length, 2, "Draft must NOT unlock mandatory evaluation");
  assert.equal(stillLocked.body.mandatoryEvaluations[0].myStatus, "proses");
  assert.equal(stillLocked.body.mandatoryEvaluations[0].answeredCount, 1);

  // Submitting 1st mandatory reduces pending to 1 and stays locked
  const subMand1 = await callApi("submitEvaluationResponse", netFreshToken, {
    requestId: "REQ-MAND-1",
    formId: mandSoon.id,
    answers: [{ questionId: "qm2", value: 5 }]
  });
  assert.equal(subMand1.status, 200);
  assert.equal(subMand1.body.mandatoryEvaluations.length, 1);
  assert.equal(subMand1.body.mandatoryEvaluations[0].id, mandLater.id);
  assert.equal((await callApi("getAll", netFreshToken)).status, 403, "Must remain locked until ALL mandatory evals are submitted");

  // HRD closing the 2nd mandatory OR turning off mandatory unlocks STAF immediately
  assert.equal((await callApi("updateEvaluationFormStatus", TOKENS.hrd, { formId: mandLater.id, status: "closed" })).status, 200);
  assert.equal((await callApi("getPendingMandatoryEvaluations", netFreshToken)).body.mandatoryEvaluations.length, 0);
  assert.equal((await callApi("getAll", netFreshToken)).status, 200, "Closing mandatory form must unlock STAF");
  // Closed history still visible to targeted STAF
  const netHistory = await callApi("getEvaluationForms", netFreshToken);
  assert.ok(netHistory.body.forms.some(f => f.id === mandLater.id && f.status === "closed"), "Targeted STAF must still see closed evaluation history");

  // Reopen & turn mandatory=false -> must NOT re-lock
  assert.equal((await callApi("updateEvaluationFormStatus", TOKENS.hrd, { formId: mandLater.id, status: "active" })).status, 200);
  assert.equal((await callApi("getAll", netFreshToken)).status, 403, "Reopening active mandatory form re-locks STAF");
  assert.equal((await callApi("updateEvaluationForm", TOKENS.hrd, {
    formId: mandLater.id,
    title: "Evaluasi Opsional Kini",
    description: "",
    targetDivision: "SELECTED",
    targetUserIds: [stafNet.id],
    mandatory: false,
    dueDate: "2026-12-31",
    questions: mandLater.questions
  })).status, 200);
  assert.equal((await callApi("getAll", netFreshToken)).status, 200, "Setting mandatory=false must unlock STAF");

  // Cleanup mandatory test forms & logout works
  assert.equal((await callApi("logout", netFreshToken)).status, 200);
  assert.equal((await callApi("deleteEvaluationForm", TOKENS.hrd, { formId: mandSoon.id })).status, 200);
  assert.equal((await callApi("deleteEvaluationForm", TOKENS.hrd, { formId: mandLater.id })).status, 200);
  console.log("PASS [Mandatory Evaluations & Lock]: SELECTED targets, dueDate priority, login all:null, 403 guard, draft lock, auto-unlock on submit/close/optional verified.");

  /* =========================================================
     7. DRAFT, MULTI-DIV, DATE VALIDATION, SNAPSHOT, EXEMPT,
        EXPIRED AUTO-RELEASE, DUPLICATE & HRD SUMMARY
  ========================================================= */
  // Invalid date range: dueDate < startDate must fail
  assert.equal((await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Rentang Tanggal Terbalik",
    startDate: "2026-12-30",
    dueDate: "2026-12-20",
    questions: [{ id: "q-d1", label: "Validasi tanggal?", type: "scale", required: true }]
  })).status, 400);

  // DIVISIONS target requires non-empty array
  assert.equal((await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Multi Div Kosong",
    targetDivision: "DIVISIONS",
    targetDivisions: [],
    questions: [{ id: "q-d2", label: "Validasi divisi?", type: "scale", required: true }]
  })).status, 400);

  // Save as DRAFT -> NOT visible to STAF & does NOT lock STAF even if mandatory=true
  const draftFormRes = await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Evaluasi Draf Wajib",
    instructions: "Jawab sejujurnya.",
    targetDivision: "DIVISIONS",
    targetDivisions: ["Networking", "Cyber"],
    mandatory: true,
    status: "draft",
    startDate: "2026-12-26",
    dueDate: "2026-12-31",
    questions: [{ id: "q-dr1", label: "Kualitas bimbingan?", type: "scale", required: true }]
  });
  assert.equal(draftFormRes.status, 200);
  const draftForm = draftFormRes.body.form;
  assert.equal(draftForm.status, "draft");
  assert.equal(draftForm.targetSnapshotUserIds, null, "Draft must not snapshot targets yet");
  assert.equal((await callApi("getPendingMandatoryEvaluations", TOKENS.stafNet)).body.mandatoryEvaluations.length, 0);
  assert.equal((await callApi("getEvaluationForms", TOKENS.stafNet)).body.forms.some(f => f.id === draftForm.id), false, "Draft must be hidden from STAF");

  // Publish draft -> sets publishedAt & targetSnapshotUserIds & locks BOTH targeted divisions
  const pubRes = await callApi("updateEvaluationFormStatus", TOKENS.hrd, { formId: draftForm.id, status: "active" });
  assert.equal(pubRes.status, 200);
  assert.ok(pubRes.body.form.publishedAt);
  assert.deepEqual(pubRes.body.form.targetSnapshotUserIds.sort(), [stafCyber.id, stafNet.id].sort());
  assert.equal((await callApi("getPendingMandatoryEvaluations", TOKENS.stafNet)).body.mandatoryEvaluations.length, 1);
  assert.equal((await callApi("getPendingMandatoryEvaluations", TOKENS.stafCyber)).body.mandatoryEvaluations.length, 1);

  // HRD exempts stafNet -> stafNet unlocked immediately, stafCyber stays locked!
  assert.equal((await callApi("exemptEvaluationStaff", TOKENS.stafNet, { formId: draftForm.id, staffId: stafNet.id, exempted: true })).status, 403, "STAF must not exempt self");
  const exRes = await callApi("exemptEvaluationStaff", TOKENS.hrd, { formId: draftForm.id, staffId: stafNet.id, exempted: true });
  assert.equal(exRes.status, 200);
  assert.equal((await callApi("getPendingMandatoryEvaluations", TOKENS.stafNet)).body.mandatoryEvaluations.length, 0, "Exempted STAF must be unlocked");
  assert.equal((await callApi("getPendingMandatoryEvaluations", TOKENS.stafCyber)).body.mandatoryEvaluations.length, 1, "Non-exempted STAF stays locked");

  // HRD unexempts stafNet -> re-locked!
  assert.equal((await callApi("exemptEvaluationStaff", TOKENS.hrd, { formId: draftForm.id, staffId: stafNet.id, exempted: false })).status, 200);
  assert.equal((await callApi("getPendingMandatoryEvaluations", TOKENS.stafNet)).body.mandatoryEvaluations.length, 1);

  // Duplicate form creates a new DRAFT with fresh question IDs & zero responses
  assert.equal((await callApi("duplicateEvaluationForm", TOKENS.stafNet, { formId: draftForm.id })).status, 403, "STAF must not duplicate forms");
  const dupRes = await callApi("duplicateEvaluationForm", TOKENS.hrd, { formId: draftForm.id });
  assert.equal(dupRes.status, 200);
  assert.equal(dupRes.body.form.status, "draft");
  assert.notEqual(dupRes.body.form.id, draftForm.id);
  assert.match(dupRes.body.form.title, /\(Salinan\)$/);
  assert.notEqual(dupRes.body.form.questions[0].id, draftForm.questions[0].id);

  // Top summary counts unique target staff without double-counting
  const hrdSumRes = await callApi("getEvaluationForms", TOKENS.hrd);
  assert.equal(hrdSumRes.status, 200);
  assert.equal(hrdSumRes.body.summary.uniqueTargetStaff, 2, "Unique target staff must not double-count across evaluations");
  assert.equal(hrdSumRes.body.summary.draftForms, 1);

  // Expired mandatory evaluation MUST NOT trap STAF locked
  const expiredRes = await callApi("createEvaluationForm", TOKENS.hrd, {
    title: "Evaluasi Lewat Tenggat",
    targetDivision: "ALL",
    mandatory: true,
    startDate: "2020-01-01",
    dueDate: "2020-01-10",
    questions: [{ id: "q-exp", label: "Sudah lewat?", type: "scale", required: true }]
  });
  assert.equal(expiredRes.status, 200);
  const expId = expiredRes.body.form.id;
  assert.equal((await callApi("saveEvaluationDraft", TOKENS.stafNet, { formId: expId, answers: [{ questionId: "q-exp", value: 3 }] })).status, 400);
  // Only draftForm remains pending (expiredRes does NOT lock!)
  assert.deepEqual(
    (await callApi("getPendingMandatoryEvaluations", TOKENS.stafNet)).body.mandatoryEvaluations.map(p => p.id),
    [draftForm.id]
  );

  // Verify new audit log actions recorded
  const allLogs = await activeDb.getAuditLogs();
  for (const act of ["evaluation_form.draft", "evaluation_form.publish", "evaluation_form.duplicate", "evaluation_staff.exempt", "evaluation_staff.unexempt"]) {
    assert.ok(allLogs.some(l => l.action === act), `Audit log must record ${act}`);
  }

  // Cleanup
  for (const fid of [draftForm.id, dupRes.body.form.id, expId]) {
    assert.equal((await callApi("deleteEvaluationForm", TOKENS.hrd, { formId: fid })).status, 200);
  }
  console.log("PASS [Draft/Publish, Multi-Div, Snapshot, Exempt, Expired, Duplicate & Summary]: all HRD backend lifecycle cases verified.");
} finally {
  server.close();
  if (mariadbPool) await mariadbPool.end();
}
