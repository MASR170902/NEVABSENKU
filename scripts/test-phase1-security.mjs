import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import vm from "node:vm";

process.env.NODE_ENV = "test";
process.env.NEV_NO_AUTO_START = "1";

const serverMod = await import("../server/index.mjs");
const {
  app, setPoolForTest, hashPassword, currentWib
} = serverMod;

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1cAAAAASUVORK5CYII=";

/* =========================================================
   1. FRONTEND GEOFENCE RULE ALIGNMENT (geo-selfie.js)
========================================================= */
{
  const geoSrc = fs.readFileSync(new URL("../geo-selfie.js", import.meta.url), "utf8");
  let mockSettings = { officeLat: -6.2, officeLng: 106.8, radius: 100, geofenceEnabled: true };
  let mockLocation = { location: { lat: -6.2, lng: 106.8 }, timestamp: Date.now() };
  const geoCtx = {
    document: { getElementById: () => null },
    navigator: {
      geolocation: {
        getCurrentPosition(success) {
          if (mockLocation.location) {
            success({ coords: { ...mockLocation.location, accuracy: 10 }, timestamp: Date.now() });
          } else {
            throw new Error("no gps");
          }
        }
      }
    },
    getSettings: () => mockSettings,
    load: () => mockSettings,
    save: () => {},
    DB: { settings: "nev_settings" },
    Date, Math, Promise, Number, Error, Object, console
  };
  vm.runInNewContext(geoSrc, geoCtx);

  const koorNoGeo = await geoCtx.checkGeofence({
    id: "S-KOOR-1", creatorRole: "KOOR KP", geoEnabled: false, geoLat: null, geoLng: null
  });
  assert.equal(koorNoGeo.enforced, false, "KOOR KP without custom geofence must not enforce office geofence");
  assert.equal(koorNoGeo.ok, true, "KOOR KP without custom geofence must allow capture");

  const koorWithGeo = await geoCtx.checkGeofence({
    id: "S-KOOR-2", creatorRole: "KOOR KP", geoEnabled: true, geoLat: -6.9, geoLng: 107.6, geoRadius: 50
  });
  assert.equal(koorWithGeo.enforced, true, "KOOR KP with custom geofence must enforce custom radius");
  assert.equal(koorWithGeo.ok, false, "Location outside KOOR KP custom geofence must be rejected");

  mockSettings = { officeLat: null, officeLng: null, radius: 100, geofenceEnabled: false };
  const hrdMissingGeo = await geoCtx.checkGeofence({
    id: "S-HRD-1", creatorRole: "HRD", geoEnabled: false, geoLat: null, geoLng: null
  });
  assert.equal(hrdMissingGeo.configurationMissing, true, "HRD without geofence must fail closed");
  assert.equal(hrdMissingGeo.ok, false, "HRD without geofence must not bypass location check");

  const hrdOnline = await geoCtx.checkGeofence({
    id: "S-HRD-ONLINE", creatorRole: "HRD", meetingMode: "Online", geoEnabled: false, geoLat: null, geoLng: null
  });
  assert.equal(hrdOnline.enforced, false, "Online meeting must not enforce Maps/geofence for HRD");
  assert.equal(hrdOnline.ok, true, "Online meeting must allow attendance without geofence");
  assert.equal(hrdOnline.source, "online");

  console.log("PASS [Frontend geo-selfie.js]: KOOR KP, Online & HRD geofencing rules aligned.");
}

