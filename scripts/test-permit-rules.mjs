import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";

process.env.NODE_ENV = "test";
process.env.NEV_NO_AUTO_START = "1";

const serverMod = await import("../server/index.mjs");
const { app, setPoolForTest, hashPassword, validateSession } = serverMod;

function makeImageDataUrl(tag = 1) {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const body = Buffer.alloc(64, tag & 0xff);
  header.copy(body, 0);
  return `data:image/jpeg;base64,${body.toString("base64")}`;
}

function formatWibDate(ms) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date(ms));
}

function formatWibTime(ms) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false
  }).formatToParts(new Date(ms));
  const h = parts.find(p => p.type === "hour").value;
  const m = parts.find(p => p.type === "minute").value;
  return `${h}:${m}`;
}

// 1. Validate session permitCutoffHours rules
{
  const actor = { id: "U-HRD", name: "HRD", username: "HRD001", role: "HRD", division: null };
  const base = {
    id: "SES-CUT-1", activity: "Rapat Rutin", division: "-", date: "2026-12-26",
    start: "10:00", end: "12:00", token: "NEV-ABS-TESTTOKEN1", meetingMode: "Online"
  };
  assert.equal(validateSession({ ...base }, actor, null).permitCutoffHours, null);
  assert.equal(validateSession({ ...base, permitCutoffHours: 3 }, actor, null).permitCutoffHours, 3);
  assert.equal(validateSession({ ...base, permitCutoffHours: 168 }, actor, null).permitCutoffHours, 168);
  assert.equal(validateSession({ ...base, permitCutoffHours: 0 }, actor, null), null);
  assert.equal(validateSession({ ...base, permitCutoffHours: 169 }, actor, null), null);
  assert.equal(validateSession({ ...base, permitCutoffHours: 2.5 }, actor, null), null);
}

// 2. HTTP endpoint tests for addPermit (H-N jam cutoff + Dispen time range)
const state = {
  users: new Map(),
  auth_sessions: new Map(),
  sessions: new Map(),
  permits: new Map(),
  attendance: new Map(),
  evaluation_forms: new Map(),
  evaluation_responses: new Map(),
  media: new Map(),
  app_settings: new Map([[1, JSON.stringify({ officeLat: null, officeLng: null, radius: 100, geofenceEnabled: false })]]),
  audit_logs: []
};

function runQuery(sql, params = []) {
  const q = sql.replace(/\s+/g, " ").trim();
  if (q.startsWith("SELECT payload FROM app_settings WHERE id = 1")) {
    return [[{ payload: state.app_settings.get(1) }], []];
  }
  if (q.startsWith("SELECT u.*, s.password_fingerprint, s.expires_at FROM auth_sessions s JOIN users u")) {
    const sess = state.auth_sessions.get(params[0]);
    if (!sess) return [[], []];
    const u = state.users.get(sess.user_id);
    return u ? [[{ ...u, password_fingerprint: sess.password_fingerprint, expires_at: sess.expires_at }], []] : [[], []];
  }
  if (q.startsWith("SELECT payload FROM attendance WHERE session_id = ? AND user_id = ?")) {
    const m = [...state.attendance.values()].find(r => r.session_id === params[0] && r.user_id === params[1]);
    return [m ? [{ payload: m.payload }] : [], []];
  }
  if (q.startsWith("SELECT GET_LOCK")) return [[{ acquired: 1 }], []];
  if (q.startsWith("SELECT RELEASE_LOCK")) return [[{ released: 1 }], []];
  if (q.startsWith("INSERT INTO media")) {
    state.media.set(params[0], { id: params[0], owner_id: params[1], mime_type: params[2], file_name: params[3], content: params[4] });
    return [{ affectedRows: 1 }, []];
  }
  const selectById = q.match(/^SELECT payload FROM (\w+) WHERE id = \?(?: FOR UPDATE)?$/);
  if (selectById) {
    const r = state[selectById[1]].get(params[0]);
    return [r ? [{ payload: r.payload }] : [], []];
  }
  const selectAll = q.match(/^SELECT payload FROM (\w+)$/);
  if (selectAll) {
    return [[...state[selectAll[1]].values()].map(r => ({ payload: r.payload })), []];
  }
  const insertMatch = q.match(/^INSERT INTO (\w+) \(([^)]+)\) VALUES \(([^)]+)\)/);
  if (insertMatch) {
    const tbl = insertMatch[1];
    const cols = insertMatch[2].split(",").map(s => s.trim());
    if (tbl === "audit_logs") { state.audit_logs.push(Object.fromEntries(cols.map((c, i) => [c, params[i]]))); return [{ affectedRows: 1 }, []]; }
    const row = Object.fromEntries(cols.map((c, i) => [c, params[i]]));
    state[tbl].set(row.id, row);
    return [{ affectedRows: 1 }, []];
  }
  throw new Error("Unsupported mock SQL: " + q);
}

setPoolForTest({
  execute(s, p) { return Promise.resolve(runQuery(s, p)); },
  query(s, p) { return Promise.resolve(runQuery(s, p)); },
  async getConnection() {
    return {
      execute(s, p) { return Promise.resolve(runQuery(s, p)); },
      query(s, p) { return Promise.resolve(runQuery(s, p)); },
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {}
    };
  }
});

