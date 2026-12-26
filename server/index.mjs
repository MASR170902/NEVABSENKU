import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createGzip, gzipSync } from "node:zlib";
import "dotenv/config";
import express from "express";
import mysql from "mysql2/promise";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_BATCH = 5000;
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 8;
const CODE_VERSION = "mariadb-v1";
const DOCUMENT_CATEGORIES = ["AD/ART", "Peraturan Organisasi", "SOP", "Tata Tertib", "Kebijakan", "Lainnya"];
const ASPIRATION_CATEGORIES = ["Lingkungan Kerja", "Program/Kegiatan", "Fasilitas", "Kesejahteraan", "Lainnya"];
const ACHIEVEMENT_CATEGORIES = ["Akademik", "Organisasi", "Kepanitiaan", "Kompetisi", "Sertifikasi", "Proyek/Karya", "Lainnya"];
const ACHIEVEMENT_LEVELS = ["Internal NEV", "Kampus", "Regional", "Nasional", "Internasional"];
const EVALUATION_QUESTION_TYPES = ["scale", "choice", "text"];
const EVALUATION_FORM_STATUSES = ["draft", "active", "closed"];

const ENTITY_TABLES = Object.freeze({
  sessions: "sessions",
  attendance: "attendance",
  permits: "permits",
  warnings: "warnings",
  complaints: "complaints",
  aspirations: "aspirations",
  achievements: "achievements",
  evaluations: "staff_evaluations",
  evaluationForms: "evaluation_forms",
  evaluationResponses: "evaluation_responses",
  corrections: "attendance_corrections",
  documents: "documents"
});

const BACKUP_SNAPSHOT_QUERIES = Object.freeze([
  ["Users", "SELECT id, name, username, role, division, created_at, updated_at FROM users ORDER BY id"],
  ["Sessions", "SELECT id, creator_id, division, event_date, active, attendance_submitted, payload, updated_at FROM sessions ORDER BY id"],
  ["Attendance", "SELECT id, session_id, user_id, event_date, payload, updated_at FROM attendance ORDER BY id"],
  ["Permits", "SELECT id, session_id, user_id, status, payload, updated_at FROM permits ORDER BY id"],
  ["Warnings", "SELECT id, target_id, payload, updated_at FROM warnings ORDER BY id"],
  ["Complaints", "SELECT id, request_id, staff_id, status, payload, updated_at FROM complaints ORDER BY id"],
  ["Aspirations", "SELECT id, request_id, staff_id, status, payload, updated_at FROM aspirations ORDER BY id"],
  ["Achievements", "SELECT id, request_id, staff_id, status, payload, updated_at FROM achievements ORDER BY id"],
  ["Evaluations", "SELECT id, staff_id, evaluator_id, period, payload, updated_at FROM staff_evaluations ORDER BY id"],
  ["Evaluation Forms", "SELECT id, creator_id, target_division, status, payload, updated_at FROM evaluation_forms ORDER BY id"],
  ["Evaluation Responses", "SELECT id, request_id, form_id, staff_id, payload, submitted_at FROM evaluation_responses ORDER BY id"],
  ["Corrections", "SELECT id, staff_id, status, payload, updated_at FROM attendance_corrections ORDER BY id"],
  ["Documents", "SELECT id, status, payload, updated_at FROM documents ORDER BY id"],
  ["Profile Photos", "SELECT user_id, media_id, updated_at FROM profile_photos ORDER BY user_id"],
  ["Media", "SELECT id, owner_id, mime_type, file_name, OCTET_LENGTH(content) AS size_bytes, created_at FROM media ORDER BY id"],
  ["Settings", "SELECT id, payload FROM app_settings ORDER BY id"],
  ["Audit Log", "SELECT timestamp, actor_id, actor_name, actor_role, actor_division, action, entity_type, entity_id, summary FROM audit_logs ORDER BY id"]
]);

let pool = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || "nev_absenku",
  user: process.env.DB_USER || "nev_app",
  password: process.env.DB_PASSWORD || "",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: "utf8mb4",
  timezone: "Z"
});

function setPoolForTest(customPool) {
  if (process.env.NODE_ENV !== "test") throw new Error("setPoolForTest hanya boleh dipanggil saat NODE_ENV=test.");
  pool = customPool;
}

const app = express();
app.disable("x-powered-by");

function buildHtmlCsp(nonce) {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src 'self' 'nonce-${nonce}' https://cdnjs.cloudflare.com https://cdn.sheetjs.com https://unpkg.com https://cdn.jsdelivr.net`,
    "script-src-attr 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://unpkg.com https://cdn.jsdelivr.net",
    "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:",
    "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.basemaps.cartocdn.com https://cdnjs.cloudflare.com https://unpkg.com https://cdn.jsdelivr.net",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self' blob:"
  ].join("; ");
}

app.use((_request, response, next) => {
  response.set({
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(self), geolocation=(self), microphone=()",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
  });
  next();
});

app.use(express.json({ limit: MAX_BODY_BYTES, type: ["application/json", "text/plain"] }));

function apiError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function makeId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function safeUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: user.role,
    division: user.division || null
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const digest = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `scrypt$${salt}$${digest}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== "string") return false;
  if (/^sha256\$[a-f0-9]{64}$/i.test(storedHash)) {
    const digest = crypto.createHash("sha256").update(String(password), "utf8").digest("hex");
    const expected = Buffer.from(storedHash.slice(7).toLowerCase(), "hex");
    const actual = Buffer.from(digest, "hex");
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }
  const match = storedHash.match(/^scrypt\$([a-f0-9]{32})\$([a-f0-9]{128})$/i);
  if (!match) return false;
  const expected = Buffer.from(match[2], "hex");
  const actual = crypto.scryptSync(String(password), match[1], expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function validatePassword(password) {
  const value = String(password || "");
  if (value.length < MIN_PASSWORD_LENGTH || value.length > 128) {
    throw apiError("Password harus memiliki 8-128 karakter.");
  }
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) {
    throw apiError("Password harus mengandung huruf dan angka.");
  }
}

function parseJson(value) {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function asDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value;
}

function isValidId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

function isValidTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));
}

function minutes(value) {
  const [hours, mins] = String(value).split(":").map(Number);
  return hours * 60 + mins;
}

function currentWib() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
    iso: new Date().toISOString()
  };
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLng = radians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function entityTable(entity) {
  const table = ENTITY_TABLES[entity];
  if (!table) throw apiError("Jenis data tidak didukung.");
  return table;
}

function entityColumns(entity, record) {
  const columns = { id: String(record.id), payload: JSON.stringify(record) };
  if (entity === "sessions") {
    columns.creator_id = record.creatorId || null;
    columns.division = record.division || null;
    columns.event_date = asDate(record.date);
    columns.active = record.active === true ? 1 : 0;
    columns.attendance_submitted = record.attendanceSubmitted === true ? 1 : 0;
  } else if (entity === "attendance") {
    columns.session_id = record.sessionId || null;
    columns.user_id = record.userId || null;
    columns.event_date = asDate(record.date);
  } else if (entity === "permits") {
    columns.session_id = record.sessionId || null;
    columns.user_id = record.userId || null;
    columns.status = record.status || null;
  } else if (entity === "warnings") {
    columns.target_id = record.targetId || null;
  } else if (entity === "complaints") {
    columns.request_id = String(record.requestId || "").slice(0, 64) || null;
    columns.staff_id = record.staffId || null;
    columns.status = record.status || null;
  } else if (entity === "aspirations") {
    columns.request_id = String(record.requestId || "").slice(0, 64) || null;
    columns.staff_id = record.staffId || null;
    columns.status = record.status || null;
  } else if (entity === "achievements") {
    columns.request_id = String(record.requestId || "").slice(0, 64) || null;
    columns.staff_id = record.staffId || null;
    columns.status = record.status || null;
  } else if (entity === "evaluations") {
    columns.staff_id = record.staffId || null;
    columns.evaluator_id = record.evaluatorId || null;
    columns.period = String(record.period || "").slice(0, 32) || null;
  } else if (entity === "evaluationForms") {
    columns.creator_id = record.creatorId || null;
    columns.target_division = String(record.targetDivision || "ALL").slice(0, 40) || null;
    columns.status = record.status === "closed" ? "closed" : "active";
  } else if (entity === "evaluationResponses") {
    columns.request_id = String(record.requestId || "").slice(0, 64) || null;
    columns.form_id = record.formId || null;
    columns.staff_id = record.staffId || null;
  } else if (entity === "corrections") {
    columns.staff_id = record.staffId || record.userId || null;
    columns.status = record.status || null;
  } else if (entity === "documents") {
    columns.status = record.status || null;
  }
  return columns;
}

async function getRows(entity, connection = pool) {
  const table = entityTable(entity);
  const [rows] = await connection.query(`SELECT payload FROM ${table}`);
  return rows.map(row => parseJson(row.payload));
}

async function getRecord(entity, id, connection = pool) {
  const table = entityTable(entity);
  const [rows] = await connection.execute(`SELECT payload FROM ${table} WHERE id = ?`, [id]);
  return rows[0] ? parseJson(rows[0].payload) : null;
}

async function upsertRecord(entity, record, connection = pool) {
  const table = entityTable(entity);
  const columns = entityColumns(entity, record);
  const names = Object.keys(columns);
  const values = names.map(name => columns[name]);
  const updates = names.filter(name => name !== "id").map(name => `${name} = VALUES(${name})`);
  await connection.execute(
    `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})
     ON DUPLICATE KEY UPDATE ${updates.join(", ")}`,
    values
  );
}

async function insertRecord(entity, record, connection = pool) {
  const table = entityTable(entity);
  const columns = entityColumns(entity, record);
  const names = Object.keys(columns);
  await connection.execute(
    `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
    names.map(name => columns[name])
  );
}

async function replaceRecords(entity, records, connection = pool) {
  if (!Array.isArray(records) || records.length > MAX_BATCH) throw apiError("Format data tidak valid atau terlalu banyak.");
  for (const record of records) {
    if (!record || !isValidId(String(record.id || ""))) continue;
    await upsertRecord(entity, record, connection);
  }
}

async function deleteRecord(entity, id, connection = pool) {
  const table = entityTable(entity);
  await connection.execute(`DELETE FROM ${table} WHERE id = ?`, [id]);
}

async function audit(actor, action, entityType, entityId, summary, connection = pool) {
  await connection.execute(
    `INSERT INTO audit_logs (actor_id, actor_name, actor_role, actor_division, action, entity_type, entity_id, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      actor?.id || null, actor?.name || null, actor?.role || null, actor?.division || null,
      action, entityType, entityId || null, String(summary || "").slice(0, 500)
    ]
  );
}

async function getSettings(connection = pool) {
  const [rows] = await connection.query("SELECT payload FROM app_settings WHERE id = 1");
  return rows[0] ? parseJson(rows[0].payload) : {
    officeLat: null, officeLng: null, radius: 100, geofenceEnabled: false
  };
}

async function setSettings(settings, connection = pool) {
  await connection.execute(
    `INSERT INTO app_settings (id, payload) VALUES (1, ?)
     ON DUPLICATE KEY UPDATE payload = VALUES(payload)`,
    [JSON.stringify(settings)]
  );
}

async function getUsers(connection = pool) {
  const [rows] = await connection.query(
    "SELECT id, name, username, username_key, password_hash, role, division FROM users"
  );
  return rows;
}

function hasValidImageSignature(mimeType, content) {
  if (mimeType === "image/jpeg") {
    return content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return content.length >= 8 &&
      content[0] === 0x89 && content[1] === 0x50 && content[2] === 0x4e && content[3] === 0x47 &&
      content[4] === 0x0d && content[5] === 0x0a && content[6] === 0x1a && content[7] === 0x0a;
  }
  if (mimeType === "image/webp") {
    return content.length >= 12 &&
      content.subarray(0, 4).toString("ascii") === "RIFF" &&
      content.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

function parseImageDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || match[2].length % 4 !== 0) throw apiError("Format foto tidak valid.");
  const content = Buffer.from(match[2], "base64");
  if (!content.length || content.length > 3 * 1024 * 1024) throw apiError("Foto kosong atau melebihi 3 MiB.");
  if (!hasValidImageSignature(match[1], content)) throw apiError("Format foto tidak valid.");
  return { mimeType: match[1], content };
}

async function insertMedia(dataUrl, ownerId, filename = "photo", connection = pool) {
  const { mimeType, content } = parseImageDataUrl(dataUrl);
  const id = crypto.randomBytes(24).toString("hex");
  await connection.execute(
    "INSERT INTO media (id, owner_id, mime_type, file_name, content) VALUES (?, ?, ?, ?, ?)",
    [id, ownerId || null, mimeType, String(filename).slice(0, 255), content]
  );
  return `nev-media://${id}`;
}

async function deleteMediaIfUnreferenced(mediaId, connection = pool) {
  if (!mediaId) return false;
  const mediaUrl = `nev-media://${mediaId}`;
  const [rows] = await connection.execute(
    `SELECT (
       EXISTS(SELECT 1 FROM attendance WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.photo')) = ?)
       OR EXISTS(SELECT 1 FROM permits WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.photo')) = ?)
       OR EXISTS(SELECT 1 FROM profile_photos WHERE media_id = ?)
       OR EXISTS(SELECT 1 FROM documents WHERE JSON_SEARCH(payload, 'one', ?) IS NOT NULL)
       OR EXISTS(SELECT 1 FROM achievements WHERE JSON_SEARCH(payload, 'one', ?) IS NOT NULL)
       OR EXISTS(SELECT 1 FROM complaints WHERE JSON_SEARCH(payload, 'one', ?) IS NOT NULL)
       OR EXISTS(SELECT 1 FROM aspirations WHERE JSON_SEARCH(payload, 'one', ?) IS NOT NULL)
       OR EXISTS(SELECT 1 FROM warnings WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.attachment.mediaUrl')) = ?)
     ) AS in_use`,
    [mediaUrl, mediaUrl, mediaId, mediaId, mediaUrl, mediaUrl, mediaUrl, mediaUrl]
  );
  if (Number(rows[0]?.in_use) > 0) return false;
  await connection.execute("DELETE FROM media WHERE id = ?", [mediaId]);
  return true;
}

async function insertPdfMedia(base64, ownerId, filename = "surat-peringatan.pdf", connection = pool) {
  const encoded = String(base64 || "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw apiError("Data PDF tidak valid.");
  }
  const content = Buffer.from(encoded, "base64");
  if (!content.length || content.length > 3 * 1024 * 1024) throw apiError("Ukuran PDF maksimal 3 MiB.");
  if (content.subarray(0, 5).toString("ascii") !== "%PDF-") throw apiError("File yang diunggah bukan PDF yang valid.");
  const id = crypto.randomBytes(24).toString("hex");
  await connection.execute(
    "INSERT INTO media (id, owner_id, mime_type, file_name, content) VALUES (?, ?, ?, ?, ?)",
    [id, ownerId || null, "application/pdf", String(filename).slice(0, 255), content]
  );
  return `nev-media://${id}`;
}

function validateAndPreparePhotos(rawPhotos) {
  if (rawPhotos !== undefined && !Array.isArray(rawPhotos)) {
    throw apiError("Daftar foto bukti harus berupa array.");
  }
  const photos = Array.isArray(rawPhotos) ? rawPhotos : [];
  if (photos.length > 5) throw apiError("Maksimal 5 foto bukti dapat diunggah.");
  const prepared = photos.map(photo => {
    const parsed = parseImageDataUrl(photo);
    return { dataUrl: photo, bytes: parsed.content.length };
  });
  if (prepared.reduce((sum, photo) => sum + photo.bytes, 0) > 10 * 1024 * 1024) {
    throw apiError("Total ukuran foto maksimal 10 MiB per pengajuan.");
  }
  return prepared;
}

function mediaIdFromUrl(value) {
  return String(value || "").match(/^nev-media:\/\/([a-f0-9]{48})$/i)?.[1] ||
    String(value || "").match(/\/file\/d\/([A-Fa-f0-9]{10,64})\/view/)?.[1] || null;
}

async function actorFor(body) {
  const token = String(body.authToken || "");
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    const error = apiError("Sesi login tidak ditemukan. Silakan login kembali.", 401);
    error.authExpired = true;
    throw error;
  }
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const [rows] = await pool.execute(
    `SELECT u.*, s.password_fingerprint, s.expires_at
     FROM auth_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? LIMIT 1`,
    [tokenHash]
  );
  const row = rows[0];
  const fingerprint = row && crypto.createHash("sha256").update(row.password_hash).digest("hex");
  if (!row || new Date(row.expires_at).getTime() <= Date.now() ||
      fingerprint !== row.password_fingerprint) {
    await pool.execute("DELETE FROM auth_sessions WHERE token_hash = ?", [tokenHash]);
    const error = apiError("Sesi login telah berakhir. Silakan login kembali.", 401);
    error.authExpired = true;
    throw error;
  }
  return {
    id: row.id, name: row.name, username: row.username, role: row.role, division: row.division,
    passwordHash: row.password_hash
  };
}

async function createBackupSnapshot(actor) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat membuat backup database.", 403);
  const connection = await pool.getConnection();
  const tables = {};
  const createdAt = new Date().toISOString();
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");
    for (const [sheetName, query] of BACKUP_SNAPSHOT_QUERIES) {
      const [rows] = await connection.query(query);
      tables[sheetName] = rows.map(row => Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          value instanceof Date ? value.toISOString() :
            value && typeof value === "object" ? JSON.stringify(value) : value
        ])
      ));
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit(actor, "database.backup.snapshot", "database", "", "Snapshot Excel database dibuat.");
  return {
    ok: true,
    createdAt,
    tables,
    note: "Snapshot Excel tidak berisi hash password, token login, atau konten biner media. Gunakan backup .sql.gz untuk pemulihan lengkap."
  };
}