/* =========================================================
   2. STATEFUL TRANSACTIONAL MOCK POOL OR REAL MARIADB TEST DB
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
    locks: new Set(),
    failNextAttendanceInsert: false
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

    if (q === "SELECT 1") return [[{ 1: 1 }], []];
    if (q.startsWith("SELECT GET_LOCK")) {
      const name = params[0];
      if (rootState.locks.has(name)) {
        // Yield once so concurrent tests serialize deterministically like MariaDB GET_LOCK.
        return new Promise(resolve => {
          const poll = () => {
            if (!rootState.locks.has(name)) {
              rootState.locks.add(name);
              resolve([[{ acquired: 1 }], []]);
            } else {
              setTimeout(poll, 5);
            }
          };
          setTimeout(poll, 5);
        });
      }
      rootState.locks.add(name);
      return Promise.resolve([[{ acquired: 1 }], []]);
    }
    if (q.startsWith("SELECT RELEASE_LOCK")) {
      rootState.locks.delete(params[0]);
      return Promise.resolve([[{ released: 1 }], []]);
    }

    if (q.startsWith("SELECT u.*, s.password_fingerprint, s.expires_at FROM auth_sessions s JOIN users u")) {
      const sess = state.auth_sessions.get(params[0]);
      if (!sess) return [[], []];
      const user = state.users.get(sess.user_id);
      if (!user) return [[], []];
      return [[{ ...user, password_fingerprint: sess.password_fingerprint, expires_at: sess.expires_at }], []];
    }
    if (q.startsWith("INSERT INTO auth_sessions")) {
      state.auth_sessions.set(params[0], {
        token_hash: params[0], user_id: params[1], password_fingerprint: params[2], expires_at: params[3]
      });
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("DELETE FROM auth_sessions WHERE token_hash =")) {
      state.auth_sessions.delete(params[0]);
      return [{ affectedRows: 1 }, []];
    }

    if (q.startsWith("SELECT payload FROM app_settings")) {
      const val = state.app_settings.get(1);
      return [val ? [{ payload: val }] : [], []];
    }
    if (q.startsWith("INSERT INTO app_settings")) {
      state.app_settings.set(1, params[0]);
      return [{ affectedRows: 1 }, []];
    }

    if (q.startsWith("SELECT id, name, username, role, division FROM users WHERE id =")) {
      const u = state.users.get(params[0]);
      return [u ? [{ id: u.id, name: u.name, username: u.username, role: u.role, division: u.division }] : [], []];
    }
    if (q.startsWith("SELECT id, name, username, username_key, password_hash, role, division FROM users")) {
      if (q.includes("WHERE username_key =")) {
        const u = [...state.users.values()].find(x => x.username_key === params[0]);
        return [u ? [u] : [], []];
      }
      return [[...state.users.values()], []];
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
      // deleteMediaIfUnreferenced UNION query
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

    if (q.startsWith("SELECT payload FROM attendance WHERE session_id = ? AND user_id = ?")) {
      const matches = [...state.attendance.values()].filter(r => r.session_id === params[0] && r.user_id === params[1]);
      return [matches.slice(0, 1).map(r => ({ payload: r.payload })), []];
    }
    if (q.startsWith("SELECT id FROM attendance WHERE session_id = ? AND user_id = ? AND id <> ?")) {
      const matches = [...state.attendance.values()].filter(r =>
        r.session_id === params[0] && r.user_id === params[1] && r.id !== params[2]);
      return [matches.slice(0, 1).map(r => ({ id: r.id })), []];
    }
    if (q.startsWith("SELECT id, payload FROM attendance WHERE session_id =")) {
      const matches = [...state.attendance.values()].filter(r => r.session_id === params[0]);
      return [matches.map(r => ({ id: r.id, payload: r.payload })), []];
    }
    if (q.startsWith("SELECT id, payload FROM permits WHERE session_id =")) {
      const matches = [...state.permits.values()].filter(r => r.session_id === params[0]);
      return [matches.map(r => ({ id: r.id, payload: r.payload })), []];
    }
    if (q.startsWith("DELETE FROM attendance WHERE session_id =")) {
      for (const [k, v] of state.attendance.entries()) if (v.session_id === params[0]) state.attendance.delete(k);
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("DELETE FROM permits WHERE session_id =")) {
      for (const [k, v] of state.permits.entries()) if (v.session_id === params[0]) state.permits.delete(k);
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
    if (q.startsWith("SELECT payload FROM sessions WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.token')) =")) {
      const match = [...state.sessions.values()].find(r => JSON.parse(r.payload).token === params[0]);
      return [match ? [{ payload: match.payload }] : [], []];
    }

    const insertMatch = q.match(/^(INSERT INTO (\w+) \(([^)]+)\) VALUES \(([^)]+)\))/);
    if (insertMatch) {
      const table = insertMatch[2];
      const cols = insertMatch[3].split(",").map(s => s.trim());
      if (table === "audit_logs") {
        state.audit_logs.push(Object.fromEntries(cols.map((c, i) => [c, params[i]])));
        return [{ affectedRows: 1 }, []];
      }
      if (table === "attendance" && rootState.failNextAttendanceInsert) {
        rootState.failNextAttendanceInsert = false;
        const err = new Error("Simulated attendance insert failure");
        throw err;
      }
      const row = Object.fromEntries(cols.map((c, i) => [c, params[i]]));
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
      const conn = {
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
      return conn;
    }
  };
}

let activeDb = null;
let mariadbPool = null;
let mockState = null;

if (process.env.TEST_MARIADB === "1") {
  const mysql = await import("mysql2/promise");
  const testDbName = process.env.TEST_DB_NAME || "nev_absenku_test";
  assert.notEqual(testDbName, "nev_absenku", "Refusing to run destructive test setup on production DB name");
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
  await mariadbPool.query(schemaSql);
  for (const tbl of ["auth_sessions", "login_attempts", "attendance", "permits", "sessions", "warnings", "media", "audit_logs", "users"]) {
    await mariadbPool.query(`DELETE FROM ${tbl}`);
  }
  await mariadbPool.query("UPDATE app_settings SET payload = ? WHERE id = 1", [
    JSON.stringify({ officeLat: null, officeLng: null, radius: 100, geofenceEnabled: false })
  ]);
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
    async seedSession(s) {
      await mariadbPool.execute(
        "INSERT INTO sessions (id, creator_id, division, event_date, active, attendance_submitted, payload) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [s.id, s.creatorId, s.division, s.date, s.active ? 1 : 0, s.attendanceSubmitted ? 1 : 0, JSON.stringify(s)]
      );
    },
    async seedPermit(p) {
      await mariadbPool.execute(
        "INSERT INTO permits (id, session_id, user_id, status, payload) VALUES (?, ?, ?, ?, ?)",
        [p.id, p.sessionId, p.userId, p.status, JSON.stringify(p)]
      );
    },
    async seedMedia(id, ownerId, mime = "image/png") {
      await mariadbPool.execute(
        "INSERT INTO media (id, owner_id, mime_type, file_name, content) VALUES (?, ?, ?, ?, ?)",
        [id, ownerId, mime, "seed.png", Buffer.from([1, 2, 3])]
      );
    },
    async seedAttendance(a) {
      await mariadbPool.execute(
        "INSERT INTO attendance (id, session_id, user_id, event_date, payload) VALUES (?, ?, ?, ?, ?)",
        [a.id, a.sessionId, a.userId, a.date, JSON.stringify(a)]
      );
    },
    async setOfficeSettings(s) {
      await mariadbPool.execute("UPDATE app_settings SET payload = ? WHERE id = 1", [JSON.stringify(s)]);
    },
    async getAttendanceRows() {
      const [rows] = await mariadbPool.query("SELECT payload FROM attendance");
      return rows.map(r => JSON.parse(typeof r.payload === "string" ? r.payload : JSON.stringify(r.payload)));
    },
    async getMediaIds() {
      const [rows] = await mariadbPool.query("SELECT id FROM media");
      return rows.map(r => r.id);
    },
    async getSessionById(id) {
      const [rows] = await mariadbPool.execute("SELECT payload FROM sessions WHERE id = ?", [id]);
      return rows[0] ? JSON.parse(typeof rows[0].payload === "string" ? rows[0].payload : JSON.stringify(rows[0].payload)) : null;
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
    async seedSession(s) {
      mockState.sessions.set(s.id, {
        id: s.id, creator_id: s.creatorId, division: s.division, event_date: s.date,
        active: s.active ? 1 : 0, attendance_submitted: s.attendanceSubmitted ? 1 : 0, payload: JSON.stringify(s)
      });
    },
    async seedPermit(p) {
      mockState.permits.set(p.id, {
        id: p.id, session_id: p.sessionId, user_id: p.userId, status: p.status, payload: JSON.stringify(p)
      });
    },
    async seedMedia(id, ownerId, mime = "image/png") {
      mockState.media.set(id, { id, owner_id: ownerId, mime_type: mime, file_name: "seed.png", content: Buffer.from([1, 2, 3]) });
    },
    async seedAttendance(a) {
      mockState.attendance.set(a.id, {
        id: a.id, session_id: a.sessionId, user_id: a.userId, event_date: a.date, payload: JSON.stringify(a)
      });
    },
    async setOfficeSettings(s) {
      mockState.app_settings.set(1, JSON.stringify(s));
    },
    async getAttendanceRows() {
      return [...mockState.attendance.values()].map(r => JSON.parse(r.payload));
    },
    async getMediaIds() {
      return [...mockState.media.keys()];
    },
    async getSessionById(id) {
      const r = mockState.sessions.get(id);
      return r ? JSON.parse(r.payload) : null;
    }
  };
}

/* =========================================================
   3. SEED TEST PRINCIPALS & SESSIONS
========================================================= */
const today = currentWib().date;
const now = new Date();
const wibMinutes = (() => {
  const parts = currentWib().time.split(":").map(Number);
  return parts[0] * 60 + parts[1];
})();
// Ensure active session window spans current WIB time safely (or fixed window if near midnight).
const startMin = Math.max(0, Math.min(22 * 60, wibMinutes - 10));
const endMin = Math.min(23 * 60 + 59, startMin + 120);
const fmtMin = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const winStart = fmtMin(startMin);
const winEnd = fmtMin(endMin);

