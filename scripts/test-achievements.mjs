import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";

process.env.NODE_ENV = "test";
process.env.NEV_NO_AUTO_START = "1";

const serverMod = await import("../server/index.mjs");
const { app, setPoolForTest, hashPassword } = serverMod;

function makeImageDataUrl(mimeType, payloadBytes = 32, tag = 0) {
  let header;
  if (mimeType === "image/jpeg") {
    header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  } else if (mimeType === "image/png") {
    header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  } else if (mimeType === "image/webp") {
    header = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1");
  } else {
    header = Buffer.from("RAW!");
  }
  const body = Buffer.alloc(Math.max(header.length, payloadBytes), tag & 0xff);
  header.copy(body, 0);
  return `data:${mimeType};base64,${body.toString("base64")}`;
}

/* =========================================================
   1. SCHEMA, MIGRATION, IMPORT & CONFIG VERIFICATION
========================================================= */
{
  const schemaSql = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
  const migrationSql = fs.readFileSync(new URL("../db/migrations/002-create-achievements.sql", import.meta.url), "utf8");
  const importerJs = fs.readFileSync(new URL("./import-legacy-json.mjs", import.meta.url), "utf8");
  const envExample = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  const composeYaml = fs.readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");
  const serverJs = fs.readFileSync(new URL("../server/index.mjs", import.meta.url), "utf8");

  for (const tbl of ["achievements", "media", "users", "audit_logs"]) {
    assert.match(schemaSql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tbl}\\b`), `schema.sql must define ${tbl}`);
  }
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS achievements\b/);
  assert.match(migrationSql, /idx_achievements_owner\s*\(staff_id\)/);
  assert.match(migrationSql, /idx_achievements_status\s*\(status\)/);
  assert.doesNotMatch(migrationSql, /\bDROP\s+TABLE\b|\bTRUNCATE\b/i, "Migration must be non-destructive");

  assert.match(importerJs, /Achievements:\s*"achievements"/);
  for (const key of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD", "PORT"]) {
    assert.match(envExample, new RegExp(`^${key}=`, "m"), `.env.example must include ${key}`);
    assert.match(composeYaml, new RegExp(`\\b${key}\\b`), `compose.yaml must configure ${key}`);
  }
  assert.match(serverJs, /\["Achievements",\s*"SELECT id, request_id, staff_id, status, payload, updated_at FROM achievements ORDER BY id"\]/);
  assert.match(serverJs, /\["Media",\s*"SELECT id, owner_id, mime_type, file_name, OCTET_LENGTH\(content\) AS size_bytes, created_at FROM media ORDER BY id"\]/);
  console.log("PASS [Schema/Migration/Config]: additive migration, indexes, backup queries, and server env verified.");
}

/* =========================================================
   2. TRANSACTIONAL MOCK POOL OR REAL MARIADB TEST DB
========================================================= */
function createMockDbState() {
  return {
    users: new Map(),
    auth_sessions: new Map(),
    login_attempts: new Map(),
    sessions: new Map(),
    attendance: new Map(),
    permits: new Map(),
    warnings: new Map(),
    complaints: new Map(),
    aspirations: new Map(),
    staff_evaluations: new Map(),
    attendance_corrections: new Map(),
    documents: new Map(),
    achievements: new Map(),
    evaluation_forms: new Map(),
    evaluation_responses: new Map(),
    profile_photos: new Map(),
    media: new Map(),
    app_settings: new Map([[1, JSON.stringify({ officeLat: null, officeLng: null, radius: 100, geofenceEnabled: false })]]),
    audit_logs: [],
    failNextAchievementInsert: false
  };
}

function cloneState(state) {
  return {
    users: new Map([...state.users.entries()].map(([k, v]) => [k, { ...v }])),
    auth_sessions: new Map([...state.auth_sessions.entries()].map(([k, v]) => [k, { ...v }])),
    login_attempts: new Map([...state.login_attempts.entries()].map(([k, v]) => [k, { ...v }])),
    sessions: new Map([...state.sessions.entries()].map(([k, v]) => [k, { ...v }])),
    attendance: new Map([...state.attendance.entries()].map(([k, v]) => [k, { ...v }])),
    permits: new Map([...state.permits.entries()].map(([k, v]) => [k, { ...v }])),
    warnings: new Map([...state.warnings.entries()].map(([k, v]) => [k, { ...v }])),
    complaints: new Map([...state.complaints.entries()].map(([k, v]) => [k, { ...v }])),
    aspirations: new Map([...state.aspirations.entries()].map(([k, v]) => [k, { ...v }])),
    staff_evaluations: new Map([...state.staff_evaluations.entries()].map(([k, v]) => [k, { ...v }])),
    attendance_corrections: new Map([...state.attendance_corrections.entries()].map(([k, v]) => [k, { ...v }])),
    documents: new Map([...state.documents.entries()].map(([k, v]) => [k, { ...v }])),
    achievements: new Map([...state.achievements.entries()].map(([k, v]) => [k, { ...v }])),
    evaluation_forms: new Map([...state.evaluation_forms.entries()].map(([k, v]) => [k, { ...v }])),
    evaluation_responses: new Map([...state.evaluation_responses.entries()].map(([k, v]) => [k, { ...v }])),
    profile_photos: new Map([...state.profile_photos.entries()].map(([k, v]) => [k, { ...v }])),
    media: new Map([...state.media.entries()].map(([k, v]) => [k, { ...v }])),
    app_settings: new Map([...state.app_settings.entries()]),
    audit_logs: state.audit_logs.slice()
  };
}

function createMockPool(rootState) {
  function runQuery(state, sql, params = []) {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q === "SELECT 1" || q.startsWith("CREATE TABLE IF NOT EXISTS")) return [[{ 1: 1 }], []];

    if (q.startsWith("SELECT u.*, s.password_fingerprint, s.expires_at FROM auth_sessions s JOIN users u")) {
      const sess = state.auth_sessions.get(params[0]);
      if (!sess) return [[], []];
      const user = state.users.get(sess.user_id);
      if (!user) return [[], []];
      return [[{ ...user, password_fingerprint: sess.password_fingerprint, expires_at: sess.expires_at }], []];
    }

    if (q.startsWith("SELECT payload, staff_id FROM achievements WHERE request_id =")) {
      const match = [...state.achievements.values()].find(r => r.request_id === params[0]);
      return [match ? [{ payload: match.payload, staff_id: match.staff_id }] : [], []];
    }
    if (q.startsWith("SELECT payload, staff_id FROM complaints WHERE request_id =")) {
      const match = [...state.complaints.values()].find(r => r.request_id === params[0]);
      return [match ? [{ payload: match.payload, staff_id: match.staff_id }] : [], []];
    }
    if (q.startsWith("SELECT payload, staff_id FROM aspirations WHERE request_id =")) {
      const match = [...state.aspirations.values()].find(r => r.request_id === params[0]);
      return [match ? [{ payload: match.payload, staff_id: match.staff_id }] : [], []];
    }

    if (q.startsWith("SELECT owner_id, mime_type, content FROM media WHERE id =")) {
      const m = state.media.get(params[0]);
      return [m ? [{ owner_id: m.owner_id, mime_type: m.mime_type, content: m.content }] : [], []];
    }
    if (q.startsWith("SELECT mime_type, file_name, content FROM media WHERE id =")) {
      const m = state.media.get(params[0]);
      return [m ? [{ mime_type: m.mime_type, file_name: m.file_name, content: m.content }] : [], []];
    }

    if (q.startsWith("INSERT INTO media")) {
      state.media.set(params[0], {
        id: params[0], owner_id: params[1], mime_type: params[2], file_name: params[3], content: params[4]
      });
      return [{ affectedRows: 1 }, []];
    }

    if (q.startsWith("DELETE FROM media WHERE id =")) {
      state.media.delete(params[0]);
      return [{ affectedRows: 1 }, []];
    }

    if (q.includes("FROM attendance WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.photo'))")) {
      const [mediaUrlA, mediaUrlP, mediaIdPP, mediaIdD, mediaUrlAch, mediaUrlCmp, mediaUrlAsp, mediaUrlW] = params;
      const usedInAtt = [...state.attendance.values()].some(r => JSON.parse(r.payload).photo === mediaUrlA);
      const usedInPerm = [...state.permits.values()].some(r => JSON.parse(r.payload).photo === mediaUrlP);
      const usedInPP = [...state.profile_photos.values()].some(r => r.media_id === mediaIdPP);
      const usedInDoc = [...state.documents.values()].some(r => r.payload.includes(mediaIdD));
      const usedInAch = [...state.achievements.values()].some(r => {
        const parsed = JSON.parse(r.payload);
        return (Array.isArray(parsed.photos) && parsed.photos.includes(mediaUrlAch)) || parsed.attachment?.mediaUrl === mediaUrlAch;
      });
      const usedInCmp = [...state.complaints.values()].some(r => {
        const photos = JSON.parse(r.payload).photos;
        return Array.isArray(photos) && photos.includes(mediaUrlCmp);
      });
      const usedInAsp = [...state.aspirations.values()].some(r => {
        const photos = JSON.parse(r.payload).photos;
        return Array.isArray(photos) && photos.includes(mediaUrlAsp);
      });
      const usedInWarn = [...state.warnings.values()].some(r => JSON.parse(r.payload).attachment?.mediaUrl === mediaUrlW);
      return [[(usedInAtt || usedInPerm || usedInPP || usedInDoc || usedInAch || usedInCmp || usedInAsp || usedInWarn) ? { in_use: 1 } : { in_use: 0 }], []];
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
      if (table === "achievements" && rootState.failNextAchievementInsert) {
        rootState.failNextAchievementInsert = false;
        throw new Error("Simulated achievement insert failure");
      }
      const row = Object.fromEntries(cols.map((c, i) => [c, params[i]]));
      if (table === "achievements" && !q.includes("ON DUPLICATE KEY UPDATE") && row.request_id) {
        const dup = [...state.achievements.values()].find(r => r.request_id === row.request_id);
        if (dup) {
          const err = new Error("Duplicate request_id");
          err.code = "ER_DUP_ENTRY";
          throw err;
        }
      }
      state[table].set(row.id, row);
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
  assert.notEqual(testDbName, "nev_absenku", "Refusing to run test cleanup on production DB");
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
  const migrationSql = fs.readFileSync(new URL("../db/migrations/002-create-achievements.sql", import.meta.url), "utf8");
  await mariadbPool.query(schemaSql);
  await mariadbPool.query(migrationSql);
  for (const tbl of ["auth_sessions", "login_attempts", "achievements", "attendance", "permits", "sessions", "warnings", "media", "audit_logs", "users"]) {
    await mariadbPool.query(`DELETE FROM ${tbl}`);
  }
  setPoolForTest(mariadbPool);
  activeDb = {
    isRealMariaDb: true,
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
    async seedMedia(id, ownerId, mime = "image/png") {
      await mariadbPool.execute(
        "INSERT INTO media (id, owner_id, mime_type, file_name, content) VALUES (?, ?, ?, ?, ?)",
        [id, ownerId, mime, "legacy-old.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]
      );
    },
    async seedAttendanceWithMedia(id, sessionId, userId, mediaId) {
      const payload = JSON.stringify({ id, sessionId, userId, date: "2026-12-01", photo: `nev-media://${mediaId}` });
      await mariadbPool.execute(
        "INSERT INTO attendance (id, session_id, user_id, event_date, payload) VALUES (?, ?, ?, ?, ?)",
        [id, sessionId, userId, "2026-12-01", payload]
      );
    },
    async getMediaIds() {
      const [rows] = await mariadbPool.query("SELECT id FROM media");
      return rows.map(r => r.id);
    },
    async getAuditLogs() {
      const [rows] = await mariadbPool.query("SELECT action, entity_type, entity_id, summary FROM audit_logs ORDER BY id");
      return rows;
    }
  };
} else {
  mockState = createMockDbState();
  setPoolForTest(createMockPool(mockState));
  activeDb = {
    isRealMariaDb: false,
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
    async seedMedia(id, ownerId, mime = "image/png") {
      mockState.media.set(id, {
        id, owner_id: ownerId, mime_type: mime, file_name: "legacy-old.png",
        content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      });
    },
    async seedAttendanceWithMedia(id, sessionId, userId, mediaId) {
      mockState.attendance.set(id, {
        id, session_id: sessionId, user_id: userId, event_date: "2026-12-01",
        payload: JSON.stringify({ id, sessionId, userId, date: "2026-12-01", photo: `nev-media://${mediaId}` })
      });
    },
    async getMediaIds() {
      return [...mockState.media.keys()];
    },
    async getAuditLogs() {
      return mockState.audit_logs;
    }
  };
}