async function getOldAttendancePhotoCandidates(connection, lock = false) {
  const [rows] = await connection.query(
    `SELECT m.id, OCTET_LENGTH(m.content) AS sizeBytes
     FROM media m
     WHERE m.mime_type LIKE 'image/%'
       AND m.created_at < DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 MONTH)
       AND (
         EXISTS (
           SELECT 1 FROM attendance a
           WHERE JSON_UNQUOTE(JSON_EXTRACT(a.payload, '$.photo')) = CONCAT('nev-media://', m.id)
         )
         OR EXISTS (
           SELECT 1 FROM permits p
           WHERE JSON_UNQUOTE(JSON_EXTRACT(p.payload, '$.photo')) = CONCAT('nev-media://', m.id)
         )
       )
       AND NOT EXISTS (
         SELECT 1 FROM profile_photos pp WHERE pp.media_id = m.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM documents d WHERE JSON_SEARCH(d.payload, 'one', m.id) IS NOT NULL
       )
     ORDER BY m.id${lock ? " FOR UPDATE" : ""}`
  );
  return rows.map(row => ({ id: String(row.id), sizeBytes: Number(row.sizeBytes) }));
}

function summarizeOldAttendancePhotos(candidates) {
  const ordered = [...candidates].sort((left, right) => left.id.localeCompare(right.id));
  const bytes = ordered.reduce((total, item) => total + item.sizeBytes, 0);
  const previewToken = crypto.createHash("sha256")
    .update(JSON.stringify(ordered))
    .digest("hex");
  return { photoCount: ordered.length, bytes, previewToken };
}

async function previewOldAttendancePhotos(actor) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengelola foto lama.", 403);
  const candidates = await getOldAttendancePhotoCandidates(pool);
  return { ok: true, ...summarizeOldAttendancePhotos(candidates) };
}

async function deleteOldAttendancePhotos(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengelola foto lama.", 403);
  if (data.confirm !== true || !/^[a-f0-9]{64}$/i.test(String(data.previewToken || ""))) {
    throw apiError("Konfirmasi penghapusan tidak valid. Tinjau pratinjau foto lama terlebih dahulu.");
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const candidates = await getOldAttendancePhotoCandidates(connection, true);
    const summary = summarizeOldAttendancePhotos(candidates);
    if (summary.previewToken !== String(data.previewToken).toLowerCase()) {
      throw apiError("Daftar foto berubah sejak pratinjau. Muat pratinjau kembali sebelum menghapus.");
    }

    let clearedReferences = 0;
    for (const candidate of candidates) {
      const photoUrl = `nev-media://${candidate.id}`;
      for (const entity of ["attendance", "permits"]) {
        const table = entityTable(entity);
        const [rows] = await connection.execute(
          `SELECT id, payload FROM ${table}
           WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.photo')) = ? FOR UPDATE`,
          [photoUrl]
        );
        for (const row of rows) {
          const record = parseJson(row.payload);
          if (record.photo !== photoUrl) continue;
          record.photo = null;
          await upsertRecord(entity, record, connection);
          clearedReferences++;
        }
      }
      await connection.execute("DELETE FROM media WHERE id = ?", [candidate.id]);
    }
    await audit(
      actor, "media.old_attendance_photos.delete", "media", "",
      `Foto bukti absensi/izin lebih dari satu bulan dihapus: ${summary.photoCount}; ukuran konten foto: ${summary.bytes} byte; referensi dibersihkan: ${clearedReferences}.`,
      connection
    );
    await connection.commit();
    return {
      ok: true,
      ...summary,
      clearedReferences,
      mediaIds: candidates.map(item => item.id)
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function createAuthSession(user) {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const fingerprint = crypto.createHash("sha256").update(user.password_hash).digest("hex");
  await pool.execute(
    "INSERT INTO auth_sessions (token_hash, user_id, password_fingerprint, expires_at) VALUES (?, ?, ?, ?)",
    [tokenHash, user.id, fingerprint, new Date(Date.now() + TOKEN_TTL_MS)]
  );
  return token;
}

function isDraftKoor(session) {
  return session?.creatorRole === "KOOR KP" && session.attendanceSubmitted !== true;
}

async function visibleAll(actor) {
  const [users, sessions, attendance, permits, warnings, settings] = await Promise.all([
    getUsers(), getRows("sessions"), getRows("attendance"), getRows("permits"),
    getRows("warnings"), getSettings()
  ]);
  const visibleSessions = sessions.filter(session => {
    if (actor.role === "HRD") return true;
    if (actor.role === "KOOR KP") {
      return session.creatorId === actor.id && session.activity === "Ngoprek" &&
        session.division === actor.division;
    }
    return !session.division || session.division === "-" || session.division === actor.division;
  }).map(session => actor.role === "STAF"
    ? { ...session, token: null, geoLat: null, geoLng: null, geoRadius: null }
    : session);
  const sessionById = new Map(sessions.map(session => [session.id, session]));
  const visibleAttendance = attendance.filter(item => {
    const session = sessionById.get(item.sessionId);
    if (!item.userId || !item.sessionId) return false;
    if (actor.role === "HRD") return !isDraftKoor(session);
    if (actor.role === "KOOR KP") {
      return item.creatorId === actor.id && item.activity === "Ngoprek" && item.division === actor.division;
    }
    return item.userId === actor.id;
  });
  const visiblePermits = permits.filter(item => {
    const session = sessionById.get(item.sessionId);
    if (!item.userId || !item.sessionId) return false;
    if (actor.role === "HRD") return !isDraftKoor(session);
    if (actor.role === "KOOR KP") {
      return item.sessionCreatorId === actor.id && item.sessionActivity === "Ngoprek";
    }
    return item.userId === actor.id;
  });
  const visibleUsers = users.filter(user => actor.role === "HRD"
    ? true
    : actor.role === "KOOR KP"
      ? user.id === actor.id || (user.role === "STAF" && user.division === actor.division)
      : user.id === actor.id);
  return {
    ok: true, version: CODE_VERSION, user: safeUser(actor),
    users: visibleUsers.map(safeUser), sessions: visibleSessions,
    attendance: visibleAttendance, settings,
    permits: visiblePermits,
    warnings: warnings.filter(item => item.id && item.targetId &&
      (actor.role === "HRD" || item.targetId === actor.id))
  };
}

async function checkLoginRate(username) {
  const key = normalizeUsername(username).slice(0, 64);
  const [rows] = await pool.execute(
    "SELECT failures, locked_until FROM login_attempts WHERE username_key = ?",
    [key]
  );
  if (rows[0]?.locked_until && new Date(rows[0].locked_until).getTime() > Date.now()) {
    throw apiError("Terlalu banyak percobaan login gagal. Coba lagi dalam 15 menit.", 429);
  }
  return key;
}

async function recordLoginFailure(key) {
  await pool.execute(
    `INSERT INTO login_attempts (username_key, failures, locked_until) VALUES (?, 1, NULL)
     ON DUPLICATE KEY UPDATE failures = failures + 1,
       locked_until = IF(failures + 1 >= 5, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE), locked_until)`,
    [key]
  );
}

async function authenticate(body) {
  const username = String(body.data?.username || "").trim().slice(0, 64);
  const password = String(body.data?.password || "").slice(0, 200);
  const requestedRole = String(body.data?.role || "").trim();
  const key = await checkLoginRate(username);
  const [rows] = await pool.execute(
    "SELECT id, name, username, username_key, password_hash, role, division FROM users WHERE username_key = ? LIMIT 1",
    [normalizeUsername(username)]
  );
  const user = rows[0];
  if (!user || !verifyPassword(password, user.password_hash) ||
      (requestedRole && requestedRole !== user.role)) {
    await recordLoginFailure(key);
    return {
      ok: false,
      error: requestedRole ? "Username, password, atau role tidak sesuai." : "Username atau password tidak sesuai."
    };
  }
  await pool.execute("DELETE FROM login_attempts WHERE username_key = ?", [key]);
  const authToken = await createAuthSession(user);
  const actor = {
    id: user.id, name: user.name, username: user.username, role: user.role, division: user.division
  };
  await audit(actor, "auth.login", "auth", user.id, "Login berhasil.");
  const mandatoryEvaluations = actor.role === "STAF"
    ? await getPendingMandatoryEvaluationsForStaff(actor)
    : [];
  if (mandatoryEvaluations.length > 0) {
    return { ok: true, authToken, user: safeUser(actor), all: null, mandatoryEvaluations };
  }
  return { ok: true, authToken, user: safeUser(actor), all: await visibleAll(actor), mandatoryEvaluations: [] };
}

function validateSession(raw, actor, old) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      !isValidId(String(raw.id || "")) || !asDate(raw.date) ||
      !isValidTime(raw.start) || !isValidTime(raw.end) ||
      minutes(raw.start) >= minutes(raw.end) ||
      !/^[A-Za-z0-9 _.-]{1,40}$/.test(String(raw.activity || ""))) return null;
  const division = String(raw.division || "-");
  if (division !== "-" && !/^[A-Za-z0-9 _.-]{1,40}$/.test(division)) return null;
  const token = String(raw.token || "");
  if (!/^NEV-ABS-[A-Za-z0-9_-]{4,4000}$/.test(token)) return null;
  const meetingMode = raw.meetingMode === "Online" ? "Online" : "On Site";
  const geoEnabled = meetingMode === "Online" ? false : (raw.geoEnabled === true || raw.geoEnabled === "true");
  const hasGeoLat = raw.geoLat !== null && raw.geoLat !== undefined && raw.geoLat !== "";
  const hasGeoLng = raw.geoLng !== null && raw.geoLng !== undefined && raw.geoLng !== "";
  const geoLat = hasGeoLat ? Number(raw.geoLat) : null;
  const geoLng = hasGeoLng ? Number(raw.geoLng) : null;
  const geoRadius = raw.geoRadius == null || raw.geoRadius === "" ? null : Number(raw.geoRadius);
  const expireMinutes = raw.expireMinutes == null || raw.expireMinutes === "" ? null : Number(raw.expireMinutes);
  const permitCutoffHours = raw.permitCutoffHours == null || raw.permitCutoffHours === "" ? null : Number(raw.permitCutoffHours);
  if (geoEnabled &&
      (!hasGeoLat || !hasGeoLng ||
       !Number.isFinite(geoLat) || geoLat < -90 || geoLat > 90 ||
       !Number.isFinite(geoLng) || geoLng < -180 || geoLng > 180 ||
       !Number.isFinite(geoRadius) || geoRadius < 1 || geoRadius > 5000)) return null;
  if (expireMinutes !== null && (!Number.isFinite(expireMinutes) || expireMinutes < 1 || expireMinutes > 1440)) return null;
  if (permitCutoffHours !== null && (!Number.isInteger(permitCutoffHours) || permitCutoffHours < 1 || permitCutoffHours > 168)) return null;
  if (actor.role === "KOOR KP") {
    if (old && (old.creatorId !== actor.id || old.activity !== "Ngoprek" || old.division !== actor.division)) {
      throw apiError("Koor KP hanya dapat menyimpan sesi Ngoprek miliknya.", 403);
    }
    if (old && old.attendanceSubmitted === true) {
      throw apiError("Sesi Ngoprek yang sudah disubmit ke HRD tidak dapat diubah oleh Koor KP.", 403);
    }
    if (raw.activity !== "Ngoprek" || division !== actor.division) {
      throw apiError("Koor KP hanya dapat menyimpan sesi Ngoprek pada divisinya sendiri.", 403);
    }
  }
  const createdAt = typeof raw.createdAt === "string" && !Number.isNaN(Date.parse(raw.createdAt))
    ? raw.createdAt
    : (old?.createdAt || new Date().toISOString());
  const updatedAt = typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt))
    ? raw.updatedAt
    : (old?.updatedAt || null);
  return {
    id: String(raw.id),
    activity: String(raw.activity),
    division,
    date: String(raw.date),
    start: String(raw.start),
    end: String(raw.end),
    location: String(raw.location || "-").slice(0, 200),
    notes: String(raw.notes || "-").slice(0, 500),
    creatorId: old?.creatorId || actor.id,
    creatorName: old?.creatorName || actor.name,
    creatorRole: old?.creatorRole || actor.role,
    token: old?.token || token,
    active: old ? old.active === true : raw.active === true || raw.active === "true",
    createdAt,
    updatedAt,
    attendanceSubmitted: old?.attendanceSubmitted === true,
    submittedAt: old?.submittedAt || null,
    submittedBy: old?.submittedBy || null,
    submittedByName: old?.submittedByName || null,
    meetingMode,
    geoEnabled,
    geoLat: geoEnabled ? geoLat : null,
    geoLng: geoEnabled ? geoLng : null,
    geoRadius: geoEnabled ? geoRadius : null,
    expireMinutes,
    permitCutoffHours
  };
}

async function saveSessionBatch(actor, data) {
  if (actor.role === "STAF") throw apiError("STAF tidak dapat mengubah sesi.", 403);
  if (!Array.isArray(data) || data.length > MAX_BATCH) throw apiError("Format data tidak valid.");
  let skipped = 0;
  for (const raw of data) {
    const old = raw?.id && isValidId(String(raw.id)) ? await getRecord("sessions", String(raw.id)) : null;
    const clean = validateSession(raw, actor, old);
    if (!clean) { skipped++; continue; }
    await upsertRecord("sessions", clean);
  }
  await audit(actor, "data.bulk_save", "sessions", "", `Simpan massal sesi; dilewati: ${skipped}.`);
  return { ok: true, skipped };
}

function validateAttendance(raw, context = {}) {
  const allowedStatuses = ["Hadir", "Izin", "Sakit", "Dispen", "Alpha"];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = String(raw.id || "");
  const sessionId = String(context.old?.sessionId || raw.sessionId || "");
  const userId = String(context.old?.userId || raw.userId || "");
  const status = String(raw.status || "");
  const dateInput = asDate(raw.date);
  if (!isValidId(id) || !isValidId(sessionId) || !isValidId(userId) ||
      !dateInput || !allowedStatuses.includes(status)) {
    return null;
  }

  const hasLat = raw.lat !== null && raw.lat !== undefined && raw.lat !== "";
  const hasLng = raw.lng !== null && raw.lng !== undefined && raw.lng !== "";
  if (hasLat !== hasLng) return null;
  let lat = null;
  let lng = null;
  if (hasLat) {
    lat = Number(raw.lat);
    lng = Number(raw.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return null;
    }
  }

  let checkIn = context.old?.checkIn || new Date().toISOString();
  if (!context.old && raw.checkIn !== undefined && raw.checkIn !== null && raw.checkIn !== "") {
    if (typeof raw.checkIn !== "string" || Number.isNaN(Date.parse(raw.checkIn))) return null;
    checkIn = new Date(raw.checkIn).toISOString();
  }

  const old = context.old || null;
  const session = context.session || null;
  const targetUser = context.targetUser || null;
  const actor = context.actor || null;
  const approvedPermit = context.approvedPermit || null;

  let photo = old?.photo ?? null;
  let permitId = old?.permitId ?? null;
  let approvedFromPermit = old ? Boolean(old.approvedFromPermit) : false;
  if (approvedPermit) {
    photo = approvedPermit.photo || photo || null;
    permitId = approvedPermit.id;
    approvedFromPermit = true;
  }

  return {
    id,
    sessionId,
    token: old?.token || session?.token || null,
    userId,
    userName: targetUser?.name || old?.userName || "",
    username: targetUser?.username || old?.username || "",
    activity: session?.activity || old?.activity || "",
    division: session?.division || old?.division || "-",
    date: session ? asDate(session.date) || dateInput : dateInput,
    checkIn,
    status,
    creatorId: session?.creatorId || old?.creatorId || actor?.id || null,
    creatorRole: session?.creatorRole || old?.creatorRole || actor?.role || null,
    lat: old ? (old.lat ?? null) : lat,
    lng: old ? (old.lng ?? null) : lng,
    photo,
    permitId,
    approvedFromPermit,
    markedManuallyBy: old?.markedManuallyBy || (!old && !approvedPermit && actor ? actor.id : null)
  };
}

async function saveAttendanceBatch(actor, data) {
  if (actor.role === "STAF") return { ok: true, ignored: true };
  if (!["HRD", "KOOR KP"].includes(actor.role)) throw apiError("Akses ditolak.", 403);
  if (!Array.isArray(data) || data.length > MAX_BATCH) throw apiError("Format data tidak valid.");
  let skipped = 0;
  for (const raw of data) {
    const basic = validateAttendance(raw);
    if (!basic) { skipped++; continue; }
    const old = await getRecord("attendance", basic.id);
    const sessionId = old ? old.sessionId : basic.sessionId;
    const userId = old ? old.userId : basic.userId;
    const session = await getRecord("sessions", sessionId);
    if (!session) { skipped++; continue; }

    const [targets] = await pool.execute("SELECT id, name, username, role, division FROM users WHERE id = ?", [userId]);
    const targetUser = targets[0] || null;

    if (actor.role === "KOOR KP") {
      if (session.creatorId !== actor.id || session.activity !== "Ngoprek" ||
          session.division !== actor.division) {
        throw apiError("Koor KP hanya dapat mengelola absensi sesi Ngoprek milik divisinya.", 403);
      }
      if (session.attendanceSubmitted === true) {
        throw apiError("Absensi sesi ini sudah disubmit ke HRD dan tidak dapat diubah.", 403);
      }
      if (!targetUser || targetUser.role !== "STAF" || targetUser.division !== actor.division) {
        throw apiError("Koor KP hanya dapat mengelola absensi STAF di divisinya.", 403);
      }
    } else if (actor.role === "HRD") {
      if (isDraftKoor(session)) {
        skipped++; continue;
      }
      if (!old && !targetUser) {
        skipped++; continue;
      }
    }

    let approvedPermit = null;
    if (raw.permitId && isValidId(String(raw.permitId))) {
      const candidatePermit = await getRecord("permits", String(raw.permitId));
      if (candidatePermit && candidatePermit.sessionId === session.id &&
          candidatePermit.userId === userId && candidatePermit.status === "Disetujui") {
        approvedPermit = candidatePermit;
      }
    }

    const clean = validateAttendance(raw, { old, session, targetUser, actor, approvedPermit });
    if (!clean) { skipped++; continue; }

    if (!old) {
      const [duplicateRows] = await pool.execute(
        "SELECT id FROM attendance WHERE session_id = ? AND user_id = ? AND id <> ? LIMIT 1",
        [clean.sessionId, clean.userId, clean.id]
      );
      if (duplicateRows[0]) {
        const existing = await getRecord("attendance", duplicateRows[0].id);
        if (existing) {
          clean.id = existing.id;
          clean.checkIn = existing.checkIn || clean.checkIn;
          clean.photo = approvedPermit?.photo || existing.photo || null;
          clean.lat = existing.lat ?? clean.lat ?? null;
          clean.lng = existing.lng ?? clean.lng ?? null;
          clean.permitId = approvedPermit?.id || existing.permitId || null;
          clean.approvedFromPermit = Boolean(approvedPermit || existing.approvedFromPermit);
          clean.markedManuallyBy = existing.markedManuallyBy || actor.id;
        } else {
          skipped++; continue;
        }
      }
    }
    try {
      await upsertRecord("attendance", clean);
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") { skipped++; continue; }
      throw error;
    }
  }
  await audit(actor, "data.bulk_save", "attendance", "", `Simpan massal absensi; dilewati: ${skipped}.`);
  return { ok: true, skipped };
}