await activeDb.seedUser({ id: "U-HRD", name: "HRD One", username: "hrd1", role: "HRD", division: null });
await activeDb.seedUser({ id: "U-KOOR-SYS", name: "Koor Sysadmin", username: "koorsys", role: "KOOR KP", division: "Sysadmin" });
await activeDb.seedUser({ id: "U-KOOR-NET", name: "Koor Networking", username: "koornet", role: "KOOR KP", division: "Networking" });
await activeDb.seedUser({ id: "U-STAF-SYS1", name: "Staf Sys 1", username: "stafsys1", role: "STAF", division: "Sysadmin" });
await activeDb.seedUser({ id: "U-STAF-SYS2", name: "Staf Sys 2", username: "stafsys2", role: "STAF", division: "Sysadmin" });
await activeDb.seedUser({ id: "U-STAF-SYS3", name: "Staf Sys 3", username: "stafsys3", role: "STAF", division: "Sysadmin" });
await activeDb.seedUser({ id: "U-STAF-NET1", name: "Staf Net 1", username: "stafnet1", role: "STAF", division: "Networking" });

const TOK = {
  HRD: "1".repeat(64),
  KOOR_SYS: "2".repeat(64),
  KOOR_NET: "3".repeat(64),
  STAF_SYS1: "4".repeat(64),
  STAF_SYS2: "5".repeat(64),
  STAF_SYS3: "6".repeat(64),
  STAF_NET1: "7".repeat(64)
};
await activeDb.seedAuthToken("U-HRD", TOK.HRD);
await activeDb.seedAuthToken("U-KOOR-SYS", TOK.KOOR_SYS);
await activeDb.seedAuthToken("U-KOOR-NET", TOK.KOOR_NET);
await activeDb.seedAuthToken("U-STAF-SYS1", TOK.STAF_SYS1);
await activeDb.seedAuthToken("U-STAF-SYS2", TOK.STAF_SYS2);
await activeDb.seedAuthToken("U-STAF-SYS3", TOK.STAF_SYS3);
await activeDb.seedAuthToken("U-STAF-NET1", TOK.STAF_NET1);