const hrd = { id: "U-HRD", name: "HRD Admin", username: "HRD001", role: "HRD", division: null };
const koor = { id: "U-KOOR", name: "Koor Net", username: "KOORNET", role: "KOOR KP", division: "Networking" };
const stafA = { id: "U-STAFA", name: "Staf Alpha", username: "109032500001", role: "STAF", division: "Networking" };
const stafB = { id: "U-STAFB", name: "Staf Beta", username: "109032500002", role: "STAF", division: "Cyber" };

for (const u of [hrd, koor, stafA, stafB]) await activeDb.seedUser(u);

const TOKENS = {
  hrd: crypto.randomBytes(32).toString("hex"),
  koor: crypto.randomBytes(32).toString("hex"),
  stafA: crypto.randomBytes(32).toString("hex"),
  stafB: crypto.randomBytes(32).toString("hex")
};
await activeDb.seedAuthToken(hrd.id, TOKENS.hrd);
await activeDb.seedAuthToken(koor.id, TOKENS.koor);
await activeDb.seedAuthToken(stafA.id, TOKENS.stafA);
await activeDb.seedAuthToken(stafB.id, TOKENS.stafB);

// Seed pre-existing old media attached to attendance to verify old media is never deleted
const oldMediaId = "a".repeat(48);
await activeDb.seedMedia(oldMediaId, stafA.id, "image/png");
await activeDb.seedAttendanceWithMedia("ATT-OLD-1", "S-OLD-1", stafA.id, oldMediaId);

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
     3. SUBMIT BY STAF (SINGLE & MULTI-PHOTO) + IDEMPOTENCY
  ========================================================= */
  // 3.1 Single PNG photo + whitelist guard
  const resSingle = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-1",
    category: "Kompetisi",
    level: "Nasional",
    title: "Juara 1 Lomba Cyber",
    achievementDate: "2026-12-10",
    role: "Ketua Tim",
    description: "Memenangkan kompetisi keamanan jaringan tingkat nasional.",
    photos: [makeImageDataUrl("image/png", 128, 1)],
    // Attempt privilege/identity injection
    staffId: "U-STAFB",
    status: "Disetujui",
    response: "Auto approved"
  });
  assert.equal(resSingle.status, 200, "STAF valid single-photo submit should succeed");
  assert.equal(resSingle.body.ok, true);
  assert.equal(resSingle.body.achievement.staffId, stafA.id, "Server must enforce actor.id as staffId");
  assert.equal(resSingle.body.achievement.status, "Menunggu", "Initial status must be Menunggu");
  assert.equal(resSingle.body.achievement.response, "", "Initial HRD response must be empty");
  assert.equal(resSingle.body.achievement.photos.length, 1);
  assert.match(resSingle.body.achievement.photos[0], /^nev-media:\/\/[a-f0-9]{48}$/, "Photo must use private nev-media:// ref");

  // Idempotent retry returns same record without duplicating
  const resDup = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-1",
    category: "Kompetisi",
    level: "Nasional",
    title: "Juara 1 Lomba Cyber",
    achievementDate: "2026-12-10",
    role: "Ketua Tim",
    description: "Memenangkan kompetisi keamanan jaringan tingkat nasional.",
    photos: [makeImageDataUrl("image/png", 128, 1)]
  });
  assert.equal(resDup.status, 200);
  assert.equal(resDup.body.duplicate, true);
  assert.equal(resDup.body.achievement.id, resSingle.body.achievement.id);

  // 3.2 Multiple photos (JPG, PNG, WEBP) + large valid 8.8 MiB multi-photo submission (4 x 2.2 MiB)
  const jpgPhoto = makeImageDataUrl("image/jpeg", 256, 2);
  const pngPhoto = makeImageDataUrl("image/png", 256, 3);
  const webpPhoto = makeImageDataUrl("image/webp", 256, 4);
  const resMulti = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-2",
    category: "Sertifikasi",
    level: "Internasional",
    title: "Sertifikasi Jaringan Global",
    achievementDate: "2026-12-11",
    role: "Peserta",
    description: "Lulus sertifikasi profesional dan melampirkan 3 format foto bukti.",
    photos: [jpgPhoto, pngPhoto, webpPhoto]
  });
  assert.equal(resMulti.status, 200, "Multi-photo JPG+PNG+WEBP submit should succeed");
  assert.equal(resMulti.body.achievement.photos.length, 3);

  const largeValidChunk = 2.2 * 1024 * 1024;
  const resLargeValid = await callApi("submitAchievement", TOKENS.stafB, {
    requestId: "ACH-REQ-LARGE-OK",
    category: "Proyek/Karya",
    level: "Regional",
    title: "Rilis Platform Monitoring",
    achievementDate: "2026-12-12",
    role: "Lead Engineer",
    description: "Implementasi sistem monitoring real-time dengan 4 foto bukti besar.",
    photos: [
      makeImageDataUrl("image/jpeg", largeValidChunk, 5),
      makeImageDataUrl("image/png", largeValidChunk, 6),
      makeImageDataUrl("image/webp", largeValidChunk, 7),
      makeImageDataUrl("image/jpeg", largeValidChunk, 8)
    ]
  });
  assert.equal(resLargeValid.status, 200, "8.8 MiB total across 4 photos <= 3 MiB each must pass Express & backend limit");
  assert.equal(resLargeValid.body.achievement.photos.length, 4);
  console.log("PASS [Submit STAF]: single-photo, multi-photo (JPG/PNG/WEBP), 8.8 MiB batch, and idempotency passed.");

  /* =========================================================
     4. PHOTO LIMITS & INVALID FORMAT REJECTIONS
  ========================================================= */
  const mediaCountBeforeInvalid = (await activeDb.getMediaIds()).length;

  // > 5 photos
  const resTooMany = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-6PHOTOS",
    category: "Lainnya", level: "Kampus", title: "Terlalu Banyak Foto",
    achievementDate: "2026-12-12", description: "Percobaan mengunggah 6 foto bukti sekaligus.",
    photos: Array.from({ length: 6 }, (_, i) => makeImageDataUrl("image/png", 64, i))
  });
  assert.equal(resTooMany.status, 400);

  // Single photo > 3 MiB
  const resTooBigSingle = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-BIGSINGLE",
    category: "Lainnya", level: "Kampus", title: "Foto Terlalu Besar",
    achievementDate: "2026-12-12", description: "Percobaan mengunggah 1 foto melebihi 3 MiB.",
    photos: [makeImageDataUrl("image/jpeg", 3 * 1024 * 1024 + 64, 9)]
  });
  assert.equal(resTooBigSingle.status, 400);

  // Total > 10 MiB across <= 3 MiB photos (4 x 2.75 MiB = 11 MiB binary)
  const overChunk = Math.floor(2.75 * 1024 * 1024);
  const resTooBigTotal = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-BIGTOTAL",
    category: "Lainnya", level: "Kampus", title: "Total Foto Melebihi 10 MiB",
    achievementDate: "2026-12-12", description: "Percobaan total foto 11 MiB meski masing-masing di bawah 3 MiB.",
    photos: [
      makeImageDataUrl("image/jpeg", overChunk, 1),
      makeImageDataUrl("image/png", overChunk, 2),
      makeImageDataUrl("image/webp", overChunk, 3),
      makeImageDataUrl("image/jpeg", overChunk, 4)
    ]
  });
  assert.equal(resTooBigTotal.status, 400);

  // Unsupported MIME & spoofed magic bytes
  const resGif = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-GIF",
    category: "Lainnya", level: "Kampus", title: "Format GIF Ditolak",
    achievementDate: "2026-12-12", description: "Percobaan mengunggah format image/gif.",
    photos: ["data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"]
  });
  assert.equal(resGif.status, 400);

  const resSpoofed = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-SPOOF",
    category: "Lainnya", level: "Kampus", title: "Magic Bytes Palsu Ditolak",
    achievementDate: "2026-12-12", description: "Percobaan mengunggah HTML dengan header data:image/jpeg.",
    photos: [`data:image/jpeg;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`]
  });
  assert.equal(resSpoofed.status, 400);

  // Non-array photos rejected cleanly
  const resNonArray = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "ACH-REQ-NONARRAY",
    category: "Lainnya", level: "Kampus", title: "Photos Non Array",
    achievementDate: "2026-12-12", description: "Percobaan mengirim photos bukan array.",
    photos: "https://public.example.com/leak.jpg"
  });
  assert.equal(resNonArray.status, 400);

  // Rollback integrity if DB achievement insert fails after photo inserts
  if (!activeDb.isRealMariaDb) {
    mockState.failNextAchievementInsert = true;
    const resTxFail = await callApi("submitAchievement", TOKENS.stafA, {
      requestId: "ACH-REQ-TXFAIL",
      category: "Akademik", level: "Kampus", title: "Simulasi Gagal Simpan",
      achievementDate: "2026-12-12", description: "Menjamin foto di-rollback ketika insert pencapaian gagal.",
      photos: [pngPhoto, jpgPhoto]
    });
    assert.equal(resTxFail.status, 500);
  }

  assert.equal((await activeDb.getMediaIds()).length, mediaCountBeforeInvalid, "Rejected/rolled-back uploads must leave zero orphan media rows");
  console.log("PASS [Photo Validation & Rollback]: >5 photos, >3 MiB single, >10 MiB total, bad/spoofed formats, and rollback verified.");

  /* =========================================================
     5. AUTHORIZATION: STAF ISOLATION, KOOR KP DENIAL, HRD REVIEW
  ========================================================= */
  const listA = await callApi("getAchievements", TOKENS.stafA);
  assert.equal(listA.status, 200);
  assert.equal(listA.body.records.length, 2);
  assert.ok(listA.body.records.every(r => r.staffId === stafA.id), "STAF A must only see own achievements");

  const listB = await callApi("getAchievements", TOKENS.stafB);
  assert.equal(listB.status, 200);
  assert.equal(listB.body.records.length, 1);
  assert.equal(listB.body.records[0].staffId, stafB.id, "STAF B must not see STAF A achievements");

  // STAF cannot review or delete
  assert.equal((await callApi("reviewAchievement", TOKENS.stafA, {
    achievementId: resSingle.body.achievement.id, status: "Disetujui", response: "Bypass"
  })).status, 403);
  assert.equal((await callApi("deleteAchievement", TOKENS.stafA, {
    achievementId: resSingle.body.achievement.id
  })).status, 403);

  // KOOR KP denied on ALL achievement endpoints
  assert.equal((await callApi("getAchievements", TOKENS.koor)).status, 403);
  assert.equal((await callApi("submitAchievement", TOKENS.koor, {
    requestId: "ACH-KOOR-DENY", category: "Akademik", level: "Kampus",
    title: "Koor Tidak Boleh Submit", achievementDate: "2026-12-12",
    description: "Koor tidak diperbolehkan mengajukan NEV Achievements."
  })).status, 403);
  assert.equal((await callApi("reviewAchievement", TOKENS.koor, {
    achievementId: resSingle.body.achievement.id, status: "Disetujui"
  })).status, 403);
  assert.equal((await callApi("deleteAchievement", TOKENS.koor, {
    achievementId: resSingle.body.achievement.id
  })).status, 403);

  // HRD cannot submit, but CAN see all and approve/reject
  assert.equal((await callApi("submitAchievement", TOKENS.hrd, {
    requestId: "ACH-HRD-DENY", category: "Akademik", level: "Kampus",
    title: "HRD Tidak Submit", achievementDate: "2026-12-12",
    description: "Hanya STAF yang dapat mengirim pengajuan pencapaian."
  })).status, 403);

  const listHrd = await callApi("getAchievements", TOKENS.hrd);
  assert.equal(listHrd.status, 200);
  assert.equal(listHrd.body.records.length, 3, "HRD must view all STAF achievements");

  const revApprove = await callApi("reviewAchievement", TOKENS.hrd, {
    achievementId: resSingle.body.achievement.id,
    status: "Disetujui",
    response: "Selamat, prestasi sudah terverifikasi."
  });
  assert.equal(revApprove.status, 200);
  assert.equal(revApprove.body.achievement.status, "Disetujui");
  assert.equal(revApprove.body.achievement.reviewedBy, hrd.id);
  assert.equal(revApprove.body.achievement.response, "Selamat, prestasi sudah terverifikasi.");

  const revReject = await callApi("reviewAchievement", TOKENS.hrd, {
    achievementId: resMulti.body.achievement.id,
    status: "Ditolak",
    response: "Sertifikat belum terbaca jelas."
  });
  assert.equal(revReject.status, 200);
  assert.equal(revReject.body.achievement.status, "Ditolak");

  assert.equal((await callApi("reviewAchievement", TOKENS.hrd, {
    achievementId: resSingle.body.achievement.id, status: "InvalidStatus"
  })).status, 400);
  console.log("PASS [RBAC & Review]: STAF isolation, KOOR KP denial, and HRD approve/reject verified.");

  /* =========================================================
     6. PRIVATE PHOTO DOWNLOAD AUTHORIZATION (getPhoto)
  ========================================================= */
  const achPhotoId = resMulti.body.achievement.photos[0].replace("nev-media://", "");

  const ownerPhoto = await callApi("getPhoto", TOKENS.stafA, { fileId: achPhotoId });
  assert.equal(ownerPhoto.status, 200);
  assert.match(ownerPhoto.body.dataUrl, /^data:image\/jpeg;base64,/);

  const hrdPhoto = await callApi("getPhoto", TOKENS.hrd, { fileId: achPhotoId });
  assert.equal(hrdPhoto.status, 200);
  assert.match(hrdPhoto.body.dataUrl, /^data:image\/jpeg;base64,/);

  assert.equal((await callApi("getPhoto", TOKENS.stafB, { fileId: achPhotoId })).status, 403, "Other STAF must be denied achievement photo");
  assert.equal((await callApi("getPhoto", TOKENS.koor, { fileId: achPhotoId })).status, 403, "KOOR KP must be denied achievement photo");

  // Edge case: photo owned by a user currently holding KOOR KP must still be denied on achievement photos
  const promotedKoor = { id: "U-PROMOTED-KOOR", name: "Ex Staf", username: "109032500099", role: "KOOR KP", division: "Sysadmin" };
  await activeDb.seedUser(promotedKoor);
  const promotedToken = crypto.randomBytes(32).toString("hex");
  await activeDb.seedAuthToken(promotedKoor.id, promotedToken);
  const edgeMediaId = "b".repeat(48);
  await activeDb.seedMedia(edgeMediaId, promotedKoor.id, "image/png");
  const edgeAchPayload = {
    id: "ACH-EDGE-PROMOTED",
    requestId: "REQ-EDGE-PROMOTED",
    submittedAt: new Date().toISOString(),
    staffId: promotedKoor.id,
    staffName: promotedKoor.name,
    staffUsername: promotedKoor.username,
    division: "Sysadmin",
    category: "Akademik",
    level: "Kampus",
    title: "Riwayat Sebelum Jadi Koor",
    achievementDate: "2026-12-01",
    description: "Data pengajuan lama untuk uji pembatasan foto KOOR KP.",
    role: "",
    evidenceUrl: "",
    photos: [`nev-media://${edgeMediaId}`],
    status: "Menunggu",
    response: ""
  };
  if (activeDb.isRealMariaDb) {
    await mariadbPool.execute(
      "INSERT INTO achievements (id, request_id, staff_id, status, payload) VALUES (?, ?, ?, ?, ?)",
      [edgeAchPayload.id, edgeAchPayload.requestId, promotedKoor.id, "Menunggu", JSON.stringify(edgeAchPayload)]
    );
  } else {
    mockState.achievements.set(edgeAchPayload.id, {
      id: edgeAchPayload.id, request_id: edgeAchPayload.requestId, staff_id: promotedKoor.id,
      status: "Menunggu", payload: JSON.stringify(edgeAchPayload)
    });
  }
  assert.equal((await callApi("getPhoto", promotedToken, { fileId: edgeMediaId })).status, 403, "KOOR KP must not download achievement photos even if media.owner_id matches");
  console.log("PASS [Photo Access]: owner STAF & HRD allowed; other STAF & KOOR KP denied.");

  /* =========================================================
     7. DELETE ACHIEVEMENT + UNREFERENCED MEDIA CLEANUP
  ========================================================= */
  const deletedPhotoIds = resMulti.body.achievement.photos.map(u => u.replace("nev-media://", ""));
  const keptAchievementPhotoId = resSingle.body.achievement.photos[0].replace("nev-media://", "");

  const resDel = await callApi("deleteAchievement", TOKENS.hrd, { achievementId: resMulti.body.achievement.id });
  assert.equal(resDel.status, 200);
  assert.equal(resDel.body.ok, true);

  const remainingMedia = await activeDb.getMediaIds();
  for (const id of deletedPhotoIds) {
    assert.equal(remainingMedia.includes(id), false, `Deleted achievement photo ${id} must be cleaned up from media`);
  }
  assert.equal(remainingMedia.includes(keptAchievementPhotoId), true, "Media belonging to other achievements must be preserved");
  assert.equal(remainingMedia.includes(oldMediaId), true, "Old attendance media must never be deleted");

  const logs = await activeDb.getAuditLogs();
  const deleteLog = logs.find(l => l.action === "achievement.delete" && l.entity_id === resMulti.body.achievement.id);
  assert.ok(deleteLog, "Audit log must record achievement.delete");
  assert.equal(deleteLog.entity_type, "achievement", "Audit log entity_type must be achievement");
  console.log("PASS [Delete & Cleanup]: achievement + unreferenced photos deleted; old/other media preserved; audit log verified.");

  /* =========================================================
     8. ACHIEVEMENT PDF DOCUMENT + ORGANIZER + COMPLAINT/ASPIRATION PROOF PHOTOS
  ========================================================= */
  const samplePdfB64 = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n", "utf8").toString("base64");
  const badDocAch = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "REQ-ACH-BAD-PDF",
    category: "Sertifikasi",
    level: "Nasional",
    title: "Sertifikat Invalid PDF",
    achievementDate: "2026-12-20",
    description: "Pengajuan uji validasi PDF tidak valid pada achievement.",
    documentBase64: Buffer.from("NOT-A-PDF", "utf8").toString("base64"),
    documentFileName: "sertifikat.pdf",
    documentMimeType: "application/pdf"
  });
  assert.equal(badDocAch.status, 400, "Invalid PDF signature must be rejected");

  const docAch = await callApi("submitAchievement", TOKENS.stafA, {
    requestId: "REQ-ACH-WITH-DOC",
    category: "Sertifikasi",
    level: "Internasional",
    title: "CCNA Certification",
    achievementDate: "2026-12-20",
    role: "Peserta",
    organizer: "Cisco Networking Academy",
    evidenceUrl: "https://example.com/cert/ccna",
    description: "Lulus sertifikasi jaringan internasional beserta bukti PDF.",
    photos: [makeImageDataUrl("image/png", 900, 3)],
    documentBase64: samplePdfB64,
    documentFileName: "sertifikat-ccna.pdf",
    documentMimeType: "application/pdf"
  });
  assert.equal(docAch.status, 200);
  assert.equal(docAch.body.achievement.organizer, "Cisco Networking Academy");
  assert.ok(docAch.body.achievement.attachment?.mediaUrl?.startsWith("nev-media://"));

  const dlOwner = await callApi("downloadAchievementDocument", TOKENS.stafA, { achievementId: docAch.body.achievement.id });
  assert.equal(dlOwner.status, 200);
  assert.equal(dlOwner.body.fileName, "sertifikat-ccna.pdf");
  assert.equal(dlOwner.body.base64, samplePdfB64);
  const dlHrd = await callApi("downloadAchievementDocument", TOKENS.hrd, { achievementId: docAch.body.achievement.id });
  assert.equal(dlHrd.status, 200);
  assert.equal((await callApi("downloadAchievementDocument", TOKENS.stafB, { achievementId: docAch.body.achievement.id })).status, 403);
  assert.equal((await callApi("downloadAchievementDocument", TOKENS.koor, { achievementId: docAch.body.achievement.id })).status, 403);

  const docPdfMediaId = docAch.body.achievement.attachment.mediaUrl.replace("nev-media://", "");
  assert.equal((await callApi("getPhoto", TOKENS.hrd, { fileId: docPdfMediaId })).status, 400, "getPhoto must not serve PDF binary");

  const cmpRes = await callApi("submitComplaint", TOKENS.stafA, {
    requestId: "REQ-CMP-PHOTO-1",
    category: "Fasilitas",
    subject: "AC Ruang Server Bocor",
    message: "Air menetes dari unit pendingin di ruang server lantai 2.",
    photos: [makeImageDataUrl("image/jpeg", 900, 4)]
  });
  assert.equal(cmpRes.status, 200);
  assert.equal(cmpRes.body.complaint.photos.length, 1);
  const cmpPhotoId = cmpRes.body.complaint.photos[0].replace("nev-media://", "");
  assert.equal((await callApi("getPhoto", TOKENS.stafA, { fileId: cmpPhotoId })).status, 200);
  assert.equal((await callApi("getPhoto", TOKENS.hrd, { fileId: cmpPhotoId })).status, 200);
  assert.equal((await callApi("getPhoto", TOKENS.stafB, { fileId: cmpPhotoId })).status, 403);
  assert.equal((await callApi("getPhoto", TOKENS.koor, { fileId: cmpPhotoId })).status, 403);

  const aspRes = await callApi("submitAspiration", TOKENS.stafA, {
    requestId: "REQ-ASP-PHOTO-1",
    category: "Fasilitas",
    subject: "Meja Kerja Tambahan",
    message: "Usulan penambahan dua meja kerja baru beserta referensi tata letak.",
    photos: [makeImageDataUrl("image/webp", 900, 5)]
  });
  assert.equal(aspRes.status, 200);
  assert.equal(aspRes.body.aspiration.photos.length, 1);
  const aspPhotoId = aspRes.body.aspiration.photos[0].replace("nev-media://", "");
  assert.equal((await callApi("getPhoto", TOKENS.stafA, { fileId: aspPhotoId })).status, 200);
  assert.equal((await callApi("getPhoto", TOKENS.hrd, { fileId: aspPhotoId })).status, 200);
  assert.equal((await callApi("getPhoto", TOKENS.stafB, { fileId: aspPhotoId })).status, 403);
  assert.equal((await callApi("getPhoto", TOKENS.koor, { fileId: aspPhotoId })).status, 403);

  assert.equal((await callApi("deleteAchievement", TOKENS.hrd, { achievementId: docAch.body.achievement.id })).status, 200);
  assert.equal((await callApi("deleteComplaint", TOKENS.hrd, { complaintId: cmpRes.body.complaint.id })).status, 200);
  assert.equal((await callApi("deleteAspiration", TOKENS.hrd, { aspirationId: aspRes.body.aspiration.id })).status, 200);
  const mediaAfterDeletes = await activeDb.getMediaIds();
  assert.equal(mediaAfterDeletes.includes(docPdfMediaId), false, "Achievement PDF must be deleted with achievement");
  assert.equal(mediaAfterDeletes.includes(cmpPhotoId), false, "Complaint proof photo must be deleted with complaint");
  assert.equal(mediaAfterDeletes.includes(aspPhotoId), false, "Aspiration proof photo must be deleted with aspiration");
  console.log("PASS [Extended Media]: Achievement PDF download/delete & Complaint/Aspiration optional photo RBAC + cleanup verified.");
} finally {
  server.close();
  if (mariadbPool) await mariadbPool.end();
}