async function savePermitBatch(actor, data) {
  if (actor.role === "STAF") return { ok: true, ignored: true };
  if (!["HRD", "KOOR KP"].includes(actor.role)) throw apiError("Akses ditolak.", 403);
  if (!Array.isArray(data) || data.length > MAX_BATCH) throw apiError("Format data tidak valid.");
  let skipped = 0;
  for (const raw of data) {
    if (!raw?.id) { skipped++; continue; }
    const old = await getRecord("permits", String(raw.id));
    if (!old || old.status !== "Menunggu") { skipped++; continue; }
    const session = await getRecord("sessions", old.sessionId);
    if (!session ||
        (actor.role === "KOOR KP" && (old.sessionCreatorId !== actor.id || session.attendanceSubmitted)) ||
        (actor.role === "HRD" && isDraftKoor(session))) { skipped++; continue; }
    const status = ["Disetujui", "Ditolak"].includes(raw.status) ? raw.status : old.status;
    const updated = {
      ...old, status,
      reviewNote: String(raw.reviewNote || "").slice(0, 300),
      reviewedBy: status === "Menunggu" ? null : actor.id,
      reviewedByName: status === "Menunggu" ? null : actor.name,
      reviewedAt: status === "Menunggu" ? null : new Date().toISOString()
    };
    await upsertRecord("permits", updated);
  }
  return { ok: true, skipped };
}

async function findSessionByToken(token) {
  const [rows] = await pool.execute(
    "SELECT payload FROM sessions WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.token')) = ? LIMIT 1",
    [token]
  );
  return rows[0] ? parseJson(rows[0].payload) : null;
}

async function targetGeofence(session) {
  if (session?.meetingMode === "Online") return null;
  const hasGeoCoords = session?.geoEnabled &&
    session.geoLat !== null && session.geoLat !== undefined && session.geoLat !== "" &&
    session.geoLng !== null && session.geoLng !== undefined && session.geoLng !== "" &&
    Number.isFinite(Number(session.geoLat)) && Number.isFinite(Number(session.geoLng));
  if (hasGeoCoords) {
    return { lat: Number(session.geoLat), lng: Number(session.geoLng), radius: Number(session.geoRadius) || 100, label: "lokasi kegiatan" };
  }
  // Kegiatan Ngoprek Koor KP dapat berlangsung di lokasi mana pun. Jangan
  // mewarisi geofence kantor HRD ketika Koor KP tidak mengatur lokasi khusus.
  if (session.creatorRole === "KOOR KP") return null;
  const settings = await getSettings();
  const hasOfficeCoords = settings?.geofenceEnabled &&
    settings.officeLat !== null && settings.officeLat !== undefined && settings.officeLat !== "" &&
    settings.officeLng !== null && settings.officeLng !== undefined && settings.officeLng !== "" &&
    Number.isFinite(Number(settings.officeLat)) && Number.isFinite(Number(settings.officeLng));
  if (hasOfficeCoords) {
    return { lat: Number(settings.officeLat), lng: Number(settings.officeLng), radius: Number(settings.radius) || 100, label: "lokasi kantor" };
  }
  return null;
}

async function addAttendance(actor, data) {
  if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat mengirim absensi dirinya sendiri.", 403);
  if (!isValidId(String(data?.sessionId || "")) || !data.photo) throw apiError("Data absensi tidak valid atau foto selfie belum dilampirkan.");
  const session = await getRecord("sessions", String(data.sessionId));
  if (!session) throw apiError("Kegiatan tidak ditemukan di server.");
  if (session.active !== true || session.attendanceSubmitted === true) throw apiError("Kegiatan ini sudah ditutup.");
  if (!data.token || String(data.token) !== String(session.token)) throw apiError("Token QR tidak cocok. Pindai ulang QR kegiatan.");
  if (session.division && session.division !== "-" && session.division !== actor.division) {
    throw apiError(`Kegiatan ini untuk divisi ${session.division}.`);
  }
  const [existing] = await pool.execute(
    "SELECT payload FROM attendance WHERE session_id = ? AND user_id = ? LIMIT 1",
    [session.id, actor.id]
  );
  if (existing[0]) return { ok: true, record: parseJson(existing[0].payload), duplicate: true };
  const now = currentWib();
  if (now.date !== session.date) throw apiError("QR belum atau sudah melewati tanggal kegiatan.");
  const start = minutes(session.start);
  const end = minutes(session.end);
  const expiry = Number(session.expireMinutes);
  const expireAt = Number.isFinite(expiry) && expiry > 0 ? start + expiry : null;
  const deadline = expireAt !== null && expireAt < end ? expireAt : end + 10;
  if (minutes(now.time) < start - 15) throw apiError("QR belum aktif. Absensi dibuka 15 menit sebelum kegiatan.");
  if (minutes(now.time) > deadline) throw apiError("Absensi sudah melewati batas waktu kegiatan.");

  const rawLat = data?.lat;
  const rawLng = data?.lng;
  const hasLat = rawLat !== null && rawLat !== undefined && rawLat !== "";
  const hasLng = rawLng !== null && rawLng !== undefined && rawLng !== "";
  if (hasLat !== hasLng) throw apiError("Koordinat lokasi tidak valid.");
  const lat = hasLat ? Number(rawLat) : null;
  const lng = hasLng ? Number(rawLng) : null;
  if (hasLat && (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180)) {
    throw apiError("Koordinat lokasi tidak valid.");
  }

  const isOnlineSession = session.meetingMode === "Online";
  const target = await targetGeofence(session);
  const geofenceRequired = !isOnlineSession && (session.creatorRole !== "KOOR KP" || Boolean(target));
  if (geofenceRequired && !target) {
    throw apiError("Lokasi presensi belum dikonfigurasi HRD. Presensi belum dapat dilakukan.", 409);
  }
  if (target) {
    if (lat === null || lng === null) throw apiError("Lokasi perangkat tidak terbaca. Aktifkan GPS lalu coba lagi.");
    const distance = distanceMeters(lat, lng, target.lat, target.lng);
    if (distance > target.radius) {
      throw apiError(`Anda berada di luar radius ${target.label} (${Math.round(distance)} m dari titik, batas ${target.radius} m).`);
    }
  }

  // Validasi format & ukuran foto sebelum mengambil lock / membuka transaksi.
  parseImageDataUrl(data.photo);

  // Serialize duplicate check + simpan media & absensi secara atomik dalam transaksi.
  const connection = await pool.getConnection();
  const lockName = crypto.createHash("sha256")
    .update(`${session.id}:${actor.id}`).digest("hex");
  let locked = false;
  let transactionStarted = false;
  let record = null;
  try {
    const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 5) AS acquired", [lockName]);
    if (Number(lockRows[0]?.acquired) !== 1) throw apiError("Absensi sedang diproses. Silakan coba kembali.", 503);
    locked = true;
    await connection.beginTransaction();
    transactionStarted = true;
    const [rows] = await connection.execute(
      "SELECT payload FROM attendance WHERE session_id = ? AND user_id = ? LIMIT 1",
      [session.id, actor.id]
    );
    if (rows[0]) {
      await connection.rollback();
      transactionStarted = false;
      return { ok: true, record: parseJson(rows[0].payload), duplicate: true };
    }
    const photo = await insertMedia(data.photo, actor.id, `${actor.username}-attendance`, connection);
    record = {
      id: makeId("ATT"), sessionId: session.id, token: session.token,
      userId: actor.id, userName: actor.name, username: actor.username,
      activity: session.activity, division: session.division, date: session.date,
      checkIn: now.iso, status: "Hadir", creatorId: session.creatorId,
      creatorRole: session.creatorRole, lat, lng, photo, permitId: null,
      approvedFromPermit: false
    };
    await insertRecord("attendance", record, connection);
    await connection.commit();
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) {
      try { await connection.rollback(); } catch (_rollbackErr) {}
    }
    throw error;
  } finally {
    if (locked) {
      try { await connection.execute("SELECT RELEASE_LOCK(?)", [lockName]); } catch (_releaseErr) {}
    }
    connection.release();
  }
  await audit(actor, "attendance.checkin", "attendance", record.id, `Check-in berhasil untuk sesi ${session.id}.`);
  return { ok: true, record };
}

async function addPermit(actor, data) {
  if (actor.role !== "STAF") throw apiError("Akses ditolak.", 403);
  const type = String(data?.type || "");
  const reason = String(data?.reason || "").trim();
  if (!isValidId(String(data?.sessionId || "")) ||
      !["Izin", "Sakit", "Dispen"].includes(type) || !reason || !data.photo) {
    throw apiError("Data pengajuan tidak valid. Jenis, alasan, dan foto bukti wajib diisi.");
  }
  const rawStartTime = String(data?.permitStartTime || "").trim();
  const rawEndTime = String(data?.permitEndTime || "").trim();
  const hasTimeRange = Boolean(rawStartTime || rawEndTime);
  if (type === "Dispen" && (!rawStartTime || !rawEndTime)) {
    throw apiError("Rentang waktu dispen (jam mulai dan jam selesai) wajib diisi.");
  }
  if (hasTimeRange && (!isValidTime(rawStartTime) || !isValidTime(rawEndTime) || minutes(rawStartTime) >= minutes(rawEndTime))) {
    throw apiError("Rentang waktu tidak valid. Jam selesai harus lebih besar dari jam mulai.");
  }
  const session = await getRecord("sessions", String(data.sessionId));
  if (!session) throw apiError("Kegiatan tidak ditemukan di server.");
  if (session.division && session.division !== "-" && session.division !== actor.division) {
    throw apiError(`Kegiatan ini untuk divisi ${session.division}.`);
  }
  if (session.attendanceSubmitted === true) {
    throw apiError("Kegiatan ini sudah selesai/disubmit sehingga tidak dapat diajukan perizinan.");
  }
  const cutoffHours = Number(session.permitCutoffHours);
  if (Number.isFinite(cutoffHours) && cutoffHours > 0) {
    const startMs = Date.parse(`${session.date}T${session.start}:00+07:00`);
    const deadlineMs = startMs - cutoffHours * 3600 * 1000;
    if (Number.isFinite(deadlineMs) && Date.now() > deadlineMs) {
      const deadlineWib = new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric",
        hour: "2-digit", minute: "2-digit"
      }).format(new Date(deadlineMs));
      throw apiError(
        `Batas waktu pengajuan perizinan (H-${cutoffHours} jam sebelum mulai) berakhir pada ${deadlineWib} WIB. Anda tetap dapat melakukan scan QR Hadir jika mengikuti kegiatan.`,
        400
      );
    }
  }
  const permits = await getRows("permits");
  const duplicate = permits.find(item => item.sessionId === session.id && item.userId === actor.id && item.status !== "Ditolak");
  if (duplicate) return { ok: true, record: duplicate, duplicate: true };
  const photo = await insertMedia(data.photo, actor.id, `${actor.username}-permit`);
  const record = {
    id: makeId("PERMIT"), sessionId: session.id,
    sessionActivity: session.activity, sessionDivision: session.division,
    sessionDate: session.date, sessionLocation: session.location,
    sessionStart: session.start, sessionEnd: session.end,
    permitStartTime: hasTimeRange ? rawStartTime : null,
    permitEndTime: hasTimeRange ? rawEndTime : null,
    sessionCreatorId: session.creatorId, sessionCreatorRole: session.creatorRole,
    userId: actor.id, userName: actor.name, username: actor.username,
    type, reason: reason.slice(0, 1000), photo, status: "Menunggu",
    submittedAt: new Date().toISOString(), reviewedBy: null,
    reviewedByName: null, reviewedAt: null, reviewNote: null
  };
  await insertRecord("permits", record);
  await audit(actor, "permit.create", "permit", record.id, `Pengajuan ${type} dibuat untuk sesi ${session.id}.`);
  return { ok: true, record };
}

async function updateUserIdentity(actor, data) {
  const [rows] = await pool.execute("SELECT * FROM users WHERE id = ?", [String(data.targetId || "")]);
  const target = rows[0];
  if (!target) throw apiError("Akun tidak ditemukan.", 404);
  if (actor.role === "KOOR KP") {
    if (target.id !== actor.id && (target.role !== "STAF" || target.division !== actor.division)) throw apiError("Koor KP hanya dapat mengedit STAF di divisinya.", 403);
  } else if (actor.role !== "HRD" && target.id !== actor.id) throw apiError("Akses ditolak.", 403);

  const name = data.name === undefined ? target.name : String(data.name).trim();
  const username = data.username === undefined ? target.username : String(data.username).trim();
  let role = target.role;
  let division = target.division;
  if (actor.role === "HRD") {
    role = String(data.role || target.role).trim().toUpperCase();
    division = role === "HRD" ? null : String(data.division ?? target.division ?? "").trim();
    if (target.id === actor.id && role !== target.role) throw apiError("Role akun Anda sendiri tidak dapat diubah.");
  } else if (actor.role === "KOOR KP" && target.id !== actor.id) {
    role = "STAF";
    division = actor.division;
  }
  if (!name || name.length > 100 || !/^[A-Za-z0-9._-]{3,32}$/.test(username)) throw apiError("Nama atau username tidak valid.");
  if (!["STAF", "KOOR KP", "HRD"].includes(role) || (role !== "HRD" && !division)) throw apiError("Role atau divisi tidak valid.");
  const usernameKey = normalizeUsername(username);
  const [duplicates] = await pool.execute("SELECT id FROM users WHERE username_key = ? AND id <> ?", [usernameKey, target.id]);
  if (duplicates.length) throw apiError("Username/NIM sudah digunakan.");
  let passwordHash = target.password_hash;
  if (data.password) {
    validatePassword(data.password);
    passwordHash = hashPassword(data.password);
  }
  await pool.execute(
    `UPDATE users SET name = ?, username = ?, username_key = ?, password_hash = ?, role = ?, division = ?
     WHERE id = ?`,
    [name, username, usernameKey, passwordHash, role, division || null, target.id]
  );
  if (name !== target.name || username !== target.username) {
    for (const entity of ["attendance", "permits"]) {
      const records = await getRows(entity);
      for (const record of records.filter(item => item.userId === target.id)) {
        record.userName = name;
        record.username = username;
        await upsertRecord(entity, record);
      }
    }
  }
  const result = { id: target.id, name, username, role, division: division || null };
  await audit(actor, "user.update", "user", target.id, "Profil akun diperbarui; perubahan kredensial tidak dicatat.");
  return result;
}

async function createUser(actor, data) {
  if (!["HRD", "KOOR KP"].includes(actor.role)) throw apiError("Hanya HRD atau Koor KP yang dapat membuat akun.", 403);
  const name = String(data?.name || "").trim();
  const username = String(data?.username || "").trim();
  const password = String(data?.password || "");
  let role = String(data?.role || "STAF").trim().toUpperCase();
  let division = String(data?.division || "").trim();
  if (!name || name.length > 100 || !/^[A-Za-z0-9._-]{3,32}$/.test(username)) throw apiError("Nama, username/NIM tidak valid.");
  validatePassword(password);
  if (!["STAF", "KOOR KP", "HRD"].includes(role)) throw apiError("Role tidak valid.");
  if (actor.role === "KOOR KP") {
    if (role !== "STAF") throw apiError("Koor KP hanya dapat membuat akun STAF.");
    division = actor.division;
  }
  if (role === "HRD") division = "";
  else if (!division || !/^[A-Za-z0-9 _.-]{1,40}$/.test(division)) throw apiError("Divisi wajib diisi dan harus valid.");
  const usernameKey = normalizeUsername(username);
  const [existing] = await pool.execute("SELECT id FROM users WHERE username_key = ?", [usernameKey]);
  if (existing.length) throw apiError("Username/NIM sudah digunakan.");
  const id = makeId("U");
  await pool.execute(
    "INSERT INTO users (id, name, username, username_key, password_hash, role, division) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, name, username, usernameKey, hashPassword(password), role, division || null]
  );
  const user = { id, name, username, role, division: division || null };
  await audit(actor, "user.create", "user", id, `Akun dibuat: ${username} (${role}).`);
  return user;
}

async function removeUser(actor, data) {
  const id = String(data?.targetId || "");
  if (id === actor.id) throw apiError("Akun yang sedang login tidak dapat dihapus.");
  const [rows] = await pool.execute("SELECT id, username, role, division FROM users WHERE id = ?", [id]);
  const target = rows[0];
  if (!target) throw apiError("Akun tidak ditemukan.", 404);
  if (actor.role === "KOOR KP") {
    if (target.role !== "STAF" || target.division !== actor.division) throw apiError("Akses ditolak.", 403);
  } else if (actor.role !== "HRD") throw apiError("Akses ditolak.", 403);
  const [profilePhotos] = await pool.execute("SELECT media_id FROM profile_photos WHERE user_id = ?", [id]);
  await pool.execute("DELETE FROM profile_photos WHERE user_id = ?", [id]);
  for (const photo of profilePhotos) await pool.execute("DELETE FROM media WHERE id = ?", [photo.media_id]);
  await pool.execute("DELETE FROM users WHERE id = ?", [id]);
  await audit(actor, "user.delete", "user", id, `Akun dihapus: ${target.username}.`);
  return { ok: true };
}

async function reviewComplaint(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat meninjau pengaduan.", 403);
  const id = String(data.complaintId || "");
  const complaint = await getRecord("complaints", id);
  if (!complaint) throw apiError("Pengaduan tidak ditemukan.", 404);
  const status = String(data.status || "");
  if (!["Menunggu", "Diproses", "Selesai", "Ditolak"].includes(status)) throw apiError("Status pengaduan tidak valid.");
  Object.assign(complaint, {
    status, response: String(data.response || "").slice(0, 2000),
    reviewedBy: actor.id, reviewedByName: actor.name,
    reviewedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });
  await upsertRecord("complaints", complaint);
  await audit(actor, "complaint.review", "complaint", id, `Status pengaduan diperbarui menjadi ${status}.`);
  return { ok: true, complaint };
}

