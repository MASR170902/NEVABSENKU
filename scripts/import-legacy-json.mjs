import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";
import mysql from "mysql2/promise";

const filename = process.argv[2];
if (!filename) {
  console.error("Pemakaian: npm run db:import -- ./legacy-export.json");
  process.exit(2);
}

const exportPath = path.resolve(process.cwd(), filename);
const source = JSON.parse(await fs.readFile(exportPath, "utf8"));
const pool = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || "nev_absenku",
  user: process.env.DB_USER || "nev_app",
  password: process.env.DB_PASSWORD || "",
  charset: "utf8mb4",
  timezone: "Z"
});

const entities = {
  Sessions: "sessions",
  Attendance: "attendance",
  Permits: "permits",
  Warnings: "warnings",
  Complaints: "complaints",
  Aspirations: "aspirations",
  Achievements: "achievements",
  StaffEvaluations: "staff_evaluations",
  EvaluationForms: "evaluation_forms",
  EvaluationResponses: "evaluation_responses",
  AttendanceCorrections: "attendance_corrections",
  Documents: "documents"
};
const mediaIdMap = new Map();
const now = new Date();

function sourceRows(name) {
  const value = source[name] ?? source[name[0].toLowerCase() + name.slice(1)];
  if (Array.isArray(value)) return value;
  if (name === "Settings" && value && typeof value === "object") return [value];
  return [];
}

function dateValue(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? value : null;
}

function oldMediaId(value) {
  const input = String(value || "");
  return input.match(/\/file\/d\/([A-Za-z0-9_-]{10,100})/)?.[1] ||
    input.match(/[?&]id=([A-Za-z0-9_-]{10,100})/)?.[1] || null;
}

function rewriteMediaReferences(value) {
  if (typeof value === "string") {
    const oldId = oldMediaId(value);
    return oldId && mediaIdMap.has(oldId)
      ? `nev-media://${mediaIdMap.get(oldId)}`
      : value;
  }
  if (Array.isArray(value)) return value.map(rewriteMediaReferences);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteMediaReferences(item)]));
}

function extractedMediaIds(value, found = new Set()) {
  if (typeof value === "string") {
    const id = oldMediaId(value);
    if (id) found.add(id);
  } else if (Array.isArray(value)) {
    value.forEach(item => extractedMediaIds(item, found));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach(item => extractedMediaIds(item, found));
  }
  return found;
}

function tableColumns(table, record) {
  const result = { id: String(record.id), payload: JSON.stringify(record) };
  if (table === "sessions") Object.assign(result, {
    creator_id: record.creatorId || null, division: record.division || null,
    event_date: dateValue(record.date), active: record.active === true ? 1 : 0,
    attendance_submitted: record.attendanceSubmitted === true ? 1 : 0
  });
  if (table === "attendance") Object.assign(result, {
    session_id: record.sessionId || null, user_id: record.userId || null, event_date: dateValue(record.date)
  });
  if (table === "permits") Object.assign(result, {
    session_id: record.sessionId || null, user_id: record.userId || null, status: record.status || null
  });
  if (table === "warnings") result.target_id = record.targetId || null;
  if (table === "complaints") Object.assign(result, {
    request_id: String(record.requestId || "").slice(0, 64) || null,
    staff_id: record.staffId || null, status: record.status || null
  });
  if (table === "aspirations") Object.assign(result, {
    request_id: String(record.requestId || "").slice(0, 64) || null,
    staff_id: record.staffId || null, status: record.status || null
  });
  if (table === "achievements") Object.assign(result, {
    request_id: String(record.requestId || "").slice(0, 64) || null,
    staff_id: record.staffId || null, status: record.status || null
  });
  if (table === "staff_evaluations") Object.assign(result, {
    staff_id: record.staffId || null, evaluator_id: record.evaluatorId || null,
    period: String(record.period || "").slice(0, 32) || null
  });
  if (table === "evaluation_forms") Object.assign(result, {
    creator_id: record.creatorId || null,
    target_division: String(record.targetDivision || "ALL").slice(0, 40) || null,
    status: record.status === "closed" ? "closed" : "active"
  });
  if (table === "evaluation_responses") Object.assign(result, {
    request_id: String(record.requestId || "").slice(0, 64) || null,
    form_id: record.formId || null,
    staff_id: record.staffId || null
  });
  if (table === "attendance_corrections") Object.assign(result, {
    staff_id: record.staffId || record.userId || null, status: record.status || null
  });
  if (table === "documents") result.status = record.status || null;
  return result;
}