const pwHash = hashPassword("Secret#12345");
const fp = crypto.createHash("sha256").update(pwHash).digest("hex");
const staf = { id: "U-STAF-1", name: "Budi", username: "109032500001", username_key: "109032500001", password_hash: pwHash, role: "STAF", division: "Sysadmin" };
state.users.set(staf.id, staf);
const token = crypto.randomBytes(32).toString("hex");
const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
state.auth_sessions.set(tokenHash, { user_id: staf.id, password_fingerprint: fp, expires_at: new Date(Date.now() + 86400000).toISOString() });

// Compute WIB session timestamps safe away from midnight UTC+7 boundary
const now = Date.now();
const openStartMs = now + 5 * 3600 * 1000;
const openEndMs = openStartMs + 30 * 60 * 1000;
const openDate = formatWibDate(openStartMs);
const openEndDate = formatWibDate(openEndMs);
// Only seed midnight-safe times if openStart & openEnd fall on same WIB date; fallback to future date if near midnight
const safeOpenStart = openDate === openEndDate ? formatWibTime(openStartMs) : "10:00";
const safeOpenEnd = openDate === openEndDate ? formatWibTime(openEndMs) : "12:00";
const safeOpenDate = openDate === openEndDate ? openDate : formatWibDate(now + 2 * 86400000);

const closedStartMs = now + 5 * 60 * 1000; // starts in 5 minutes -> within scan window (start-15m), but AFTER H-3h cutoff!
const closedEndMs = closedStartMs + 45 * 60 * 1000;
const closedDate = formatWibDate(closedStartMs);
const closedStart = formatWibTime(closedStartMs);
const closedEnd = formatWibTime(closedEndMs);
const canTestLiveAttend = closedDate === formatWibDate(closedEndMs) && closedStart < closedEnd;

state.sessions.set("SES-OPEN", {
  id: "SES-OPEN",
  payload: JSON.stringify({
    id: "SES-OPEN", activity: "Rapat Rutin", division: "-", date: safeOpenDate,
    start: safeOpenStart, end: safeOpenEnd, token: "NEV-ABS-OPEN1",
    creatorId: "U-HRD", creatorName: "HRD", creatorRole: "HRD", active: true,
    meetingMode: "Online", geoEnabled: false, permitCutoffHours: 3
  })
});

if (canTestLiveAttend) {
  state.sessions.set("SES-CLOSED", {
    id: "SES-CLOSED",
    payload: JSON.stringify({
      id: "SES-CLOSED", activity: "Ngoprek", division: "Sysadmin", date: closedDate,
      start: closedStart, end: closedEnd, token: "NEV-ABS-CLOSED1",
      creatorId: "U-KOOR", creatorName: "Koor", creatorRole: "KOOR KP", active: true,
      meetingMode: "Online", geoEnabled: false, permitCutoffHours: 3
    })
  });
}

const server = http.createServer(app);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
async function callApi(action, data) {
  const res = await fetch(baseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, authToken: token, data })
  });
  return { status: res.status, body: await res.json() };
}

try {
  // Dispen without time range must fail 400
  const missingDispenTime = await callApi("addPermit", {
    sessionId: "SES-OPEN", type: "Dispen", reason: "Mengikuti lomba kampus.", photo: makeImageDataUrl(1)
  });
  assert.equal(missingDispenTime.status, 400);

  // Dispen with inverted time range must fail 400
  const badDispenTime = await callApi("addPermit", {
    sessionId: "SES-OPEN", type: "Dispen", reason: "Mengikuti lomba kampus.",
    permitStartTime: "15:00", permitEndTime: "13:00", photo: makeImageDataUrl(1)
  });
  assert.equal(badDispenTime.status, 400);

  // Valid Dispen within H-3h cutoff succeeds and saves permitStartTime + permitEndTime
  const okDispen = await callApi("addPermit", {
    sessionId: "SES-OPEN", type: "Dispen", reason: "Menghadiri seminar fakultas.",
    permitStartTime: "09:00", permitEndTime: "11:30", photo: makeImageDataUrl(2)
  });
  assert.equal(okDispen.status, 200);
  assert.equal(okDispen.body.record.permitStartTime, "09:00");
  assert.equal(okDispen.body.record.permitEndTime, "11:30");

  // Past H-3h cutoff rejects Izin, Sakit, AND Dispen, while addAttendance remains allowed!
  if (canTestLiveAttend) {
    for (const pType of ["Izin", "Sakit", "Dispen"]) {
      const blocked = await callApi("addPermit", {
        sessionId: "SES-CLOSED", type: pType, reason: "Melewati batas waktu H-3 jam.",
        permitStartTime: pType === "Dispen" ? closedStart : undefined,
        permitEndTime: pType === "Dispen" ? closedEnd : undefined,
        photo: makeImageDataUrl(3)
      });
      assert.equal(blocked.status, 400, `${pType} past H-3h cutoff must be rejected`);
      assert.match(blocked.body.error, /H-3 jam/);
    }
    const okAttend = await callApi("addAttendance", {
      sessionId: "SES-CLOSED", token: "NEV-ABS-CLOSED1", photo: makeImageDataUrl(4)
    });
    assert.equal(okAttend.status, 200, "STAF must still be able to scan QR Hadir even after permit cutoff");
  }

  // Verify static HTML wiring
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="hrdPermitCutoff"/);
  assert.match(html, /id="koorPermitCutoff"/);
  assert.match(html, /id="permitStartTime"/);
  assert.match(html, /id="permitEndTime"/);
  assert.match(html, /Rentang Waktu Dispen \*/);
  console.log("PASS [Permit Cutoff & Dispen Time Range]: session validation, H-N hour enforcement (Izin/Sakit/Dispen), Hadir scan preserved, and Dispen time-range verified.");
} finally {
  server.close();
}