const server = http.createServer(app);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const apiUrl = `http://127.0.0.1:${port}/api`;

async function postApi(action, authToken, data = {}) {
  const res = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, authToken, data })
  });
  const json = await res.json();
  return { status: res.status, json };
}

try {
  /* ---------------------------------------------------------
     A. GEOFENCING TESTS
  --------------------------------------------------------- */
  await activeDb.seedSession({
    id: "S-HRD-OFFICE", activity: "Rapat Rutin", division: "-",
    date: today, start: winStart, end: winEnd, location: "Kantor", notes: "-",
    creatorId: "U-HRD", creatorName: "HRD One", creatorRole: "HRD",
    token: "NEV-ABS-HRDOFFICE", active: true, attendanceSubmitted: false,
    geoEnabled: false, geoLat: null, geoLng: null, geoRadius: null, expireMinutes: null
  });
  await activeDb.seedSession({
    id: "S-KOOR-NOGEO", activity: "Ngoprek", division: "Sysadmin",
    date: today, start: winStart, end: winEnd, location: "Bebas", notes: "-",
    creatorId: "U-KOOR-SYS", creatorName: "Koor Sysadmin", creatorRole: "KOOR KP",
    token: "NEV-ABS-KOORNOGEO", active: true, attendanceSubmitted: false,
    geoEnabled: false, geoLat: null, geoLng: null, geoRadius: null, expireMinutes: null
  });
  await activeDb.seedSession({
    id: "S-KOOR-WITHGEO", activity: "Ngoprek", division: "Sysadmin",
    date: today, start: winStart, end: winEnd, location: "Lab", notes: "-",
    creatorId: "U-KOOR-SYS", creatorName: "Koor Sysadmin", creatorRole: "KOOR KP",
    token: "NEV-ABS-KOORWITHGEO", active: true, attendanceSubmitted: false,
    geoEnabled: true, geoLat: -6.2000, geoLng: 106.8000, geoRadius: 100, expireMinutes: null
  });

  // A1: HRD without geofence configured -> 409
  {
    const r = await postApi("addAttendance", TOK.STAF_SYS1, {
      sessionId: "S-HRD-OFFICE", token: "NEV-ABS-HRDOFFICE", lat: -6.2, lng: 106.8, photo: TINY_PNG_DATA_URL
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.ok, false);
  }

  // Enable HRD office geofence at (-6.2000, 106.8000, 100m)
  await activeDb.setOfficeSettings({ officeLat: -6.2000, officeLng: 106.8000, radius: 100, geofenceEnabled: true });

  // A2: HRD with geofence active — null coords rejected (must NOT coerce null -> 0!)
  {
    const r = await postApi("addAttendance", TOK.STAF_SYS1, {
      sessionId: "S-HRD-OFFICE", token: "NEV-ABS-HRDOFFICE", lat: null, lng: null, photo: TINY_PNG_DATA_URL
    });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /Lokasi perangkat tidak terbaca/i);
  }

  // A3: HRD with geofence active — invalid coords rejected
  for (const bad of [
    { lat: 95, lng: 106.8 },
    { lat: -6.2, lng: 181 },
    { lat: -6.2, lng: null },
    { lat: "abc", lng: 106.8 }
  ]) {
    const r = await postApi("addAttendance", TOK.STAF_SYS1, {
      sessionId: "S-HRD-OFFICE", token: "NEV-ABS-HRDOFFICE", ...bad, photo: TINY_PNG_DATA_URL
    });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /Koordinat lokasi tidak valid/i);
  }

  // A4: HRD with geofence active — outside radius rejected
  {
    const r = await postApi("addAttendance", TOK.STAF_SYS1, {
      sessionId: "S-HRD-OFFICE", token: "NEV-ABS-HRDOFFICE", lat: -6.2100, lng: 106.8000, photo: TINY_PNG_DATA_URL
    });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /luar radius/i);
  }

  // A5: HRD with geofence active — inside radius succeeds
  {
    const r = await postApi("addAttendance", TOK.STAF_SYS1, {
      sessionId: "S-HRD-OFFICE", token: "NEV-ABS-HRDOFFICE", lat: -6.2001, lng: 106.8001, photo: TINY_PNG_DATA_URL
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
  }

  // A6: KOOR KP without custom geofence — succeeds even without GPS & even with HRD office geofence active!
  {
    const r = await postApi("addAttendance", TOK.STAF_SYS1, {
      sessionId: "S-KOOR-NOGEO", token: "NEV-ABS-KOORNOGEO", lat: null, lng: null, photo: TINY_PNG_DATA_URL
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
  }

  // A7: KOOR KP with custom geofence — outside radius fails, inside radius succeeds
  {
    const rOut = await postApi("addAttendance", TOK.STAF_SYS2, {
      sessionId: "S-KOOR-WITHGEO", token: "NEV-ABS-KOORWITHGEO", lat: -6.2500, lng: 106.8000, photo: TINY_PNG_DATA_URL
    });
    assert.equal(rOut.status, 400);
    assert.match(rOut.json.error, /luar radius/i);

    const rIn = await postApi("addAttendance", TOK.STAF_SYS2, {
      sessionId: "S-KOOR-WITHGEO", token: "NEV-ABS-KOORWITHGEO", lat: -6.2001, lng: 106.8001, photo: TINY_PNG_DATA_URL
    });
    assert.equal(rIn.status, 200);
    assert.equal(rIn.json.ok, true);
  }

  // A8: HRD Online & KOOR KP Online meetingMode bypass Maps/geofence cleanly, and Online forces geoEnabled=false on save
  {
    const rSaveHrdOnline = await postApi("saveSessions", TOK.HRD, [{
      id: "S-HRD-ONLINE-1", activity: "Rapat Rutin", division: "-",
      date: today, start: "00:00", end: "23:59", location: "Zoom", notes: "-", active: true,
      meetingMode: "Online", geoEnabled: true, geoLat: -6.2, geoLng: 106.8, geoRadius: 100,
      token: "NEV-ABS-HRDONLINE"
    }]);
    assert.equal(rSaveHrdOnline.status, 200);
    const savedOnline = await activeDb.getSessionById("S-HRD-ONLINE-1");
    assert.equal(savedOnline.meetingMode, "Online");
    assert.equal(savedOnline.geoEnabled, false, "Online session must disable geofence coordinates on save");

    const rAttHrdOnline = await postApi("addAttendance", TOK.STAF_SYS1, {
      sessionId: "S-HRD-ONLINE-1", token: "NEV-ABS-HRDONLINE", lat: null, lng: null, photo: TINY_PNG_DATA_URL
    });
    assert.equal(rAttHrdOnline.status, 200, "HRD Online session must succeed without GPS");

    const rSaveKoorOnline = await postApi("saveSessions", TOK.KOOR_NET, [{
      id: "S-KOOR-ONLINE-1", activity: "Ngoprek", division: "Networking",
      date: today, start: "00:00", end: "23:59", location: "Google Meet", notes: "-", active: true,
      meetingMode: "Online", token: "NEV-ABS-KOORONLINE"
    }]);
    assert.equal(rSaveKoorOnline.status, 200);
    const rAttKoorOnline = await postApi("addAttendance", TOK.STAF_NET1, {
      sessionId: "S-KOOR-ONLINE-1", token: "NEV-ABS-KOORONLINE", lat: null, lng: null, photo: TINY_PNG_DATA_URL
    });
    assert.equal(rAttKoorOnline.status, 200, "KOOR KP Online session must succeed without GPS");
  }

  console.log("PASS [A. Geofencing]: all 8 geofencing cases (incl. Online mode) passed.");

  /* ---------------------------------------------------------
     B. AUTHORIZATION TESTS
  --------------------------------------------------------- */
  await activeDb.seedSession({
    id: "S-KOOR-DRAFT", activity: "Ngoprek", division: "Sysadmin",
    date: today, start: "10:00", end: "12:00", location: "Lab A", notes: "-",
    creatorId: "U-KOOR-SYS", creatorName: "Koor Sysadmin", creatorRole: "KOOR KP",
    token: "NEV-ABS-DRAFT1", active: true, attendanceSubmitted: false,
    geoEnabled: false, geoLat: null, geoLng: null, geoRadius: null, expireMinutes: null
  });
  await activeDb.seedSession({
    id: "S-KOOR-SUBMITTED", activity: "Ngoprek", division: "Sysadmin",
    date: today, start: "10:00", end: "12:00", location: "Lab A", notes: "-",
    creatorId: "U-KOOR-SYS", creatorName: "Koor Sysadmin", creatorRole: "KOOR KP",
    token: "NEV-ABS-SUB1", active: false, attendanceSubmitted: true,
    geoEnabled: false, geoLat: null, geoLng: null, geoRadius: null, expireMinutes: null
  });
  await activeDb.seedSession({
    id: "S-KOOR-NET-DRAFT", activity: "Ngoprek", division: "Networking",
    date: today, start: "10:00", end: "12:00", location: "Lab Net", notes: "-",
    creatorId: "U-KOOR-NET", creatorName: "Koor Networking", creatorRole: "KOOR KP",
    token: "NEV-ABS-NET1", active: true, attendanceSubmitted: false,
    geoEnabled: false, geoLat: null, geoLng: null, geoRadius: null, expireMinutes: null
  });
  await activeDb.seedAttendance({
    id: "ATT-SUB-1", sessionId: "S-KOOR-SUBMITTED", token: "NEV-ABS-SUB1",
    userId: "U-STAF-SYS1", userName: "Staf Sys 1", username: "stafsys1",
    activity: "Ngoprek", division: "Sysadmin", date: today, checkIn: new Date().toISOString(),
    status: "Hadir", creatorId: "U-KOOR-SYS", creatorRole: "KOOR KP", lat: null, lng: null, photo: null
  });
  await activeDb.seedAttendance({
    id: "ATT-NET-1", sessionId: "S-KOOR-NET-DRAFT", token: "NEV-ABS-NET1",
    userId: "U-STAF-NET1", userName: "Staf Net 1", username: "stafnet1",
    activity: "Ngoprek", division: "Networking", date: today, checkIn: new Date().toISOString(),
    status: "Hadir", creatorId: "U-KOOR-NET", creatorRole: "KOOR KP", lat: null, lng: null, photo: null
  });

  // B1: KOOR KP edits own draft session before submit -> 200 OK
  {
    const r = await postApi("saveSessions", TOK.KOOR_SYS, [{
      id: "S-KOOR-DRAFT", activity: "Ngoprek", division: "Sysadmin",
      date: today, start: "10:00", end: "12:30", location: "Lab B", notes: "Updated",
      token: "NEV-ABS-DRAFT1"
    }]);
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    const updated = await activeDb.getSessionById("S-KOOR-DRAFT");
    assert.equal(updated.location, "Lab B");
  }

  // B2: KOOR KP edits own session AFTER submit -> 403
  {
    const r = await postApi("saveSessions", TOK.KOOR_SYS, [{
      id: "S-KOOR-SUBMITTED", activity: "Ngoprek", division: "Sysadmin",
      date: today, start: "10:00", end: "12:00", location: "Hacked", notes: "-",
      token: "NEV-ABS-SUB1"
    }]);
    assert.equal(r.status, 403);
    assert.equal(r.json.ok, false);
  }

  // B3: KOOR KP deletes own session AFTER submit -> 403
  {
    const r = await postApi("deleteSession", TOK.KOOR_SYS, { sessionId: "S-KOOR-SUBMITTED" });
    assert.equal(r.status, 403);
    assert.equal(r.json.ok, false);
    assert.ok(await activeDb.getSessionById("S-KOOR-SUBMITTED"), "Submitted session must still exist");
  }

  // B4: KOOR KP deletes attendance on own session AFTER submit -> 403
  {
    const r = await postApi("deleteAttendance", TOK.KOOR_SYS, { attendanceId: "ATT-SUB-1" });
    assert.equal(r.status, 403);
  }

  // B5: KOOR KP deletes attendance on another division's session -> 403
  {
    const r = await postApi("deleteAttendance", TOK.KOOR_SYS, { attendanceId: "ATT-NET-1" });
    assert.equal(r.status, 403);
  }

  // B6: KOOR KP saves attendance on submitted session or another division -> 403
  {
    const rSub = await postApi("saveAttendance", TOK.KOOR_SYS, [{
      id: "ATT-SUB-1", sessionId: "S-KOOR-SUBMITTED", userId: "U-STAF-SYS1", date: today, status: "Alpha"
    }]);
    assert.equal(rSub.status, 403);

    const rNet = await postApi("saveAttendance", TOK.KOOR_SYS, [{
      id: "ATT-NET-1", sessionId: "S-KOOR-NET-DRAFT", userId: "U-STAF-NET1", date: today, status: "Alpha"
    }]);
    assert.equal(rNet.status, 403);
  }

  // B7: STAF attempts admin endpoints -> blocked
  for (const [act, payload, expectedStatus] of [
    ["saveSessions", [], 403],
    ["deleteSession", { sessionId: "S-KOOR-DRAFT" }, 403],
    ["deleteAttendance", { attendanceId: "ATT-SUB-1" }, 403],
    ["saveSettings", { officeLat: 0, officeLng: 0, radius: 100, geofenceEnabled: false }, 403],
    ["submitSessionAttendance", { sessionId: "S-KOOR-DRAFT" }, 403],
    ["purgeData", {}, 403],
    ["createUser", { name: "X", username: "xxx", password: "Password123", role: "HRD" }, 403]
  ]) {
    const r = await postApi(act, TOK.STAF_SYS1, payload);
    assert.equal(r.status, expectedStatus, `STAF must be rejected on ${act}`);
  }
  {
    const r = await postApi("saveAttendance", TOK.STAF_SYS1, []);
    assert.equal(r.json.ignored, true);
  }

  // B8: HRD performs legitimate actions (edit submitted session attendance + delete draft session)
  {
    const rAtt = await postApi("saveAttendance", TOK.HRD, [{
      id: "ATT-SUB-1", sessionId: "S-KOOR-SUBMITTED", userId: "U-STAF-SYS1", date: today, status: "Izin"
    }]);
    assert.equal(rAtt.status, 200);
    assert.equal(rAtt.json.skipped, 0);

    const rDel = await postApi("deleteSession", TOK.HRD, { sessionId: "S-KOOR-DRAFT" });
    assert.equal(rDel.status, 200);
    assert.equal(await activeDb.getSessionById("S-KOOR-DRAFT"), null);
  }

  console.log("PASS [B. Authorization]: all 8 authorization cases passed.");

  /* ---------------------------------------------------------
     C. INTEGRITY & MEDIA LEAK TESTS
  --------------------------------------------------------- */
  // C1: Unknown/spoofed fields injected into saveAttendance & saveSessions
  {
    await activeDb.seedSession({
      id: "S-KOOR-EDIT-1", activity: "Ngoprek", division: "Sysadmin",
      date: today, start: "10:00", end: "12:00", location: "Lab", notes: "-",
      creatorId: "U-KOOR-SYS", creatorName: "Koor Sysadmin", creatorRole: "KOOR KP",
      token: "NEV-ABS-EDIT1", active: true, attendanceSubmitted: false,
      geoEnabled: false, geoLat: null, geoLng: null, geoRadius: null, expireMinutes: null
    });
    const r = await postApi("saveAttendance", TOK.KOOR_SYS, [{
      id: "ATT-CLEAN-1",
      sessionId: "S-KOOR-EDIT-1",
      userId: "U-STAF-SYS1",
      date: "2099-01-01", // should be forced to session.date
      status: "Hadir",
      isAdmin: true,
      injectedEvil: "xss",
      creatorId: "U-HRD",
      creatorRole: "HRD",
      token: "SPOOFED-TOKEN",
      userName: "Fake Name",
      username: "fakeuser",
      photo: "nev-media://000000000000000000000000000000000000000000000000",
      approvedFromPermit: true,
      permitId: "PERMIT-FAKE",
      markedManuallyBy: "U-HRD"
    }]);
    assert.equal(r.status, 200);
    assert.equal(r.json.skipped, 0);
    const saved = (await activeDb.getAttendanceRows()).find(x => x.id === "ATT-CLEAN-1");
    assert.ok(saved, "Clean attendance record saved");
    assert.equal(saved.isAdmin, undefined, "Unknown field must be stripped");
    assert.equal(saved.injectedEvil, undefined, "Unknown field must be stripped");
    assert.equal(saved.creatorId, "U-KOOR-SYS", "creatorId must come from session");
    assert.equal(saved.creatorRole, "KOOR KP", "creatorRole must come from session");
    assert.equal(saved.token, "NEV-ABS-EDIT1", "token must come from session");
    assert.equal(saved.date, today, "date must come from session");
    assert.equal(saved.userName, "Staf Sys 1", "userName must come from DB user");
    assert.equal(saved.username, "stafsys1", "username must come from DB user");
    assert.equal(saved.photo, null, "unverified client photo must not be injected");
    assert.equal(saved.approvedFromPermit, false, "unverified approvedFromPermit must not be injected");
    assert.equal(saved.permitId, null, "unverified permitId must not be injected");
    assert.equal(saved.markedManuallyBy, "U-KOOR-SYS", "markedManuallyBy must come from actor");
  }

  // C2: Concurrent addAttendance requests -> 1 inserts, 1 duplicate, ONLY 1 media row created!
  {
    const mediaBefore = (await activeDb.getMediaIds()).length;
    const [r1, r2] = await Promise.all([
      postApi("addAttendance", TOK.STAF_SYS3, {
        sessionId: "S-KOOR-NOGEO", token: "NEV-ABS-KOORNOGEO", lat: null, lng: null, photo: TINY_PNG_DATA_URL
      }),
      postApi("addAttendance", TOK.STAF_SYS3, {
        sessionId: "S-KOOR-NOGEO", token: "NEV-ABS-KOORNOGEO", lat: null, lng: null, photo: TINY_PNG_DATA_URL
      })
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.json.ok, true);
    assert.equal(r2.json.ok, true);
    assert.equal([r1.json.duplicate, r2.json.duplicate].filter(Boolean).length, 1, "Exactly one concurrent request should be marked duplicate");
    const sys3Rows = (await activeDb.getAttendanceRows()).filter(x => x.sessionId === "S-KOOR-NOGEO" && x.userId === "U-STAF-SYS3");
    assert.equal(sys3Rows.length, 1, "Exactly one attendance row must exist for concurrent requests");
    const mediaAfter = (await activeDb.getMediaIds()).length;
    assert.equal(mediaAfter - mediaBefore, 1, "Concurrent attendance must create only 1 media row");
  }

  // C3: Media leak prevention on attendance insert failure (mock DB rollback test)
  if (!activeDb.isRealMariaDb) {
    const mediaBefore = (await activeDb.getMediaIds()).length;
    mockState.failNextAttendanceInsert = true;
    const r = await postApi("addAttendance", TOK.STAF_SYS2, {
      sessionId: "S-KOOR-NOGEO", token: "NEV-ABS-KOORNOGEO", lat: null, lng: null, photo: TINY_PNG_DATA_URL
    });
    assert.equal(r.status, 500);
    const mediaAfter = (await activeDb.getMediaIds()).length;
    assert.equal(mediaAfter, mediaBefore, "Transaction rollback must leave zero orphan media rows");
  }

  // C4: Deleting attendance whose photo is still referenced by permits must NOT delete media!
  {
    const sharedMediaId = "a".repeat(48);
    const sharedUrl = `nev-media://${sharedMediaId}`;
    await activeDb.seedMedia(sharedMediaId, "U-STAF-SYS2");
    await activeDb.seedPermit({
      id: "PERMIT-SHARED", sessionId: "S-KOOR-EDIT-1", userId: "U-STAF-SYS2",
      status: "Disetujui", photo: sharedUrl
    });
    await activeDb.seedAttendance({
      id: "ATT-SHARED-PHOTO", sessionId: "S-KOOR-EDIT-1", token: "NEV-ABS-EDIT1",
      userId: "U-STAF-SYS2", userName: "Staf Sys 2", username: "stafsys2",
      activity: "Ngoprek", division: "Sysadmin", date: today, checkIn: new Date().toISOString(),
      status: "Izin", creatorId: "U-KOOR-SYS", creatorRole: "KOOR KP", lat: null, lng: null,
      photo: sharedUrl, permitId: "PERMIT-SHARED", approvedFromPermit: true
    });
    const r = await postApi("deleteAttendance", TOK.KOOR_SYS, { attendanceId: "ATT-SHARED-PHOTO" });
    assert.equal(r.status, 200);
    const mediaIds = await activeDb.getMediaIds();
    assert.equal(mediaIds.includes(sharedMediaId), true, "Shared permit media must NOT be deleted when attendance row is deleted");
  }

  console.log(`PASS [C. Integrity & Media]: all integrity cases passed (${activeDb.isRealMariaDb ? "Real MariaDB" : "Transactional Mock Pool"}).`);
} finally {
  server.close();
  if (mariadbPool) await mariadbPool.end();
}