async function reviewAspiration(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat meninjau aspirasi.", 403);
  const id = String(data.aspirationId || "");
  const aspiration = await getRecord("aspirations", id);
  if (!aspiration) throw apiError("Aspirasi tidak ditemukan.", 404);
  const status = String(data.status || "");
  if (!["Menunggu", "Diproses", "Selesai", "Ditolak"].includes(status)) throw apiError("Status aspirasi tidak valid.");
  Object.assign(aspiration, {
    status, response: String(data.response || "").trim().slice(0, 2000),
    reviewedBy: actor.id, reviewedByName: actor.name,
    reviewedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });
  await upsertRecord("aspirations", aspiration);
  await audit(actor, "aspiration.review", "aspiration", id, `Status aspirasi diperbarui menjadi ${status}.`);
  return { ok: true, aspiration };
}

async function reviewAchievement(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat memverifikasi pencapaian.", 403);
  const id = String(data.achievementId || "");
  const achievement = await getRecord("achievements", id);
  if (!achievement) throw apiError("Pencapaian tidak ditemukan.", 404);
  const status = String(data.status || "");
  if (!["Menunggu", "Disetujui", "Perlu Perbaikan", "Ditolak"].includes(status)) {
    throw apiError("Status pencapaian tidak valid.");
  }
  Object.assign(achievement, {
    status, response: String(data.response || "").trim().slice(0, 2000),
    reviewedBy: actor.id, reviewedByName: actor.name,
    reviewedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });
  await upsertRecord("achievements", achievement);
  await audit(actor, "achievement.review", "achievement", id, `Status pencapaian diperbarui menjadi ${status}.`);
  return { ok: true, achievement };
}