async function insertPayload(table, record, connection) {
  const columns = tableColumns(table, record);
  const names = Object.keys(columns);
  await connection.execute(
    `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
    names.map(name => columns[name])
  );
}

try {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [existing] = await connection.query("SELECT COUNT(*) AS count FROM users");
    if (Number(existing[0].count) > 0) {
      throw new Error("Database tidak kosong. Impor dihentikan agar tidak menimpa data.");
    }

    const mediaFiles = Array.isArray(source.mediaFiles) ? source.mediaFiles : [];
    for (const file of mediaFiles) {
      if (!file?.id || !file.base64 || !file.mimeType) throw new Error("Data mediaFiles tidak lengkap.");
      const content = Buffer.from(String(file.base64), "base64");
      if (!content.length || content.length > 10 * 1024 * 1024) throw new Error(`File media ${file.id} kosong atau melebihi 10 MiB.`);
      const id = crypto.randomBytes(24).toString("hex");
      mediaIdMap.set(String(file.id), id);
      await connection.execute(
        "INSERT INTO media (id, owner_id, mime_type, file_name, content) VALUES (?, ?, ?, ?, ?)",
        [id, file.ownerId || null, String(file.mimeType).slice(0, 80), String(file.fileName || "legacy-file").slice(0, 255), content]
      );
    }

    const requiredMedia = extractedMediaIds([
      ...Object.keys(entities).flatMap(sourceRows),
      ...sourceRows("ProfilePhotos")
    ]);
    const missingMedia = [...requiredMedia].filter(id => !mediaIdMap.has(id));
    if (missingMedia.length) {
      throw new Error(`Ekspor media belum lengkap (${missingMedia.length} file belum ada di mediaFiles). Impor dibatalkan.`);
    }

    for (const user of sourceRows("Users")) {
      if (!user?.id || !user.username || !user.password) throw new Error("Setiap akun harus memiliki id, username, dan password yang sudah di-hash.");
      const passwordHash = String(user.password);
      const normalizedHash = /^sha256\$[a-f0-9]{64}$/i.test(passwordHash)
        ? passwordHash
        : /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/i.test(passwordHash)
          ? passwordHash
          : `sha256$${crypto.createHash("sha256").update(passwordHash).digest("hex")}`;
      const username = String(user.username).trim();
      await connection.execute(
        `INSERT INTO users (id, name, username, username_key, password_hash, role, division)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          String(user.id), String(user.name || "").slice(0, 100), username,
          username.toLowerCase(), normalizedHash, user.role, user.division || null
        ]
      );
    }

    for (const [sourceName, table] of Object.entries(entities)) {
      for (const original of sourceRows(sourceName)) {
        const record = rewriteMediaReferences({ ...original });
        if (table === "sessions") {
          record.active = record.active === true || record.active === "true";
          record.attendanceSubmitted = record.attendanceSubmitted === true || record.attendanceSubmitted === "true";
          record.geoEnabled = record.geoEnabled === true || record.geoEnabled === "true";
        }
        if (table === "documents") {
          record.id = String(record.documentId || record.id || "");
          record.mediaId = mediaIdMap.get(String(original.fileId || "")) || record.mediaId;
          if (!record.mediaId) throw new Error(`File dokumen ${record.id} tidak ditemukan pada mediaFiles.`);
          record.status = record.status === "archived" ? "archived" : "active";
        }
        if (!record.id) continue;
        await insertPayload(table, record, connection);
      }
    }

    const setting = sourceRows("Settings")[0];
    if (setting) {
      await connection.execute(
        "UPDATE app_settings SET payload = ? WHERE id = 1",
        [JSON.stringify(setting)]
      );
    }

    for (const profile of sourceRows("ProfilePhotos")) {
      const mediaId = mediaIdMap.get(oldMediaId(profile.photo) || "");
      if (profile.userId && mediaId) {
        await connection.execute(
          "INSERT INTO profile_photos (user_id, media_id) VALUES (?, ?)",
          [profile.userId, mediaId]
        );
      }
    }

    for (const row of sourceRows("AuditLog")) {
      await connection.execute(
        `INSERT INTO audit_logs
         (timestamp, actor_id, actor_name, actor_role, actor_division, action, entity_type, entity_id, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.timestamp ? new Date(row.timestamp) : now,
          row.actorId || null, row.actorName || null, row.actorRole || null, row.actorDivision || null,
          String(row.action || "legacy.import").slice(0, 64),
          String(row.entityType || "legacy").slice(0, 40), row.entityId || null,
          String(row.summary || "Log lama diimpor.").slice(0, 500)
        ]
      );
    }

    await connection.commit();
    console.info("Impor data lama selesai.");
    for (const [sourceName, table] of Object.entries(entities)) {
      console.info(`${sourceName}: ${sourceRows(sourceName).length} record -> ${table}`);
    }
    console.info(`Media: ${mediaFiles.length} file.`);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
} catch (error) {
  console.error(`Impor gagal: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