async function deleteStaffFeedback(actor, data, entity, label, action) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat menghapus data ini.", 403);
  const idKey = entity === "complaints" ? "complaintId" : entity === "aspirations" ? "aspirationId" : "achievementId";
  const id = String(data?.[idKey] || "");
  const record = await getRecord(entity, id);
  if (!record) throw apiError(`${label} tidak ditemukan.`, 404);
  const entityType = entity === "complaints" ? "complaint" : entity === "aspirations" ? "aspiration" : "achievement";
  const mediaIds = new Set();
  if (Array.isArray(record.photos)) {
    for (const photo of record.photos) {
      const mediaId = mediaIdFromUrl(photo);
      if (mediaId) mediaIds.add(mediaId);
    }
  }
  if (entity === "achievements" && record.attachment?.mediaUrl) {
    const attachmentId = mediaIdFromUrl(record.attachment.mediaUrl);
    if (attachmentId) mediaIds.add(attachmentId);
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await deleteRecord(entity, id, connection);
    for (const mediaId of mediaIds) await deleteMediaIfUnreferenced(mediaId, connection);
    await audit(actor, action, entityType, id, `${label} dihapus.`, connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return { ok: true };
}

function todayJakartaDate() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

function isEvaluationExpired(form) {
  return Boolean(form?.dueDate && String(form.dueDate) < todayJakartaDate());
}

function isEvaluationNotStarted(form) {
  return Boolean(form?.startDate && String(form.startDate) > todayJakartaDate());
}

function isStaffExempted(staffId, form) {
  return Boolean(staffId && Array.isArray(form?.exemptedUserIds) && form.exemptedUserIds.includes(staffId));
}

function matchesEvaluationTargetRule(staffUser, form) {
  if (!staffUser || staffUser.role !== "STAF") return false;
  if (form?.targetDivision === "SELECTED" && Array.isArray(form.targetUserIds)) {
    return form.targetUserIds.includes(staffUser.id);
  }
  if (form?.targetDivision === "DIVISIONS" && Array.isArray(form.targetDivisions)) {
    return form.targetDivisions.includes(staffUser.division);
  }
  return !form?.targetDivision || form.targetDivision === "ALL" || form.targetDivision === staffUser.division;
}

function isStaffTargetedByForm(staffUser, form) {
  if (!staffUser || staffUser.role !== "STAF") return false;
  if (form?.status !== "draft" && Array.isArray(form?.targetSnapshotUserIds)) {
    return form.targetSnapshotUserIds.includes(staffUser.id);
  }
  return matchesEvaluationTargetRule(staffUser, form);
}

async function computeTargetSnapshotIds(form) {
  const staff = (await getUsers()).filter(u => u.role === "STAF");
  return staff.filter(u => matchesEvaluationTargetRule(u, form)).map(u => u.id);
}

async function getPendingMandatoryEvaluationsForStaff(actor) {
  if (!actor || actor.role !== "STAF") return [];
  const [forms, rawResponses] = await Promise.all([
    getRows("evaluationForms"),
    getRows("evaluationResponses")
  ]);
  const myResponses = new Map(
    rawResponses
      .filter(item => item.staffId === actor.id)
      .map(item => [item.formId, normalizeEvaluationResponse(item)])
  );
  const pending = forms
    .filter(form =>
      form.mandatory === true &&
      form.status === "active" &&
      !isEvaluationExpired(form) &&
      !isEvaluationNotStarted(form) &&
      !isStaffExempted(actor.id, form) &&
      isStaffTargetedByForm(actor, form)
    )
    .filter(form => {
      const resp = myResponses.get(form.id);
      return !resp || resp.submissionStatus !== "submitted";
    })
    .map(form => {
      const resp = myResponses.get(form.id) || null;
      const questions = Array.isArray(form.questions) ? form.questions : [];
      const answeredCount = resp
        ? questions.filter(q => {
            const ans = (resp.answers || []).find(a => a.questionId === q.id);
            return ans && ans.value !== null && ans.value !== undefined && String(ans.value).trim() !== "";
          }).length
        : 0;
      return {
        id: form.id,
        title: form.title,
        creatorName: form.creatorName || "HRD",
        createdAt: form.createdAt || null,
        publishedAt: form.publishedAt || form.createdAt || null,
        startDate: form.startDate || null,
        dueDate: form.dueDate || null,
        questionCount: questions.length,
        answeredCount,
        totalQuestions: questions.length,
        myStatus: resp ? "proses" : "belum"
      };
    });
  pending.sort((a, b) => {
    const da = a.dueDate || "9999-12-31";
    const db = b.dueDate || "9999-12-31";
    if (da !== db) return da.localeCompare(db);
    return String(a.publishedAt || a.createdAt || "").localeCompare(String(b.publishedAt || b.createdAt || ""));
  });
  return pending;
}

const MANDATORY_EVAL_ALLOWED_STAF_ACTIONS = new Set([
  "getEvaluationForms",
  "saveEvaluationDraft",
  "submitEvaluationResponse",
  "getPendingMandatoryEvaluations",
  "getProfilePhoto"
]);

function validateEvaluationFormInput(data) {
  const title = String(data?.title || "").trim();
  const description = String(data?.description || "").trim().slice(0, 1000);
  const instructions = String(data?.instructions || "").trim().slice(0, 1000);
  const rawDivision = String(data?.targetDivision || "ALL").trim();
  const upperDiv = rawDivision.toUpperCase();
  const targetDivision = !rawDivision || upperDiv === "ALL"
    ? "ALL"
    : upperDiv === "SELECTED"
      ? "SELECTED"
      : upperDiv === "DIVISIONS"
        ? "DIVISIONS"
        : rawDivision;
  const mandatory = data?.mandatory === true || data?.mandatory === "true";
  const rawStartDate = data?.startDate === null || data?.startDate === undefined || String(data.startDate).trim() === ""
    ? null
    : asDate(String(data.startDate).trim());
  if (data?.startDate && String(data.startDate).trim() !== "" && !rawStartDate) {
    throw apiError("Format tanggal mulai evaluasi tidak valid.");
  }
  const rawDueDate = data?.dueDate === null || data?.dueDate === undefined || String(data.dueDate).trim() === ""
    ? null
    : asDate(String(data.dueDate).trim());
  if (data?.dueDate && String(data.dueDate).trim() !== "" && !rawDueDate) {
    throw apiError("Format tenggat waktu evaluasi tidak valid.");
  }
  if (rawStartDate && rawDueDate && rawDueDate < rawStartDate) {
    throw apiError("Tenggat waktu tidak boleh lebih awal daripada tanggal mulai.");
  }
  const requestedStatus = data?.status ? String(data.status).trim() : null;
  if (requestedStatus && !["draft", "active"].includes(requestedStatus)) {
    throw apiError("Status pembuatan evaluasi tidak valid.");
  }
  if (title.length < 3 || title.length > 160) {
    throw apiError("Judul evaluasi wajib diisi (3–160 karakter).");
  }
  let targetUserIds = [];
  let targetDivisions = [];
  if (targetDivision === "SELECTED") {
    const rawIds = Array.isArray(data?.targetUserIds) ? data.targetUserIds : [];
    targetUserIds = [...new Set(rawIds.map(v => String(v || "").trim()).filter(isValidId))];
    if (!targetUserIds.length) {
      throw apiError("Pilih minimal satu staf target untuk evaluasi khusus.");
    }
  } else if (targetDivision === "DIVISIONS") {
    const rawDivs = Array.isArray(data?.targetDivisions) ? data.targetDivisions : [];
    targetDivisions = [...new Set(rawDivs.map(v => String(v || "").trim()).filter(d => /^[A-Za-z0-9 _.-]{1,40}$/.test(d)))];
    if (!targetDivisions.length) {
      throw apiError("Pilih minimal satu divisi target.");
    }
  } else if (targetDivision !== "ALL" && !/^[A-Za-z0-9 _.-]{1,40}$/.test(targetDivision)) {
    throw apiError("Target divisi evaluasi tidak valid.");
  }
  if (!Array.isArray(data?.questions) || !data.questions.length || data.questions.length > 25) {
    throw apiError("Evaluasi harus memiliki 1 sampai 25 pertanyaan.");
  }
  const seenIds = new Set();
  const questions = data.questions.map((raw, index) => {
    if (!raw || typeof raw !== "object") throw apiError(`Format pertanyaan #${index + 1} tidak valid.`);
    const label = String(raw.label || "").trim();
    const type = String(raw.type || "").trim();
    if (label.length < 3 || label.length > 300) {
      throw apiError(`Teks pertanyaan #${index + 1} harus 3–300 karakter.`);
    }
    if (!EVALUATION_QUESTION_TYPES.includes(type)) {
      throw apiError(`Tipe pertanyaan #${index + 1} tidak valid.`);
    }
    let options = [];
    if (type === "choice") {
      const rawOptions = Array.isArray(raw.options) ? raw.options : [];
      options = [...new Set(rawOptions.map(item => String(item || "").trim()).filter(Boolean))];
      if (options.length < 2 || options.length > 8 || options.some(opt => opt.length > 100)) {
        throw apiError(`Pertanyaan pilihan ganda #${index + 1} wajib memiliki 2–8 opsi (maks 100 karakter per opsi).`);
      }
    }
    let id = String(raw.id || "").trim();
    if (!isValidId(id) || seenIds.has(id)) id = `Q-${index + 1}-${crypto.randomBytes(4).toString("hex")}`;
    seenIds.add(id);
    return { id, label, type, required: raw.required !== false, options };
  });
  return {
    title, description, instructions, targetDivision, targetDivisions, targetUserIds,
    mandatory, startDate: rawStartDate, dueDate: rawDueDate, status: requestedStatus, questions
  };
}

function validateEvaluationAnswers(form, rawAnswers, { allowPartial = false } = {}) {
  const answerMap = new Map();
  if (Array.isArray(rawAnswers)) {
    for (const item of rawAnswers) {
      if (item && typeof item === "object" && item.questionId) {
        answerMap.set(String(item.questionId), item.value);
      }
    }
  } else if (rawAnswers && typeof rawAnswers === "object") {
    for (const [k, v] of Object.entries(rawAnswers)) answerMap.set(k, v);
  } else {
    throw apiError("Format jawaban kuesioner tidak valid.");
  }

  return (form.questions || []).map(question => {
    const rawValue = answerMap.get(question.id);
    const empty = rawValue === undefined || rawValue === null || String(rawValue).trim() === "";
    if (empty) {
      if (!allowPartial && question.required !== false) throw apiError(`Pertanyaan wajib belum diisi: ${question.label}`);
      return { questionId: question.id, label: question.label, type: question.type, value: question.type === "scale" ? null : "" };
    }
    if (question.type === "scale") {
      const score = Number(rawValue);
      if (!Number.isInteger(score) || score < 1 || score > 5) {
        throw apiError(`Nilai skala untuk "${question.label}" harus 1 sampai 5.`);
      }
      return { questionId: question.id, label: question.label, type: question.type, value: score };
    }
    if (question.type === "choice") {
      const choice = String(rawValue).trim();
      if (!Array.isArray(question.options) || !question.options.includes(choice)) {
        throw apiError(`Pilihan tidak valid untuk "${question.label}".`);
      }
      return { questionId: question.id, label: question.label, type: question.type, value: choice };
    }
    const text = String(rawValue).trim();
    if (text.length > 2000) throw apiError(`Jawaban "${question.label}" maksimal 2.000 karakter.`);
    return { questionId: question.id, label: question.label, type: question.type, value: text };
  });
}

function normalizeEvaluationResponse(item) {
  if (!item || typeof item !== "object") return item;
  const submissionStatus = item.status === "draft" ? "draft" : "submitted";
  return {
    ...item,
    status: submissionStatus,
    submissionStatus,
    startedAt: item.startedAt || (submissionStatus === "draft" ? item.updatedAt || null : null),
    updatedAt: item.updatedAt || item.submittedAt || item.startedAt || null,
    submittedAt: submissionStatus === "draft" ? null : (item.submittedAt || null)
  };
}

async function getEvaluationForms(actor) {
  if (!["HRD", "STAF"].includes(actor.role)) throw apiError("Akses evaluasi ditolak.", 403);
  const [forms, rawResponses] = await Promise.all([
    getRows("evaluationForms"),
    getRows("evaluationResponses")
  ]);
  const responses = rawResponses.map(normalizeEvaluationResponse);
  const sortedForms = forms.slice().sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  if (actor.role === "HRD") {
    const staff = (await getUsers()).filter(u => u.role === "STAF").map(safeUser);
    const staffById = new Map(staff.map(u => [u.id, u]));
    const uniqueTargetStaff = new Set();
    let totalAssignments = 0;
    let completedAssignments = 0;
    let inProgressAssignments = 0;
    let notStartedAssignments = 0;
    let exemptedAssignments = 0;
    const enriched = sortedForms.map(form => {
      const formResponses = responses
        .filter(item => item.formId === form.id)
        .sort((a, b) => String(b.updatedAt || b.submittedAt || "").localeCompare(String(a.updatedAt || a.submittedAt || "")));
      const respByStaff = new Map(formResponses.map(r => [r.staffId, r]));
      const targetStaff = staff.filter(u => isStaffTargetedByForm(u, form));
      const exemptedIds = Array.isArray(form.exemptedUserIds) ? form.exemptedUserIds : [];
      const exemptedSet = new Set(exemptedIds);
      let completedCount = 0;
      let inProgressCount = 0;
      let notStartedCount = 0;
      let exemptedCount = 0;
      for (const u of targetStaff) {
        if (form.status !== "draft") uniqueTargetStaff.add(u.id);
        const r = respByStaff.get(u.id);
        if (exemptedSet.has(u.id)) {
          exemptedCount++;
        } else if (r && r.submissionStatus === "submitted") {
          completedCount++;
        } else if (r && r.submissionStatus === "draft") {
          inProgressCount++;
        } else {
          notStartedCount++;
        }
      }
      // Include previously-targeted staff who were exempted later (preserve history count)
      for (const exId of exemptedIds) {
        if (staffById.has(exId) && !targetStaff.some(u => u.id === exId)) {
          exemptedCount++;
        }
      }
      if (form.status === "active") {
        totalAssignments += Math.max(0, targetStaff.length - targetStaff.filter(u => exemptedSet.has(u.id)).length);
        completedAssignments += completedCount;
        inProgressAssignments += inProgressCount;
        notStartedAssignments += notStartedCount;
        exemptedAssignments += exemptedCount;
      }
      return {
        ...form,
        instructions: form.instructions || "",
        mandatory: form.mandatory === true,
        startDate: form.startDate || null,
        dueDate: form.dueDate || null,
        publishedAt: form.publishedAt || (form.status === "draft" ? null : form.createdAt || null),
        closedAt: form.closedAt || null,
        expired: isEvaluationExpired(form),
        notStarted: isEvaluationNotStarted(form),
        targetDivisions: Array.isArray(form.targetDivisions) ? form.targetDivisions : [],
        targetUserIds: Array.isArray(form.targetUserIds) ? form.targetUserIds : [],
        targetSnapshotUserIds: Array.isArray(form.targetSnapshotUserIds) ? form.targetSnapshotUserIds : null,
        exemptedUserIds: exemptedIds,
        responses: formResponses,
        responseCount: formResponses.filter(r => r.submissionStatus === "submitted").length,
        completedCount,
        inProgressCount,
        notStartedCount,
        exemptedCount,
        targetCount: targetStaff.length
      };
    });
    const summary = {
      totalForms: enriched.length,
      draftForms: enriched.filter(f => f.status === "draft").length,
      activeForms: enriched.filter(f => f.status === "active").length,
      closedForms: enriched.filter(f => f.status === "closed").length,
      mandatoryForms: enriched.filter(f => f.status === "active" && f.mandatory === true).length,
      uniqueTargetStaff: uniqueTargetStaff.size,
      totalAssignments,
      completedAssignments,
      inProgressAssignments,
      notStartedAssignments,
      exemptedAssignments
    };
    return { ok: true, forms: enriched, staff, summary };
  }
  const myByForm = new Map(responses.filter(item => item.staffId === actor.id).map(item => [item.formId, item]));
  const visible = sortedForms
    .filter(form => form.status !== "draft")
    .filter(form => isStaffTargetedByForm(actor, form) || myByForm.has(form.id))
    .map(form => ({
      ...form,
      instructions: form.instructions || "",
      mandatory: form.mandatory === true,
      startDate: form.startDate || null,
      dueDate: form.dueDate || null,
      publishedAt: form.publishedAt || form.createdAt || null,
      expired: isEvaluationExpired(form),
      notStarted: isEvaluationNotStarted(form),
      isExempted: isStaffExempted(actor.id, form),
      targetDivisions: form.targetDivision === "DIVISIONS" && Array.isArray(form.targetDivisions) ? form.targetDivisions : [],
      targetUserIds: undefined,
      targetSnapshotUserIds: undefined,
      exemptedUserIds: undefined,
      myResponse: myByForm.get(form.id) || null
    }));
  const pendingMandatory = await getPendingMandatoryEvaluationsForStaff(actor);
  return { ok: true, forms: visible, mandatoryEvaluations: pendingMandatory };
}

async function createEvaluationForm(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat membuat evaluasi.", 403);
  const validated = validateEvaluationFormInput(data);
  const now = new Date().toISOString();
  const status = validated.status || "active";
  const snapshotIds = status === "active" ? await computeTargetSnapshotIds(validated) : null;
  const record = {
    id: makeId("EVF"),
    creatorId: actor.id,
    creatorName: actor.name,
    targetDivision: validated.targetDivision,
    targetDivisions: validated.targetDivisions,
    targetUserIds: validated.targetUserIds,
    targetSnapshotUserIds: snapshotIds,
    exemptedUserIds: [],
    mandatory: validated.mandatory,
    startDate: validated.startDate,
    dueDate: validated.dueDate,
    status,
    title: validated.title,
    description: validated.description,
    instructions: validated.instructions,
    questions: validated.questions,
    createdAt: now,
    publishedAt: status === "active" ? now : null,
    closedAt: null,
    updatedAt: now
  };
  await insertRecord("evaluationForms", record);
  const label = status === "draft" ? "Draf evaluasi disimpan" : "Evaluasi dipublikasikan";
  await audit(actor, status === "draft" ? "evaluation_form.draft" : "evaluation_form.create", "evaluation_form", record.id, `${label}: ${record.title}${record.mandatory ? " (Wajib)" : ""}.`);
  return { ok: true, form: record };
}

async function updateEvaluationForm(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengubah evaluasi.", 403);
  const id = String(data?.formId || "");
  const form = await getRecord("evaluationForms", id);
  if (!form) throw apiError("Evaluasi tidak ditemukan.", 404);
  const validated = validateEvaluationFormInput(data);
  const now = new Date().toISOString();
  const changes = [];
  if (form.title !== validated.title) changes.push("judul");
  if ((form.mandatory === true) !== validated.mandatory) changes.push(validated.mandatory ? "kewajiban→Wajib" : "kewajiban→Tidak Wajib");
  if ((form.dueDate || null) !== validated.dueDate) changes.push(`tenggat→${validated.dueDate || "tanpa batas"}`);
  if ((form.startDate || null) !== validated.startDate) changes.push(`mulai→${validated.startDate || "-"}`);
  const prevTargetKey = JSON.stringify([form.targetDivision, form.targetDivisions || [], form.targetUserIds || []]);
  const nextTargetKey = JSON.stringify([validated.targetDivision, validated.targetDivisions, validated.targetUserIds]);
  let targetSnapshotUserIds = Array.isArray(form.targetSnapshotUserIds) ? form.targetSnapshotUserIds : null;
  let exemptedUserIds = Array.isArray(form.exemptedUserIds) ? form.exemptedUserIds.slice() : [];
  if (prevTargetKey !== nextTargetKey) changes.push("target");
  if (form.status !== "draft" && (prevTargetKey !== nextTargetKey || !targetSnapshotUserIds)) {
    const newSnapshot = await computeTargetSnapshotIds(validated);
    if (prevTargetKey !== nextTargetKey) {
      const oldSet = new Set(targetSnapshotUserIds || []);
      const newSet = new Set(newSnapshot);
      for (const oldId of oldSet) {
        if (!newSet.has(oldId) && !exemptedUserIds.includes(oldId)) exemptedUserIds.push(oldId);
      }
      exemptedUserIds = exemptedUserIds.filter(exId => !newSet.has(exId));
    }
    targetSnapshotUserIds = newSnapshot;
  }
  const updated = {
    ...form,
    title: validated.title,
    description: validated.description,
    instructions: validated.instructions,
    targetDivision: validated.targetDivision,
    targetDivisions: validated.targetDivisions,
    targetUserIds: validated.targetUserIds,
    targetSnapshotUserIds,
    exemptedUserIds,
    mandatory: validated.mandatory,
    startDate: validated.startDate,
    dueDate: validated.dueDate,
    questions: validated.questions,
    updatedAt: now
  };
  await upsertRecord("evaluationForms", updated);
  await audit(actor, "evaluation_form.update", "evaluation_form", id, `Evaluasi diperbarui: ${updated.title}${changes.length ? " (" + changes.join(", ") + ")" : ""}.`);
  return { ok: true, form: updated };
}

async function updateEvaluationFormStatus(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengubah status evaluasi.", 403);
  const id = String(data?.formId || "");
  const form = await getRecord("evaluationForms", id);
  if (!form) throw apiError("Evaluasi tidak ditemukan.", 404);
  const status = String(data?.status || "");
  if (!EVALUATION_FORM_STATUSES.includes(status)) throw apiError("Status evaluasi tidak valid.");
  const now = new Date().toISOString();
  const prevStatus = form.status;
  form.status = status;
  if (status === "active") {
    if (!form.publishedAt) form.publishedAt = now;
    if (!Array.isArray(form.targetSnapshotUserIds) || prevStatus === "draft") {
      form.targetSnapshotUserIds = await computeTargetSnapshotIds(form);
    }
    form.closedAt = null;
  } else if (status === "closed") {
    form.closedAt = now;
  }
  form.updatedAt = now;
  await upsertRecord("evaluationForms", form);
  const action = prevStatus === "draft" && status === "active" ? "evaluation_form.publish" : "evaluation_form.status";
  await audit(actor, action, "evaluation_form", id, `Status evaluasi diubah: ${prevStatus} → ${status}.`);
  return { ok: true, form };
}

async function duplicateEvaluationForm(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat menduplikasi evaluasi.", 403);
  const sourceId = String(data?.formId || "");
  const source = await getRecord("evaluationForms", sourceId);
  if (!source) throw apiError("Evaluasi sumber tidak ditemukan.", 404);
  const now = new Date().toISOString();
  const newQuestions = (Array.isArray(source.questions) ? source.questions : []).map((q, idx) => ({
    id: `Q-${idx + 1}-${crypto.randomBytes(4).toString("hex")}`,
    label: q.label,
    type: q.type,
    required: q.required !== false,
    options: Array.isArray(q.options) ? q.options.slice() : []
  }));
  const record = {
    id: makeId("EVF"),
    creatorId: actor.id,
    creatorName: actor.name,
    targetDivision: source.targetDivision || "ALL",
    targetDivisions: Array.isArray(source.targetDivisions) ? source.targetDivisions.slice() : [],
    targetUserIds: Array.isArray(source.targetUserIds) ? source.targetUserIds.slice() : [],
    targetSnapshotUserIds: null,
    exemptedUserIds: [],
    mandatory: source.mandatory === true,
    startDate: null,
    dueDate: null,
    status: "draft",
    title: `${String(source.title || "Evaluasi").slice(0, 148)} (Salinan)`,
    description: source.description || "",
    instructions: source.instructions || "",
    questions: newQuestions,
    createdAt: now,
    publishedAt: null,
    closedAt: null,
    updatedAt: now
  };
  await insertRecord("evaluationForms", record);
  await audit(actor, "evaluation_form.duplicate", "evaluation_form", record.id, `Evaluasi diduplikasi dari ${source.id}: ${record.title}.`);
  return { ok: true, form: record };
}

async function exemptEvaluationStaff(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat membebaskan kewajiban staf.", 403);
  const formId = String(data?.formId || "");
  const staffId = String(data?.staffId || "");
  const exempted = data?.exempted === true;
  if (!isValidId(staffId)) throw apiError("ID staf tidak valid.");
  const form = await getRecord("evaluationForms", formId);
  if (!form) throw apiError("Evaluasi tidak ditemukan.", 404);
  const current = Array.isArray(form.exemptedUserIds) ? form.exemptedUserIds.slice() : [];
  const next = exempted
    ? [...new Set([...current, staffId])]
    : current.filter(id => id !== staffId);
  form.exemptedUserIds = next;
  form.updatedAt = new Date().toISOString();
  await upsertRecord("evaluationForms", form);
  await audit(actor, exempted ? "evaluation_staff.exempt" : "evaluation_staff.unexempt", "evaluation_form", formId, `Staf ${staffId} ${exempted ? "dibebaskan dari" : "dikembalikan ke"} kewajiban evaluasi.`);
  return { ok: true, form };
}

async function deleteEvaluationForm(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat menghapus evaluasi.", 403);
  const id = String(data?.formId || "");
  const form = await getRecord("evaluationForms", id);
  if (!form) throw apiError("Evaluasi tidak ditemukan.", 404);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute("DELETE FROM evaluation_responses WHERE form_id = ?", [id]);
    await connection.execute("DELETE FROM evaluation_forms WHERE id = ?", [id]);
    await audit(actor, "evaluation_form.delete", "evaluation_form", id, `Evaluasi dihapus: ${form.title}.`, connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return { ok: true };
}

async function saveEvaluationDraft(actor, data) {
  if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat menyimpan draft evaluasi.", 403);
  const formId = String(data?.formId || "");
  const form = await getRecord("evaluationForms", formId);
  if (!form) throw apiError("Evaluasi tidak ditemukan.", 404);
  if (form.status === "draft") throw apiError("Evaluasi belum dipublikasikan oleh HRD.", 400);
  if (form.status !== "active") throw apiError("Evaluasi sudah ditutup oleh HRD.", 400);
  if (isEvaluationExpired(form)) throw apiError("Tenggat waktu evaluasi sudah berakhir.", 400);
  if (isEvaluationNotStarted(form)) throw apiError("Periode pengisian evaluasi belum dimulai.", 400);
  if (isStaffExempted(actor.id, form)) throw apiError("Anda dibebaskan dari evaluasi ini.", 403);
  if (!isStaffTargetedByForm(actor, form)) {
    throw apiError("Evaluasi ini tidak ditujukan untuk divisi Anda.", 403);
  }
  const answers = validateEvaluationAnswers(form, data?.answers, { allowPartial: true });
  const now = new Date().toISOString();
  const [existingRows] = await pool.execute("SELECT id, payload FROM evaluation_responses WHERE form_id = ? AND staff_id = ?", [form.id, actor.id]);
  if (existingRows[0]) {
    const existing = existingRows[0].payload ? parseJson(existingRows[0].payload) : await getRecord("evaluationResponses", existingRows[0].id);
    if (!existing || existing.status !== "draft") {
      throw apiError("Anda sudah menyelesaikan evaluasi ini.", 409);
    }
    const updated = {
      ...existing,
      staffName: actor.name,
      staffUsername: actor.username,
      division: actor.division,
      answers,
      status: "draft",
      startedAt: existing.startedAt || existing.updatedAt || now,
      updatedAt: now,
      submittedAt: null
    };
    await upsertRecord("evaluationResponses", updated);
    await audit(actor, "evaluation_response.draft", "evaluation_response", updated.id, `STAF menyimpan draft evaluasi: ${form.title}.`);
    return { ok: true, response: normalizeEvaluationResponse(updated) };
  }
  const record = {
    id: makeId("EVR"),
    requestId: null,
    formId: form.id,
    staffId: actor.id,
    staffName: actor.name,
    staffUsername: actor.username,
    division: actor.division,
    answers,
    status: "draft",
    startedAt: now,
    updatedAt: now,
    submittedAt: null
  };
  await upsertRecord("evaluationResponses", record);
  await audit(actor, "evaluation_response.draft", "evaluation_response", record.id, `STAF mulai mengisi evaluasi: ${form.title}.`);
  return { ok: true, response: normalizeEvaluationResponse(record) };
}

async function submitEvaluationResponse(actor, data) {
  if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat mengisi kuesioner evaluasi.", 403);
  const requestId = String(data?.requestId || makeId("REQ"));
  if (!isValidId(requestId)) throw apiError("ID permintaan evaluasi tidak valid.");
  const formId = String(data?.formId || "");
  const form = await getRecord("evaluationForms", formId);
  if (!form) throw apiError("Evaluasi tidak ditemukan.", 404);
  if (form.status === "draft") throw apiError("Evaluasi belum dipublikasikan oleh HRD.", 400);
  if (form.status !== "active") throw apiError("Evaluasi sudah ditutup oleh HRD.", 400);
  if (isEvaluationExpired(form)) throw apiError("Tenggat waktu evaluasi sudah berakhir.", 400);
  if (isEvaluationNotStarted(form)) throw apiError("Periode pengisian evaluasi belum dimulai.", 400);
  if (isStaffExempted(actor.id, form)) throw apiError("Anda dibebaskan dari evaluasi ini.", 403);
  if (!isStaffTargetedByForm(actor, form)) {
    throw apiError("Evaluasi ini tidak ditujukan untuk divisi Anda.", 403);
  }
  const answers = validateEvaluationAnswers(form, data?.answers);

  const [existingReq] = await pool.execute("SELECT payload, staff_id FROM evaluation_responses WHERE request_id = ?", [requestId]);
  if (existingReq[0]) {
    if (existingReq[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
    return { ok: true, response: normalizeEvaluationResponse(parseJson(existingReq[0].payload)), duplicate: true };
  }
  const now = new Date().toISOString();
  const [existingStaff] = await pool.execute("SELECT id, payload FROM evaluation_responses WHERE form_id = ? AND staff_id = ?", [form.id, actor.id]);
  if (existingStaff[0]) {
    const existing = existingStaff[0].payload ? parseJson(existingStaff[0].payload) : await getRecord("evaluationResponses", existingStaff[0].id);
    if (existing && existing.status === "draft") {
      const upgraded = {
        ...existing,
        requestId,
        staffName: actor.name,
        staffUsername: actor.username,
        division: actor.division,
        answers,
        status: "submitted",
        startedAt: existing.startedAt || existing.updatedAt || now,
        updatedAt: now,
        submittedAt: now
      };
      await upsertRecord("evaluationResponses", upgraded);
      await audit(actor, "evaluation_response.submit", "evaluation_response", upgraded.id, `STAF mengirim evaluasi: ${form.title}.`);
      const pendingMandatory = await getPendingMandatoryEvaluationsForStaff(actor);
      return { ok: true, response: normalizeEvaluationResponse(upgraded), mandatoryEvaluations: pendingMandatory };
    }
    throw apiError("Anda sudah mengisi evaluasi ini.", 409);
  }

  const record = {
    id: makeId("EVR"),
    requestId,
    formId: form.id,
    staffId: actor.id,
    staffName: actor.name,
    staffUsername: actor.username,
    division: actor.division,
    answers,
    status: "submitted",
    startedAt: now,
    updatedAt: now,
    submittedAt: now
  };
  try {
    await insertRecord("evaluationResponses", record);
  } catch (error) {
    if (error.code !== "ER_DUP_ENTRY") throw error;
    const [dups] = await pool.execute("SELECT payload, staff_id FROM evaluation_responses WHERE request_id = ?", [requestId]);
    if (dups[0]) {
      if (dups[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
      return { ok: true, response: normalizeEvaluationResponse(parseJson(dups[0].payload)), duplicate: true };
    }
    throw apiError("Anda sudah mengisi evaluasi ini.", 409);
  }
  await audit(actor, "evaluation_response.submit", "evaluation_response", record.id, `STAF mengisi evaluasi: ${form.title}.`);
  const pendingMandatory = await getPendingMandatoryEvaluationsForStaff(actor);
  return { ok: true, response: normalizeEvaluationResponse(record), mandatoryEvaluations: pendingMandatory };
}

async function deleteEvaluationResponse(actor, data) {
  if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat menghapus jawaban evaluasi.", 403);
  const id = String(data?.responseId || "");
  const record = await getRecord("evaluationResponses", id);
  if (!record) throw apiError("Jawaban evaluasi tidak ditemukan.", 404);
  await deleteRecord("evaluationResponses", id);
  await audit(actor, "evaluation_response.delete", "evaluation_response", id, `Jawaban evaluasi oleh ${record.staffName || record.staffId} dihapus.`);
  return { ok: true };
}

async function handleAction(body) {
  const action = String(body.action || "");
  const data = body.data && typeof body.data === "object" ? body.data : {};
  if (action === "login") return authenticate(body);
  if (action === "logout") {
    const token = String(body.authToken || "");
    if (/^[a-f0-9]{64}$/i.test(token)) {
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      await pool.execute("DELETE FROM auth_sessions WHERE token_hash = ?", [tokenHash]);
    }
    return { ok: true };
  }

  const actor = await actorFor(body);
  if (actor.role === "STAF" && !MANDATORY_EVAL_ALLOWED_STAF_ACTIONS.has(action)) {
    const pendingEvaluations = await getPendingMandatoryEvaluationsForStaff(actor);
    if (pendingEvaluations.length > 0) {
      const error = apiError(
        `Akses dibatasi. Selesaikan ${pendingEvaluations.length} evaluasi wajib terlebih dahulu sebelum menggunakan fitur lainnya.`,
        403
      );
      error.mandatoryEvaluationRequired = true;
      error.pendingEvaluations = pendingEvaluations;
      throw error;
    }
  }
  if (action === "getPendingMandatoryEvaluations") {
    const mandatoryEvaluations = actor.role === "STAF"
      ? await getPendingMandatoryEvaluationsForStaff(actor)
      : [];
    return { ok: true, mandatoryEvaluations };
  }
  if (action === "getAll") return visibleAll(actor);
  if (action === "getDatabaseBackupSnapshot") return createBackupSnapshot(actor);
  if (action === "previewOldAttendancePhotos") return previewOldAttendancePhotos(actor);
  if (action === "deleteOldAttendancePhotos") return deleteOldAttendancePhotos(actor, data);
  if (action === "saveSessions") return saveSessionBatch(actor, data);
  if (action === "saveAttendance") return saveAttendanceBatch(actor, data);
  if (action === "savePermits") return savePermitBatch(actor, data);
  if (action === "saveSettings") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengubah lokasi/radius kantor.", 403);
    const lat = data.officeLat == null || data.officeLat === "" ? null : Number(data.officeLat);
    const lng = data.officeLng == null || data.officeLng === "" ? null : Number(data.officeLng);
    const radius = data.radius == null || data.radius === "" ? 100 : Number(data.radius);
    if ((lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
        (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) ||
        (Number.isFinite(radius) && (radius < 1 || radius > 5000))) throw apiError("Pengaturan lokasi tidak valid.");
    await setSettings({
      officeLat: lat, officeLng: lng,
      radius: Number.isFinite(radius) ? radius : 100,
      geofenceEnabled: data.geofenceEnabled === true || data.geofenceEnabled === "true"
    });
    await audit(actor, "settings.update", "settings", "", "Pengaturan lokasi/radius kantor diperbarui.");
    return { ok: true };
  }
  if (action === "resolveToken") {
    if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat melakukan absensi.", 403);
    const session = await findSessionByToken(String(data.token || ""));
    if (!session) throw apiError("Token QR tidak valid atau kegiatan sudah dihapus.");
    if (session.division && session.division !== "-" && session.division !== actor.division) throw apiError(`Kegiatan ini untuk divisi ${session.division}.`);
    // Koordinat sesi diperlukan klien untuk menampilkan/menjalankan validasi
    // lokasi kegiatan. Token tetap tidak pernah dikirim kembali.
    const { token, ...safeSession } = session;
    return { ok: true, session: safeSession };
  }
  if (action === "checkSession") {
    if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat memeriksa QR.", 403);
    const session = await getRecord("sessions", String(data.sessionId || ""));
    if (!session || data.token !== session.token) throw apiError("Kegiatan atau token QR tidak valid.");
    return { ok: true, active: session.active === true && session.attendanceSubmitted !== true };
  }
  if (action === "setSessionActive") {
    const session = await getRecord("sessions", String(data.sessionId || ""));
    if (!session) throw apiError("Kegiatan/QR tidak ditemukan.");
    if (actor.role === "KOOR KP") {
      if (session.creatorId !== actor.id || session.activity !== "Ngoprek" || session.division !== actor.division) throw apiError("Koor KP hanya dapat mengubah QR Ngoprek miliknya.", 403);
      if (session.attendanceSubmitted) throw apiError("Absensi sesi ini sudah disubmit ke HRD.", 403);
    } else if (actor.role !== "HRD") throw apiError("Akses ditolak.", 403);
    session.active = data.active === true || data.active === "true";
    await upsertRecord("sessions", session);
    await audit(actor, session.active ? "session.activate" : "session.deactivate", "session", session.id, "Status QR diubah.");
    return { ok: true, active: session.active };
  }
  if (action === "submitSessionAttendance") {
    if (actor.role !== "KOOR KP") throw apiError("Hanya Koor KP yang dapat men-submit absensi Ngoprek.", 403);
    const session = await getRecord("sessions", String(data.sessionId || ""));
    if (!session || session.creatorId !== actor.id || session.activity !== "Ngoprek" || session.division !== actor.division) {
      throw apiError("Koor KP hanya dapat men-submit sesi Ngoprek miliknya.");
    }
    if (!session.attendanceSubmitted) {
      Object.assign(session, {
        attendanceSubmitted: true, active: false, submittedAt: new Date().toISOString(),
        submittedBy: actor.id, submittedByName: actor.name
      });
      await upsertRecord("sessions", session);
      await audit(actor, "attendance.submit", "session", session.id, "Absensi sesi diserahkan ke HRD.");
    }
    return { ok: true, session: {
      id: session.id, active: session.active, attendanceSubmitted: true,
      submittedAt: session.submittedAt, submittedBy: session.submittedBy, submittedByName: session.submittedByName
    } };
  }
  if (action === "addAttendance") return addAttendance(actor, data);
  if (action === "addPermit") return addPermit(actor, data);
  if (action === "createUser") return { ok: true, user: await createUser(actor, data) };
  if (action === "updateUser") return { ok: true, user: await updateUserIdentity(actor, data) };
  if (action === "deleteUser") return removeUser(actor, data);
  if (action === "deleteSession") {
    const sessionId = String(data.sessionId || "");
    if (!isValidId(sessionId)) throw apiError("ID kegiatan tidak valid.");
    if (!["HRD", "KOOR KP"].includes(actor.role)) throw apiError("Akses ditolak.", 403);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [sessionRows] = await connection.execute("SELECT payload FROM sessions WHERE id = ? FOR UPDATE", [sessionId]);
      const session = sessionRows[0] ? parseJson(sessionRows[0].payload) : null;
      if (!session) throw apiError("Kegiatan tidak ditemukan.", 404);
      if (actor.role === "KOOR KP") {
        if (session.creatorId !== actor.id || session.activity !== "Ngoprek" || session.division !== actor.division) {
          throw apiError("Akses ditolak.", 403);
        }
        if (session.attendanceSubmitted === true) {
          throw apiError("Sesi Ngoprek yang sudah disubmit ke HRD tidak dapat dihapus oleh Koor KP.", 403);
        }
      }
      const [attRows] = await connection.execute("SELECT id, payload FROM attendance WHERE session_id = ? FOR UPDATE", [session.id]);
      const [permRows] = await connection.execute("SELECT id, payload FROM permits WHERE session_id = ? FOR UPDATE", [session.id]);
      const sessionAttendance = attRows.map(row => parseJson(row.payload));
      const sessionPermits = permRows.map(row => parseJson(row.payload));
      const mediaIds = new Set([...sessionAttendance, ...sessionPermits]
        .map(item => mediaIdFromUrl(item.photo)).filter(Boolean));
      await connection.execute("DELETE FROM attendance WHERE session_id = ?", [session.id]);
      await connection.execute("DELETE FROM permits WHERE session_id = ?", [session.id]);
      await deleteRecord("sessions", session.id, connection);
      for (const mediaId of mediaIds) await deleteMediaIfUnreferenced(mediaId, connection);
      await audit(actor, "session.delete", "session", session.id, "Kegiatan dihapus.", connection);
      await connection.commit();
      return { ok: true };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
  if (action === "deleteAttendance") {
    const id = String(data.attendanceId || "");
    if (!isValidId(id)) throw apiError("ID absensi tidak valid.");
    if (!["HRD", "KOOR KP"].includes(actor.role)) throw apiError("Akses ditolak.", 403);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [attRows] = await connection.execute("SELECT payload FROM attendance WHERE id = ? FOR UPDATE", [id]);
      const record = attRows[0] ? parseJson(attRows[0].payload) : null;
      if (!record) throw apiError("Data absensi tidak ditemukan.", 404);
      if (actor.role === "KOOR KP") {
        const [sessRows] = await connection.execute("SELECT payload FROM sessions WHERE id = ? FOR UPDATE", [String(record.sessionId || "")]);
        const session = sessRows[0] ? parseJson(sessRows[0].payload) : null;
        if (!session || session.creatorId !== actor.id || session.activity !== "Ngoprek" ||
            session.division !== actor.division || record.division !== actor.division) {
          throw apiError("Akses ditolak.", 403);
        }
        if (session.attendanceSubmitted === true) {
          throw apiError("Absensi pada sesi yang sudah disubmit ke HRD tidak dapat dihapus oleh Koor KP.", 403);
        }
      }
      await deleteRecord("attendance", id, connection);
      const mediaId = mediaIdFromUrl(record.photo);
      if (mediaId) await deleteMediaIfUnreferenced(mediaId, connection);
      await audit(actor, "attendance.delete", "attendance", id, "Data absensi dihapus.", connection);
      await connection.commit();
      return { ok: true };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
  if (action === "purgeData") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat menghapus data absensi.", 403);
    const photoIds = new Set();
    for (const entity of ["attendance", "permits"]) {
      for (const record of await getRows(entity)) {
        const mediaId = mediaIdFromUrl(record.photo);
        if (mediaId) photoIds.add(mediaId);
      }
    }
    for (const entity of ["sessions", "attendance", "permits"]) {
      await pool.query(`DELETE FROM ${entityTable(entity)}`);
    }
    for (const mediaId of photoIds) await deleteMediaIfUnreferenced(mediaId);
    await audit(actor, "data.purge", "attendance", "", "Data sesi, absensi, izin, dan media terkait dihapus.");
    return { ok: true };
  }
  if (action === "issueWarning") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat menerbitkan SP.", 403);
    const [targets] = await pool.execute("SELECT id, name, username, role, division FROM users WHERE id = ?", [String(data.targetId || "")]);
    const target = targets[0];
    if (!target || !["STAF", "KOOR KP"].includes(target.role)) throw apiError("Penerima SP tidak valid.");
    if (!["SP1", "SP2", "SP3"].includes(data.level) || !String(data.reason || "").trim()) throw apiError("Data SP tidak valid.");
    const validType = data.validType === "period_end" ? "period_end" : data.validType === "date" ? "date" : null;
    if (validType === "date" && !asDate(data.validUntil)) throw apiError("Tanggal berlaku SP wajib diisi dengan format yang valid.");
    if (validType !== "period_end" && data.validUntil && !asDate(data.validUntil)) throw apiError("Tanggal berlaku SP tidak valid.");
    const pdfBase64 = String(data.pdfBase64 || "");
    const hasPdf = !!pdfBase64;
    if (hasPdf && (String(data.pdfMimeType || "") !== "application/pdf" || !/\.pdf$/i.test(String(data.pdfFileName || "")))) {
      throw apiError("Dokumen SP harus berupa PDF.");
    }
    const id = String(data.id || "");
    if (!isValidId(id)) throw apiError("Data SP tidak valid.");
    const old = await getRecord("warnings", id);
    if (old) return { ok: true, record: old, duplicate: true };
    const wib = currentWib();
    const year = Number(wib.date.slice(0, 4));
    const month = Number(wib.date.slice(5, 7));
    const romanMonths = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
    const sequence = (await getRows("warnings")).reduce((maximum, warning) => {
      const match = String(warning.number || "").match(/^(\d+)\/SP\/NEV\/[IVX]+\/(\d{4})$/);
      return match && Number(match[2]) === year ? Math.max(maximum, Number(match[1])) : maximum;
    }, 0) + 1;
    const manualNumber = String(data.number || "").replace(/[\r\n]+/g, " ").trim().slice(0, 80);
    const number = manualNumber || `${String(sequence).padStart(3, "0")}/SP/NEV/${romanMonths[month - 1]}/${year}`;
    let attachmentRef = null;
    if (hasPdf) {
      const mediaUrl = await insertPdfMedia(pdfBase64, actor.id, String(data.pdfFileName || "surat-peringatan.pdf"));
      attachmentRef = {
        mediaUrl, fileName: String(data.pdfFileName || "surat-peringatan.pdf").slice(0, 255),
        mimeType: "application/pdf", fileSize: Buffer.from(pdfBase64, "base64").length,
        uploadedAt: new Date().toISOString(), uploadedBy: actor.id
      };
    }
    const validUntil = validType === "period_end" ? null : (asDate(data.validUntil) || null);
    const record = {
      id, number,
      level: data.level, targetId: target.id, targetName: target.name,
      targetUsername: target.username, targetRole: target.role, targetDivision: target.division,
      reason: String(data.reason).slice(0, 1000), action: String(data.action || "").slice(0, 500),
      validType: validType || (validUntil ? "date" : null),
      validUntil, issuedBy: actor.id, issuedByName: actor.name,
      issuedAt: new Date().toISOString(), readAt: null, attachment: attachmentRef
    };
    await upsertRecord("warnings", record);
    await audit(actor, "warning.issue", "warning", id, `Surat peringatan ${record.level} diterbitkan.`);
    return { ok: true, record };
  }
  if (action === "markWarningRead") {
    const warning = await getRecord("warnings", String(data.id || ""));
    if (!warning || warning.targetId !== actor.id) throw apiError("SP tidak ditemukan atau akses ditolak.", 403);
    if (!warning.readAt) {
      warning.readAt = new Date().toISOString();
      await upsertRecord("warnings", warning);
      await audit(actor, "warning.read", "warning", warning.id, "Penerima membaca surat peringatan.");
    }
    return { ok: true, readAt: warning.readAt };
  }
  if (action === "deleteWarning") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mencabut SP.", 403);
    const warning = await getRecord("warnings", String(data.id || ""));
    if (warning?.attachment?.mediaUrl) {
      const mediaId = mediaIdFromUrl(warning.attachment.mediaUrl);
      if (mediaId) await pool.execute("DELETE FROM media WHERE id = ?", [mediaId]);
    }
    await deleteRecord("warnings", String(data.id || ""));
    await audit(actor, "warning.revoke", "warning", String(data.id || ""), "Surat peringatan dicabut.");
    return { ok: true };
  }
  if (action === "downloadWarningAttachment") {
    const warning = await getRecord("warnings", String(data.id || ""));
    if (!warning || !warning.attachment?.mediaUrl) throw apiError("Dokumen SP tidak ditemukan.", 404);
    if (actor.role !== "HRD" && warning.targetId !== actor.id) throw apiError("Akses dokumen ditolak.", 403);
    const mediaId = mediaIdFromUrl(warning.attachment.mediaUrl);
    const [files] = await pool.execute("SELECT mime_type, file_name, content FROM media WHERE id = ?", [mediaId]);
    if (!files[0] || files[0].mime_type !== "application/pdf") throw apiError("File PDF tidak ditemukan.", 404);
    await audit(actor, "warning.download", "warning", warning.id, "Dokumen SP diunduh.");
    return { ok: true, fileName: files[0].file_name, mimeType: files[0].mime_type, base64: Buffer.from(files[0].content).toString("base64") };
  }
  if (action === "getComplaints") {
    if (!["STAF", "HRD"].includes(actor.role)) throw apiError("Akses pengaduan ditolak.", 403);
    const records = await getRows("complaints");
    return { ok: true, records: records.filter(item => actor.role === "HRD" || item.staffId === actor.id) };
  }
  if (action === "submitComplaint") {
    if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat mengirim pengaduan.", 403);
    const requestId = String(data.requestId || makeId("REQ"));
    if (!isValidId(requestId)) throw apiError("ID permintaan pengaduan tidak valid.");
    const photoPayloads = validateAndPreparePhotos(data.photos);
    const record = {
      id: makeId("CMP"), requestId,
      submittedAt: new Date().toISOString(), staffId: actor.id, staffName: actor.name,
      staffUsername: actor.username, division: actor.division, category: String(data.category || "").slice(0, 80),
      subject: String(data.subject || "").slice(0, 160), message: String(data.message || "").slice(0, 3000),
      photos: [],
      status: "Menunggu", response: "", reviewedBy: null, reviewedByName: null, reviewedAt: null,
      updatedAt: new Date().toISOString()
    };
    if (!record.subject || !record.message) throw apiError("Subjek dan isi pengaduan wajib diisi.");
    const [existing] = await pool.execute("SELECT payload, staff_id FROM complaints WHERE request_id = ?", [requestId]);
    if (existing[0]) {
      if (existing[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
      return { ok: true, complaint: parseJson(existing[0].payload), duplicate: true };
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (let index = 0; index < photoPayloads.length; index += 1) {
        record.photos.push(await insertMedia(photoPayloads[index].dataUrl, actor.id, `${actor.username}-complaint-${index + 1}`, connection));
      }
      await insertRecord("complaints", record, connection);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error.code !== "ER_DUP_ENTRY") throw error;
      const [duplicates] = await pool.execute("SELECT payload, staff_id FROM complaints WHERE request_id = ?", [requestId]);
      if (!duplicates[0]) throw error;
      if (duplicates[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
      return { ok: true, complaint: parseJson(duplicates[0].payload), duplicate: true };
    } finally {
      connection.release();
    }
    await audit(actor, "complaint.create", "complaint", record.id, "Pengaduan dibuat.");
    return { ok: true, complaint: record };
  }
  if (action === "reviewComplaint") return reviewComplaint(actor, data);
  if (action === "deleteComplaint") return deleteStaffFeedback(actor, data, "complaints", "Pengaduan", "complaint.delete");
  if (action === "getAspirations") {
    if (!["STAF", "HRD"].includes(actor.role)) throw apiError("Akses aspirasi ditolak.", 403);
    const records = await getRows("aspirations");
    return { ok: true, records: records.filter(item => actor.role === "HRD" || item.staffId === actor.id) };
  }
  if (action === "submitAspiration") {
    if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat mengirim aspirasi.", 403);
    const requestId = String(data.requestId || makeId("REQ"));
    if (!isValidId(requestId)) throw apiError("ID permintaan aspirasi tidak valid.");
    const category = String(data.category || "").trim();
    const subject = String(data.subject || "").trim();
    const message = String(data.message || "").trim();
    if (!ASPIRATION_CATEGORIES.includes(category)) throw apiError("Kategori aspirasi tidak valid.");
    if (!subject || subject.length > 120 || message.length < 10 || message.length > 3000) {
      throw apiError("Judul aspirasi wajib diisi (maksimal 120 karakter) dan detail harus 10-3.000 karakter.");
    }
    const photoPayloads = validateAndPreparePhotos(data.photos);
    const record = {
      id: makeId("ASP"), requestId,
      submittedAt: new Date().toISOString(), staffId: actor.id, staffName: actor.name,
      staffUsername: actor.username, division: actor.division, category, subject, message,
      photos: [],
      status: "Menunggu", response: "", reviewedBy: null, reviewedByName: null, reviewedAt: null,
      updatedAt: new Date().toISOString()
    };
    const [existing] = await pool.execute("SELECT payload, staff_id FROM aspirations WHERE request_id = ?", [requestId]);
    if (existing[0]) {
      if (existing[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
      return { ok: true, aspiration: parseJson(existing[0].payload), duplicate: true };
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (let index = 0; index < photoPayloads.length; index += 1) {
        record.photos.push(await insertMedia(photoPayloads[index].dataUrl, actor.id, `${actor.username}-aspiration-${index + 1}`, connection));
      }
      await insertRecord("aspirations", record, connection);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error.code !== "ER_DUP_ENTRY") throw error;
      const [duplicates] = await pool.execute("SELECT payload, staff_id FROM aspirations WHERE request_id = ?", [requestId]);
      if (!duplicates[0]) throw error;
      if (duplicates[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
      return { ok: true, aspiration: parseJson(duplicates[0].payload), duplicate: true };
    } finally {
      connection.release();
    }
    await audit(actor, "aspiration.create", "aspiration", record.id, "Aspirasi dibuat.");
    return { ok: true, aspiration: record };
  }
  if (action === "reviewAspiration") return reviewAspiration(actor, data);
  if (action === "deleteAspiration") return deleteStaffFeedback(actor, data, "aspirations", "Aspirasi", "aspiration.delete");
  if (action === "getAchievements") {
    if (!["STAF", "HRD"].includes(actor.role)) throw apiError("Akses NEV Achievements ditolak.", 403);
    const records = await getRows("achievements");
    return { ok: true, records: records.filter(item => actor.role === "HRD" || item.staffId === actor.id) };
  }
  if (action === "submitAchievement") {
    if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat mengirim pencapaian.", 403);
    const requestId = String(data.requestId || makeId("REQ"));
    if (!isValidId(requestId)) throw apiError("ID permintaan pencapaian tidak valid.");
    const category = String(data.category || "").trim();
    const level = String(data.level || "").trim();
    const title = String(data.title || "").trim();
    const date = asDate(data.achievementDate);
    const description = String(data.description || "").trim();
    const role = String(data.role || "").trim();
    const organizer = String(data.organizer || "").trim();
    const evidenceUrl = String(data.evidenceUrl || "").trim();
    if (!ACHIEVEMENT_CATEGORIES.includes(category) || !ACHIEVEMENT_LEVELS.includes(level)) throw apiError("Kategori atau tingkat pencapaian tidak valid.");
    if (!title || title.length > 160 || !date || description.length < 10 || description.length > 3000 || role.length > 160 || organizer.length > 160 || evidenceUrl.length > 500) {
      throw apiError("Lengkapi judul, tanggal, deskripsi, dan data pencapaian dengan format yang valid.");
    }
    if (evidenceUrl && !/^https:\/\//i.test(evidenceUrl)) throw apiError("Tautan bukti harus menggunakan HTTPS.");
    const photoPayloads = validateAndPreparePhotos(data.photos);
    const docBase64 = String(data.documentBase64 || "");
    const hasDoc = !!docBase64;
    const docFileName = String(data.documentFileName || "dokumen-pencapaian.pdf").trim().slice(0, 255) || "dokumen-pencapaian.pdf";
    if (hasDoc && (String(data.documentMimeType || "") !== "application/pdf" || !/\.pdf$/i.test(docFileName))) {
      throw apiError("Dokumen pencapaian harus berupa PDF.");
    }
    const record = {
      id: makeId("ACH"), requestId, submittedAt: new Date().toISOString(),
      staffId: actor.id, staffName: actor.name, staffUsername: actor.username, division: actor.division,
      category, level, title, achievementDate: date, description, role, organizer, evidenceUrl,
      photos: [], attachment: null,
      status: "Menunggu", response: "", reviewedBy: null, reviewedByName: null, reviewedAt: null,
      updatedAt: new Date().toISOString()
    };
    const [existing] = await pool.execute("SELECT payload, staff_id FROM achievements WHERE request_id = ?", [requestId]);
    if (existing[0]) {
      if (existing[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
      return { ok: true, achievement: parseJson(existing[0].payload), duplicate: true };
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (let index = 0; index < photoPayloads.length; index += 1) {
        record.photos.push(await insertMedia(photoPayloads[index].dataUrl, actor.id, `${actor.username}-achievement-${index + 1}`, connection));
      }
      if (hasDoc) {
        const mediaUrl = await insertPdfMedia(docBase64, actor.id, docFileName, connection);
        record.attachment = {
          mediaUrl, fileName: docFileName, mimeType: "application/pdf",
          fileSize: Buffer.from(docBase64, "base64").length,
          uploadedAt: new Date().toISOString(), uploadedBy: actor.id
        };
      }
      await insertRecord("achievements", record, connection);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error.code !== "ER_DUP_ENTRY") throw error;
      const [duplicates] = await pool.execute("SELECT payload, staff_id FROM achievements WHERE request_id = ?", [requestId]);
      if (!duplicates[0]) throw error;
      if (duplicates[0].staff_id !== actor.id) throw apiError("ID permintaan sudah digunakan.", 409);
      return { ok: true, achievement: parseJson(duplicates[0].payload), duplicate: true };
    } finally {
      connection.release();
    }
    await audit(actor, "achievement.create", "achievement", record.id, "Pengajuan pencapaian dibuat.");
    return { ok: true, achievement: record };
  }
  if (action === "downloadAchievementDocument") {
    if (!["STAF", "HRD"].includes(actor.role)) throw apiError("Akses dokumen NEV Achievements ditolak.", 403);
    const id = String(data.achievementId || "");
    const achievement = await getRecord("achievements", id);
    if (!achievement || !achievement.attachment?.mediaUrl) throw apiError("Dokumen pencapaian tidak ditemukan.", 404);
    if (actor.role !== "HRD" && achievement.staffId !== actor.id) throw apiError("Akses dokumen pencapaian ditolak.", 403);
    const mediaId = mediaIdFromUrl(achievement.attachment.mediaUrl);
    const [files] = await pool.execute("SELECT mime_type, file_name, content FROM media WHERE id = ?", [mediaId]);
    if (!files[0] || files[0].mime_type !== "application/pdf") throw apiError("File PDF tidak ditemukan.", 404);
    await audit(actor, "achievement.document.download", "achievement", achievement.id, "Dokumen NEV Achievements diunduh.");
    return { ok: true, fileName: files[0].file_name, mimeType: files[0].mime_type, base64: Buffer.from(files[0].content).toString("base64") };
  }
  if (action === "reviewAchievement") return reviewAchievement(actor, data);
  if (action === "deleteAchievement") return deleteStaffFeedback(actor, data, "achievements", "Pencapaian", "achievement.delete");
  if (action === "getEvaluationForms") return getEvaluationForms(actor);
  if (action === "createEvaluationForm") return createEvaluationForm(actor, data);
  if (action === "updateEvaluationForm") return updateEvaluationForm(actor, data);
  if (action === "updateEvaluationFormStatus") return updateEvaluationFormStatus(actor, data);
  if (action === "duplicateEvaluationForm") return duplicateEvaluationForm(actor, data);
  if (action === "exemptEvaluationStaff") return exemptEvaluationStaff(actor, data);
  if (action === "deleteEvaluationForm") return deleteEvaluationForm(actor, data);
  if (action === "saveEvaluationDraft") return saveEvaluationDraft(actor, data);
  if (action === "submitEvaluationResponse") return submitEvaluationResponse(actor, data);
  if (action === "deleteEvaluationResponse") return deleteEvaluationResponse(actor, data);
  if (action === "getEvaluations") {
    throw apiError("Fitur Penilaian Staf sudah dinonaktifkan.", 404);
    /* Riwayat tabel evaluations dipertahankan untuk keamanan data lama, tetapi
       tidak lagi tersedia sebagai fitur aplikasi. */
    /*
    const records = await getRows("evaluations");
    return {
      ok: true,
      records: records.filter(item => actor.role === "HRD" ||
        (actor.role === "KOOR KP" && item.division === actor.division) ||
        item.staffId === actor.id)
    };
    */
  }
  if (action === "submitEvaluation") {
    throw apiError("Fitur Penilaian Staf sudah dinonaktifkan.", 404);
    /*
    if (!["HRD", "KOOR KP"].includes(actor.role)) throw apiError("Hanya HRD atau Koor KP yang dapat memberi penilaian.", 403);
    const staffId = String(data.staffId || data.targetId || "");
    const [targets] = await pool.execute("SELECT id, name, username, role, division FROM users WHERE id = ?", [staffId]);
    const target = targets[0];
    if (!target || target.role !== "STAF") throw apiError("Staf tidak ditemukan.");
    if (actor.role === "KOOR KP" && target.division !== actor.division) throw apiError("Staf berada di luar divisi Anda.", 403);
    const period = String(data.period || "");
    if (!asDate(period)) throw apiError("Periode penilaian tidak valid.");
    const records = await getRows("evaluations");
    if (records.some(item => item.staffId === target.id && item.evaluatorId === actor.id && item.period === period)) {
      throw apiError("Anda sudah memberi penilaian kepada staf ini pada periode tersebut.");
    }
    const scores = ["discipline", "responsibility", "teamwork", "initiative", "performance"]
      .map(key => Number(data[key]));
    if (scores.some(score => !Number.isInteger(score) || score < 1 || score > 5)) {
      throw apiError("Setiap kriteria penilaian harus bernilai 1 sampai 5.");
    }
    const record = {
      ...data, id: makeId("EVAL"), staffId: target.id, staffName: target.name,
      staffUsername: target.username, evaluatorId: actor.id, evaluatorName: actor.name,
      evaluatorRole: actor.role, division: target.division, period,
      average: scores.reduce((sum, score) => sum + score, 0) / scores.length,
      submittedAt: new Date().toISOString(), createdAt: new Date().toISOString()
    };
    try {
      await insertRecord("evaluations", record);
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        throw apiError("Evaluator ini sudah menilai staf tersebut pada periode yang sama.");
      }
      throw error;
    }
    await audit(actor, "evaluation.submit", "evaluation", record.id, "Penilaian staf disimpan.");
    return { ok: true, record };
    */
  }
  if (action === "getCorrectionRequests") {
    if (!["STAF", "HRD"].includes(actor.role)) throw apiError("Akses koreksi absensi ditolak.", 403);
    const records = await getRows("corrections");
    return { ok: true, records: records.filter(item => actor.role === "HRD" || item.staffId === actor.id) };
  }
  if (action === "submitAttendanceCorrection") {
    if (actor.role !== "STAF") throw apiError("Hanya STAF yang dapat mengajukan koreksi.", 403);
    const attendanceId = String(data.attendanceId || "");
    const attendance = await getRecord("attendance", attendanceId);
    const requestedStatus = String(data.requestedStatus || "");
    const reason = String(data.reason || "").trim();
    if (!attendance || attendance.userId !== actor.id) throw apiError("Data absensi tidak ditemukan atau akses ditolak.", 403);
    if (!["Hadir", "Izin", "Sakit", "Dispen"].includes(requestedStatus) || reason.length < 8 || reason.length > 500) {
      throw apiError("Status koreksi atau alasan tidak valid.");
    }
    if (data.requestedCheckIn && !isValidTime(data.requestedCheckIn)) throw apiError("Jam masuk koreksi tidak valid.");
    const existing = (await getRows("corrections")).find(item =>
      item.attendanceId === attendanceId && item.status === "Menunggu");
    if (existing) throw apiError("Pengajuan koreksi untuk absensi ini masih menunggu review.");
    const record = {
      ...data, id: makeId("COR"), staffId: actor.id, staffName: actor.name,
      attendanceId, originalStatus: attendance.status, sessionId: attendance.sessionId,
      date: attendance.date, activity: attendance.activity,
      requestedStatus, reason, division: actor.division,
      status: "Menunggu", submittedAt: new Date().toISOString()
    };
    await upsertRecord("corrections", record);
    return { ok: true, record };
  }
  if (action === "reviewAttendanceCorrection") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat meninjau koreksi.", 403);
    const record = await getRecord("corrections", String(data.id || ""));
    if (!record) throw apiError("Pengajuan koreksi tidak ditemukan.", 404);
    if (record.status !== "Menunggu") throw apiError("Pengajuan koreksi sudah diproses.");
    if (!["Disetujui", "Ditolak"].includes(data.decision)) throw apiError("Keputusan tidak valid.");
    Object.assign(record, {
      status: data.decision, reviewNote: String(data.reviewNote || "").slice(0, 500),
      reviewedBy: actor.id, reviewedAt: new Date().toISOString()
    });
    await upsertRecord("corrections", record);
    if (record.status === "Disetujui") {
      const attendance = await getRecord("attendance", record.attendanceId);
      if (attendance) {
        attendance.status = record.requestedStatus;
        if (record.requestedCheckIn) {
          attendance.checkIn = `${attendance.date}T${record.requestedCheckIn}:00+07:00`;
        }
        await upsertRecord("attendance", attendance);
      }
    }
    await audit(actor, "attendance.correction_review", "attendance_correction", record.id, `Pengajuan koreksi diputuskan ${record.status}.`);
    return { ok: true, record };
  }
  if (action === "getProfilePhoto") {
    if (actor.role !== "STAF") throw apiError("Fitur foto profil ini khusus akun STAF.", 403);
    const [photos] = await pool.execute(
      `SELECT m.media_id, f.mime_type, f.content FROM profile_photos m
       JOIN media f ON f.id = m.media_id WHERE m.user_id = ?`,
      [actor.id]
    );
    if (!photos[0]) return { ok: true, photo: null };
    return {
      ok: true,
      photo: `data:${photos[0].mime_type};base64,${Buffer.from(photos[0].content).toString("base64")}`
    };
  }
  if (action === "saveProfilePhoto") {
    if (actor.role !== "STAF") throw apiError("Hanya akun STAF yang dapat mengubah foto profil.", 403);
    if (!/^data:image\/(?:jpeg|png);base64,/.test(String(data.photo || "")) ||
        String(data.photo).length > 1_400_000) throw apiError("Foto profil harus berupa JPEG/PNG dan berukuran sesuai batas.");
    const photo = await insertMedia(data.photo, actor.id, `${actor.username}-profile`);
    const mediaId = mediaIdFromUrl(photo);
    const [previous] = await pool.execute("SELECT media_id FROM profile_photos WHERE user_id = ?", [actor.id]);
    try {
      await pool.execute(
        `INSERT INTO profile_photos (user_id, media_id) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE media_id = VALUES(media_id)`,
        [actor.id, mediaId]
      );
    } catch (error) {
      await pool.execute("DELETE FROM media WHERE id = ?", [mediaId]);
      throw error;
    }
    if (previous[0]?.media_id) await pool.execute("DELETE FROM media WHERE id = ?", [previous[0].media_id]);
    await audit(actor, "profile.photo.update", "profile", actor.id, "Foto profil diperbarui.");
    return { ok: true, photo };
  }
  if (action === "deleteProfilePhoto") {
    if (actor.role !== "STAF") throw apiError("Hanya akun STAF yang dapat mengubah foto profil.", 403);
    const [previous] = await pool.execute("SELECT media_id FROM profile_photos WHERE user_id = ?", [actor.id]);
    await pool.execute("DELETE FROM profile_photos WHERE user_id = ?", [actor.id]);
    if (previous[0]) await pool.execute("DELETE FROM media WHERE id = ?", [previous[0].media_id]);
    await audit(actor, "profile.photo.delete", "profile", actor.id, "Foto profil dihapus.");
    return { ok: true };
  }
  if (action === "changeOwnPassword") {
    if (!verifyPassword(data.currentPassword, actor.passwordHash)) throw apiError("Password saat ini tidak sesuai.");
    validatePassword(data.newPassword);
    if (verifyPassword(data.newPassword, actor.passwordHash)) {
      throw apiError("Password baru harus berbeda dari password saat ini.");
    }
    const nextHash = hashPassword(data.newPassword);
    await pool.execute("UPDATE users SET password_hash = ? WHERE id = ?", [nextHash, actor.id]);
    await pool.execute("DELETE FROM auth_sessions WHERE user_id = ?", [actor.id]);
    const [users] = await pool.execute(
      "SELECT id, name, username, username_key, password_hash, role, division FROM users WHERE id = ?",
      [actor.id]
    );
    const authToken = await createAuthSession(users[0]);
    await audit(actor, "auth.password_change", "user", actor.id, "Password akun diperbarui.");
    return { ok: true, authToken, user: safeUser(users[0]) };
  }
  if (action === "getPhoto") {
    const id = String(data.fileId || "");
    if (!/^[a-f0-9]{48}$/i.test(id)) throw apiError("Foto tidak valid.");
    const [rows] = await pool.execute("SELECT owner_id, mime_type, content FROM media WHERE id = ?", [id]);
    const media = rows[0];
    if (!media) throw apiError("Foto tidak ditemukan.", 404);
    if (!String(media.mime_type || "").startsWith("image/")) throw apiError("File bukan foto.", 400);
    const hasPrivatePhoto = item => Array.isArray(item.photos) && item.photos.some(photo => mediaIdFromUrl(photo) === id);
    if (actor.role === "KOOR KP") {
      const blockedPrivate =
        (await getRows("achievements")).some(hasPrivatePhoto) ||
        (await getRows("complaints")).some(hasPrivatePhoto) ||
        (await getRows("aspirations")).some(hasPrivatePhoto);
      if (blockedPrivate) throw apiError("Akses foto ditolak.", 403);
    }
    if (actor.role !== "HRD" && media.owner_id !== actor.id) {
      const attendance = (await getRows("attendance")).some(item =>
        mediaIdFromUrl(item.photo) === id && (item.userId === actor.id || actor.role === "KOOR KP" && item.division === actor.division));
      const permit = (await getRows("permits")).some(item =>
        mediaIdFromUrl(item.photo) === id && (item.userId === actor.id || actor.role === "KOOR KP" && item.sessionCreatorId === actor.id));
      const staffOwned = actor.role === "STAF" && (
        (await getRows("achievements")).some(item => item.staffId === actor.id && hasPrivatePhoto(item)) ||
        (await getRows("complaints")).some(item => item.staffId === actor.id && hasPrivatePhoto(item)) ||
        (await getRows("aspirations")).some(item => item.staffId === actor.id && hasPrivatePhoto(item))
      );
      if (!attendance && !permit && !staffOwned) throw apiError("Akses foto ditolak.", 403);
    }
    return { ok: true, dataUrl: `data:${media.mime_type};base64,${Buffer.from(media.content).toString("base64")}` };
  }
  if (action === "getDocuments") {
    if (actor.role === "KOOR KP") throw apiError("Pusat Dokumen tidak tersedia untuk KOOR KP.", 403);
    const status = String(data.status || "active");
    if (!["active", "archived"].includes(status)) throw apiError("Filter status dokumen tidak valid.");
    if (actor.role !== "HRD" && status !== "active") throw apiError("Arsip dokumen hanya dapat diakses HRD.", 403);
    const docs = await getRows("documents");
    return {
      ok: true,
      documents: docs.filter(doc => actor.role === "HRD" ? doc.status === status : doc.status === "active")
        .sort((left, right) => String(right.updatedAt || right.uploadedAt).localeCompare(String(left.updatedAt || left.uploadedAt)))
        .map(({ mediaId, versions = [], ...doc }) => ({
          ...doc, versions: versions.map(({ mediaId: _mediaId, ...version }) => version)
        }))
    };
  }
  if (action === "uploadDocument" || action === "replaceDocument") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengelola dokumen.", 403);
    let existingDoc = null;
    if (action === "replaceDocument") {
      existingDoc = await getRecord("documents", String(data.documentId || ""));
      if (!existingDoc) throw apiError("Dokumen tidak ditemukan.", 404);
      if (existingDoc.status !== "active") throw apiError("Pulihkan dokumen sebelum mengganti file.");
    }
    const base64 = String(data.base64 || "");
    const bytes = Buffer.from(base64, "base64");
    if (!bytes.length || bytes.length > 3 * 1024 * 1024) throw apiError("Ukuran dokumen maksimal 3 MiB.");
    const mimeType = String(data.mimeType || "");
    const allowed = new Set([
      "application/pdf", "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    ]);
    if (!allowed.has(mimeType)) throw apiError("Tipe dokumen tidak didukung.");
    const extension = String(data.fileName || "").split(".").pop().toLowerCase();
    const extensionMime = {
      pdf: "application/pdf", doc: "application/msword",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xls: "application/vnd.ms-excel",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ppt: "application/vnd.ms-powerpoint",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    };
    if (extensionMime[extension] !== mimeType) throw apiError("Ekstensi dan tipe dokumen tidak sesuai.");
    if (!String(data.title || "").trim() || !String(data.category || "").trim()) {
      throw apiError("Judul dan kategori dokumen wajib diisi.");
    }
    if (!DOCUMENT_CATEGORIES.includes(String(data.category)) || String(data.title).length > 180) {
      throw apiError("Judul atau kategori dokumen tidak valid.");
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
      throw apiError("Data file dokumen tidak valid.");
    }
    const mediaId = crypto.randomBytes(24).toString("hex");
    await pool.execute(
      "INSERT INTO media (id, owner_id, mime_type, file_name, content) VALUES (?, ?, ?, ?, ?)",
      [mediaId, actor.id, mimeType, String(data.fileName || "document").slice(0, 255), bytes]
    );
    let doc = existingDoc;
    const now = new Date().toISOString();
    const previousVersions = doc?.mediaId
      ? [...(doc.versions || []), {
        version: doc.version, fileName: doc.fileName, mimeType: doc.mimeType,
        fileSize: doc.fileSize, mediaId: doc.mediaId
      }]
      : (doc?.versions || []);
    doc = {
      ...doc, documentId: doc?.documentId || String(data.documentId || makeId("DOC")),
      title: String(data.title || "").slice(0, 160), description: String(data.description || "").slice(0, 1000),
      category: String(data.category || "").slice(0, 80), fileName: String(data.fileName || "document").slice(0, 255),
      mimeType, fileSize: bytes.length, mediaId, status: "active",
      uploadedBy: doc?.uploadedBy || actor.id, uploadedAt: doc?.uploadedAt || now,
      updatedAt: now, version: Number(doc?.version || 0) + 1, versions: previousVersions
    };
    try {
      await upsertRecord("documents", { ...doc, id: doc.documentId });
    } catch (error) {
      await pool.execute("DELETE FROM media WHERE id = ?", [mediaId]);
      throw error;
    }
    await audit(
      actor, action === "replaceDocument" ? "DOCUMENT_REPLACE" : "DOCUMENT_UPLOAD",
      "document", doc.documentId, action === "replaceDocument"
        ? `File dokumen diganti; versi ${doc.version}.`
        : `Unggah dokumen: ${doc.title}.`
    );
    return { ok: true, document: doc };
  }
  if (action === "updateDocument") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengelola dokumen.", 403);
    const doc = await getRecord("documents", String(data.documentId || ""));
    if (!doc) throw apiError("Dokumen tidak ditemukan.", 404);
    if (!String(data.title || "").trim() || !String(data.category || "").trim()) {
      throw apiError("Judul dan kategori dokumen wajib diisi.");
    }
    if (doc.status !== "active") throw apiError("Pulihkan dokumen sebelum mengedit.");
    if (!DOCUMENT_CATEGORIES.includes(String(data.category)) || String(data.title).length > 180) {
      throw apiError("Judul atau kategori dokumen tidak valid.");
    }
    Object.assign(doc, {
      title: String(data.title || "").slice(0, 160),
      description: String(data.description || "").slice(0, 1000),
      category: String(data.category || "").slice(0, 80), updatedAt: new Date().toISOString()
    });
    await upsertRecord("documents", doc);
    await audit(actor, "DOCUMENT_UPDATE", "document", doc.documentId, `Informasi dokumen diperbarui: ${doc.title}.`);
    return { ok: true, document: doc };
  }
  if (action === "archiveDocument" || action === "restoreDocument") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat mengelola dokumen.", 403);
    const doc = await getRecord("documents", String(data.documentId || ""));
    if (!doc) throw apiError("Dokumen tidak ditemukan.", 404);
    if (action === "archiveDocument" && doc.status !== "active") throw apiError("Dokumen sudah diarsipkan.");
    if (action === "restoreDocument" && doc.status !== "archived") throw apiError("Dokumen bukan arsip.");
    doc.status = action === "archiveDocument" ? "archived" : "active";
    doc.updatedAt = new Date().toISOString();
    await upsertRecord("documents", doc);
    await audit(actor, action === "archiveDocument" ? "DOCUMENT_ARCHIVE" : "DOCUMENT_RESTORE",
      "document", doc.documentId, `${action === "archiveDocument" ? "Dokumen diarsipkan" : "Dokumen dipulihkan"}: ${doc.title}.`);
    return { ok: true, document: doc };
  }
  if (action === "downloadDocument" || action === "getDocument") {
    if (actor.role === "KOOR KP") throw apiError("Pusat Dokumen tidak tersedia untuk KOOR KP.", 403);
    const doc = await getRecord("documents", String(data.documentId || ""));
    if (!doc || (actor.role !== "HRD" && doc.status !== "active")) throw apiError("Dokumen tidak ditemukan.", 404);
    const [files] = await pool.execute("SELECT mime_type, content FROM media WHERE id = ?", [doc.mediaId]);
    if (!files[0]) throw apiError("File dokumen tidak ditemukan.", 404);
    await audit(actor, "DOCUMENT_DOWNLOAD", "document", doc.documentId, `Unduh dokumen: ${doc.title}.`);
    return {
      ok: true, document: (({ mediaId, ...safeDoc }) => safeDoc)(doc),
      fileName: doc.fileName, mimeType: files[0].mime_type,
      base64: Buffer.from(files[0].content).toString("base64")
    };
  }
  if (action === "getAuditLog") {
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat melihat audit log.", 403);
    const limit = Math.max(1, Math.min(500, Number(data.limit) || 100));
    const [rows] = await pool.query(
      `SELECT timestamp, actor_id AS actorId, actor_name AS actorName, actor_role AS actorRole,
        actor_division AS actorDivision, action, entity_type AS entityType,
        entity_id AS entityId, summary FROM audit_logs ORDER BY id DESC LIMIT ${limit}`
    );
    return { ok: true, records: rows };
  }
  throw apiError(`Action tidak dikenali: ${action}`);
}

app.get("/api", (request, response) => {
  if ((request.query.action || "bootstrap") !== "bootstrap") {
    response.status(400).json({ ok: false, error: "Action GET tidak dikenal." });
    return;
  }
  response.json({ ok: true, version: CODE_VERSION });
});

app.post("/api/backup/sql", async (request, response) => {
  response.set("Cache-Control", "no-store");
  let credentialsFile = "";
  let archiveFile = "";
  let dumpProcess;
  let abortForDisconnect;
  try {
    if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
      throw apiError("Format permintaan tidak valid.");
    }
    const actor = await actorFor(request.body);
    if (actor.role !== "HRD") throw apiError("Hanya HRD yang dapat membuat backup database.", 403);
    await audit(actor, "database.backup.sql", "database", "", "Backup SQL penuh database diminta.");
    abortForDisconnect = () => {
      if (!response.writableEnded && dumpProcess && dumpProcess.exitCode === null) dumpProcess.kill("SIGTERM");
    };
    response.once("close", abortForDisconnect);

    const database = process.env.DB_NAME || "nev_absenku";
    const host = process.env.DB_HOST || "127.0.0.1";
    const port = Number(process.env.DB_PORT || 3306);
    const user = process.env.DB_USER || "nev_app";
    const password = process.env.DB_PASSWORD || "";
    if (!password) throw apiError("Konfigurasi password MariaDB belum tersedia untuk backup.", 503);
    const optionValue = value => {
      const text = String(value);
      if (/[\r\n]/.test(text)) throw apiError("Konfigurasi MariaDB tidak valid untuk backup.", 503);
      return `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
    };

    const id = crypto.randomUUID();
    credentialsFile = path.join(os.tmpdir(), `nev-backup-${id}.cnf`);
    archiveFile = path.join(os.tmpdir(), `nev-backup-${id}.sql.gz`);
    const credentials = [
      "[client]",
      `host=${optionValue(host)}`,
      `port=${port}`,
      `user=${optionValue(user)}`,
      `password=${optionValue(password)}`,
      "protocol=tcp",
      ""
    ].join("\n");
    await fs.promises.writeFile(credentialsFile, credentials, { encoding: "utf8", mode: 0o600, flag: "wx" });

    const args = [
      `--defaults-extra-file=${credentialsFile}`,
      "--single-transaction", "--quick", "--hex-blob",
      "--routines", "--events", "--triggers", "--no-tablespaces",
      "--default-character-set=utf8mb4", "--databases", database
    ];
    dumpProcess = spawn("mariadb-dump", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    dumpProcess.stderr.on("data", chunk => {
      if (stderr.length < 4000) stderr += chunk.toString().slice(0, 4000 - stderr.length);
    });
    const dumpFinished = new Promise((resolve, reject) => {
      dumpProcess.once("error", reject);
      dumpProcess.once("close", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`mariadb-dump gagal (${code ?? signal}): ${stderr.trim()}`));
      });
    });
    await pipeline(
      dumpProcess.stdout,
      createGzip(),
      fs.createWriteStream(archiveFile, { flags: "wx", mode: 0o600 })
    );
    await dumpFinished;

    const fileInfo = await fs.promises.stat(archiveFile);
    const fileName = `nev-absenku-backup-${new Date().toISOString().replaceAll(":", "-")}.sql.gz`;
    response.status(200).set({
      "Cache-Control": "no-store",
      "Content-Type": "application/gzip",
      "X-Content-Type-Options": "nosniff",
      "Content-Length": String(fileInfo.size),
      "Content-Disposition": `attachment; filename="${fileName}"`
    });
    await pipeline(fs.createReadStream(archiveFile), response);
  } catch (error) {
    if (dumpProcess && dumpProcess.exitCode === null) dumpProcess.kill("SIGTERM");
    console.error("Backup database gagal:", error);
    if (response.headersSent) response.destroy();
    else response.status(error.status || 500).json({
      ok: false,
      error: error.status ? String(error.message || "Backup database gagal.") : "Backup database gagal. Periksa log server."
    });
  } finally {
    if (abortForDisconnect) response.off("close", abortForDisconnect);
    for (const temporaryFile of [credentialsFile, archiveFile]) {
      if (!temporaryFile) continue;
      try {
        await fs.promises.unlink(temporaryFile);
      } catch (error) {
        if (error.code !== "ENOENT") console.error("Gagal menghapus file sementara backup:", error);
      }
    }
  }
});

app.post("/api", async (request, response) => {
  response.set("Cache-Control", "no-store");
  try {
    if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
      throw apiError("Format permintaan tidak valid.");
    }
    response.json(await handleAction(request.body));
  } catch (error) {
    const status = error.authExpired ? (error.status || 401) : (error.status || 500);
    if (status >= 500) console.error("API request gagal:", error);
    response.status(status);
    response.json({
      ok: false,
      error: error.status ? String(error.message || "Permintaan gagal.") : "Permintaan tidak dapat diproses.",
      authExpired: Boolean(error.authExpired),
      ...(error.mandatoryEvaluationRequired ? {
        mandatoryEvaluationRequired: true,
        pendingEvaluations: error.pendingEvaluations || []
      } : {})
    });
  }
});

const publicFiles = new Set(fs.readdirSync(ROOT, { withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(?:html|css|js|svg|png|webp|mp4)$/i.test(entry.name))
  .map(entry => entry.name));

const indexHtmlTemplate = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml"
};
const staticGzipCache = new Map();

function acceptsGzip(request) {
  return /\bgzip\b/i.test(String(request.headers["accept-encoding"] || ""));
}

function serveIndexHtml(request, response) {
  const nonce = crypto.randomBytes(16).toString("base64");
  const html = indexHtmlTemplate.replace(
    /<script\b(?![^>]*\bnonce=)([^>]*)>/gi,
    `<script nonce="${nonce}"$1>`
  );
  response.set({
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": buildHtmlCsp(nonce),
    "Vary": "Accept-Encoding"
  });
  if (acceptsGzip(request)) {
    response.set("Content-Encoding", "gzip");
    response.send(gzipSync(Buffer.from(html, "utf8")));
    return;
  }
  response.send(html);
}

app.get("/", serveIndexHtml);
app.get("/index.html", serveIndexHtml);
app.get("/favicon.ico", (_request, response) => {
  response.set("Cache-Control", "public, max-age=86400");
  response.type("image/png").sendFile(path.join(ROOT, "nev-logo-transparent-v2.png"));
});
app.get("/:file", (request, response, next) => {
  const name = request.params.file;
  if (!publicFiles.has(name)) return next();
  const ext = path.extname(name).toLowerCase();
  const filePath = path.join(ROOT, name);
  if (MIME_TYPES[ext] && acceptsGzip(request)) {
    let gz = staticGzipCache.get(name);
    if (!gz) {
      gz = gzipSync(fs.readFileSync(filePath));
      staticGzipCache.set(name, gz);
    }
    response.set({
      "Cache-Control": "public, max-age=14400",
      "Content-Type": MIME_TYPES[ext],
      "Content-Encoding": "gzip",
      "Vary": "Accept-Encoding"
    });
    response.send(gz);
    return;
  }
  if (/\.(?:png|webp|svg|css|js)$/i.test(name)) {
    response.set("Cache-Control", "public, max-age=14400");
  }
  response.sendFile(filePath);
});
app.get("/api/*path", (_request, response) => response.status(404).json({ ok: false, error: "Endpoint tidak ditemukan." }));
app.use((_request, response) => response.status(404).type("text/plain").send("Not found"));
app.use((error, _request, response, _next) => {
  const status = error.status || 400;
  response.status(status).json({
    ok: false,
    error: status >= 500 ? "Permintaan tidak dapat diproses." : error.message || "Permintaan tidak valid."
  });
});

async function ensureInitialAdmin() {
  const [rows] = await pool.query("SELECT COUNT(*) AS count FROM users");
  if (Number(rows[0].count) > 0) return;
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  if (!password) {
    console.warn("Belum ada akun. Isi INITIAL_ADMIN_PASSWORD lalu restart aplikasi untuk membuat HRD001.");
    return;
  }
  validatePassword(password);
  const name = String(process.env.INITIAL_ADMIN_NAME || "Admin HRD").slice(0, 100);
  const id = makeId("U");
  await pool.execute(
    "INSERT INTO users (id, name, username, username_key, password_hash, role, division) VALUES (?, ?, 'HRD001', 'hrd001', ?, 'HRD', NULL)",
    [id, name, hashPassword(password)]
  );
  console.info("Akun awal HRD001 dibuat. Ganti password setelah login pertama.");
}

async function ensureComplaintsAndAspirationsTables() {
  for (const table of ["complaints", "aspirations"]) {
    const indexPrefix = table;
    await pool.query(`CREATE TABLE IF NOT EXISTS ${table} (
      id VARCHAR(64) PRIMARY KEY,
      request_id VARCHAR(64) NULL UNIQUE,
      staff_id VARCHAR(64) NULL,
      status VARCHAR(20) NULL,
      payload JSON NOT NULL,
      updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3),
      INDEX idx_${indexPrefix}_owner (staff_id),
      INDEX idx_${indexPrefix}_status (status)
    ) ENGINE=InnoDB`);
  }
}

async function ensureAchievementsTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS achievements (
    id VARCHAR(64) PRIMARY KEY,
    request_id VARCHAR(64) NULL UNIQUE,
    staff_id VARCHAR(64) NULL,
    status VARCHAR(20) NULL,
    payload JSON NOT NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
      ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_achievements_owner (staff_id),
    INDEX idx_achievements_status (status)
  ) ENGINE=InnoDB`);
}

async function ensureEvaluationTables() {
  await pool.query(`CREATE TABLE IF NOT EXISTS evaluation_forms (
    id VARCHAR(64) PRIMARY KEY,
    creator_id VARCHAR(64) NULL,
    target_division VARCHAR(40) NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    payload JSON NOT NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
      ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_eval_forms_status (status),
    INDEX idx_eval_forms_division (target_division)
  ) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS evaluation_responses (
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
  ) ENGINE=InnoDB`);
}

async function start() {
  await pool.query("SELECT 1");
  await ensureComplaintsAndAspirationsTables();
  await ensureAchievementsTable();
  await ensureEvaluationTables();
  await ensureInitialAdmin();
  app.listen(PORT, "0.0.0.0", () => console.info(`NEV Absenku berjalan pada port ${PORT}`));
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun && process.env.NEV_NO_AUTO_START !== "1") {
  start().catch(error => {
    console.error("Backend gagal dijalankan:", error);
    process.exitCode = 1;
  });
}

export {
  app, pool, setPoolForTest, hashPassword, verifyPassword, safeUser, isDraftKoor, validateSession,
  validateAttendance, targetGeofence, addAttendance, saveSessionBatch, saveAttendanceBatch,
  insertMedia, deleteMediaIfUnreferenced, handleAction, entityColumns, currentWib
};
