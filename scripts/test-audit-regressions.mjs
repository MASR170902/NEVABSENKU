import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync("index.html", "utf8");
const backend = fs.readFileSync("server/index.mjs", "utf8");
const cloud = fs.readFileSync("cloud-sync.js", "utf8");

const alphaStart = html.indexOf("function isAlphaEligibleSession(s){");
const alphaEnd = html.indexOf("\n}", alphaStart);
assert.notEqual(alphaStart, -1, "Alpha helper exists");
assert.notEqual(alphaEnd, -1, "Alpha helper closes");
const alphaContext = {
  isDraftKoorSession: session => session.draft === true,
  isSessionEnded: session => session.ended === true,
  isDeactivatedSession: session => session.deactivated === true
};
vm.runInNewContext(html.slice(alphaStart, alphaEnd + 2), alphaContext);
assert.equal(alphaContext.isAlphaEligibleSession({ draft: true, ended: true }), false);
assert.equal(alphaContext.isAlphaEligibleSession({ ended: false, deactivated: false }), false);
assert.equal(alphaContext.isAlphaEligibleSession({ ended: true }), true);
assert.equal(alphaContext.isAlphaEligibleSession({ deactivated: true }), true);

assert.doesNotMatch(backend, /script\.google\.com/);
assert.match(backend, /async function actorFor\(body\)/);
assert.match(backend, /password_fingerprint/);
assert.match(backend, /async function visibleAll\(actor\)/);
assert.match(backend, /token: null, geoLat: null, geoLng: null, geoRadius: null/);
assert.match(backend, /async function addAttendance\(actor, data\)/);
assert.match(backend, /if \(session\.active !== true \|\| session\.attendanceSubmitted === true\)/);
assert.match(backend, /String\(data\.token\) !== String\(session\.token\)/);
assert.match(backend, /distanceMeters\(lat, lng, target\.lat, target\.lng\)/);
assert.match(backend, /if \(action === "getDocuments"\)/);
assert.match(backend, /if \(actor\.role !== "HRD"\) throw apiError\("Hanya HRD yang dapat mengelola dokumen\."/);
assert.match(backend, /if \(!old \|\| old\.status !== "Menunggu"\) \{ skipped\+\+; continue; \}/);
assert.match(backend, /function verifyPassword/);
assert.match(backend, /crypto\.timingSafeEqual/);
assert.match(backend, /const requestedRole = String\(body\.data\?\.role \|\| ""\)\.trim\(\)/);
assert.match(backend, /requestedRole && requestedRole !== user\.role/);
assert.match(backend, /if \(actor\.role !== "STAF"\) throw apiError\("Fitur foto profil ini khusus akun STAF\."/);
assert.match(backend, /verifyPassword\(data\.newPassword, actor\.passwordHash\)/);
assert.match(backend, /DOCUMENT_CATEGORIES\.includes\(String\(data\.category\)\)/);
assert.match(backend, /if \(existingDoc\.status !== "active"\) throw apiError\("Pulihkan dokumen sebelum mengganti file\."\)/);
assert.match(backend, /if \(doc\.status !== "active"\) throw apiError\("Pulihkan dokumen sebelum mengedit\."\)/);
assert.match(backend, /\.sort\(\(left, right\) => String\(right\.updatedAt/);
assert.match(backend, /await audit\(actor, "DOCUMENT_DOWNLOAD"/);
assert.match(backend, /await audit\(actor, "profile\.photo\.update"/);
assert.match(backend, /if \(action === "getDatabaseBackupSnapshot"\) return createBackupSnapshot\(actor\)/);
assert.match(backend, /if \(actor\.role !== "HRD"\) throw apiError\("Hanya HRD yang dapat membuat backup database\."/);
assert.match(backend, /"database\.backup\.sql"/);
assert.match(backend, /"--single-transaction", "--quick", "--hex-blob"/);
assert.match(backend, /"Cache-Control": "no-store"/);
assert.match(backend, /mode: 0o600/);
assert.match(backend, /created_at < DATE_SUB\(CURRENT_TIMESTAMP\(3\), INTERVAL 1 MONTH\)/);
assert.match(backend, /if \(action === "previewOldAttendancePhotos"\) return previewOldAttendancePhotos\(actor\)/);
assert.match(backend, /if \(action === "deleteOldAttendancePhotos"\) return deleteOldAttendancePhotos\(actor, data\)/);
assert.match(backend, /if \(actor\.role !== "HRD"\) throw apiError\("Hanya HRD yang dapat mengelola foto lama\.", 403\)/);
assert.match(backend, /data\.confirm !== true/);
assert.match(backend, /summary\.previewToken !== String\(data\.previewToken\)\.toLowerCase\(\)/);
assert.match(backend, /record\.photo = null/);
assert.match(backend, /"media\.old_attendance_photos\.delete"/);
assert.match(html, /id="hrdDatabaseBackupCard" class="section-card hidden"/);
assert.match(html, /backup\.classList\.toggle\("hidden", currentUser\.role!=="HRD"\)/);
assert.match(html, /async function downloadSqlDatabaseBackup\(button\)/);
assert.match(html, /async function downloadExcelDatabaseSnapshot\(button\)/);
assert.match(html, /id="hrdPhotoCleanupCard" class="section-card hidden"/);
assert.match(html, /id="deleteOldPhotosBtn" class="btn btn-danger" onclick="deleteOldAttendancePhotos\(this\)" disabled/);
assert.match(html, /async function previewOldAttendancePhotos\(button\)/);
assert.match(html, /async function deleteOldAttendancePhotos\(button\)/);

const fetchStart = cloud.indexOf("async function fetchCloudText(url,options,timeoutMs){");
const fetchEnd = cloud.indexOf("\nfunction cloudPayload", fetchStart);
assert.ok(fetchStart >= 0 && fetchEnd > fetchStart, "timeout-protected fetch helper exists");
const fetchHelper = cloud.slice(fetchStart, fetchEnd);
const timeoutContext = {
  AbortController,
  setTimeout,
  clearTimeout,
  fetch: (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("aborted")));
  })
};
vm.runInNewContext(fetchHelper, timeoutContext);
await assert.rejects(
  timeoutContext.fetchCloudText("/api", { method: "POST" }, 5),
  error => /melewati batas 1 detik/.test(error.message) && error.retryable === true
);

const json401Context = {
  AbortController,
  setTimeout,
  clearTimeout,
  isTransientCloudError: () => false,
  fetch: async () => ({
    ok: false,
    status: 401,
    statusText: "Unauthorized",
    text: async () => JSON.stringify({ ok: false, error: "Sesi login telah berakhir.", authExpired: true })
  })
};
vm.runInNewContext(fetchHelper, json401Context);
const auth401Result = await json401Context.fetchCloudText("/api", { method: "POST" }, 5000);
assert.equal(auth401Result.response.status, 401);
assert.match(auth401Result.text, /"authExpired":true/);

const html502Context = {
  AbortController,
  setTimeout,
  clearTimeout,
  isTransientCloudError: err => /http 5\d\d/i.test(err.message),
  fetch: async () => ({
    ok: false,
    status: 502,
    statusText: "Bad Gateway",
    text: async () => "<html><body>Bad Gateway</body></html>"
  })
};
vm.runInNewContext(fetchHelper, html502Context);
await assert.rejects(
  html502Context.fetchCloudText("/api", { method: "POST" }, 5000),
  error => /HTTP 502/.test(error.message) && error.retryable === true
);

assert.match(html, /const flushed = await flushCloudQueue\(\);/);
assert.doesNotMatch(html, /submitKoorSessionAttendance[\s\S]{0,1400}cloudPost\("saveAttendance"/);
assert.match(html, /pushToCloud\(DB\.attendance,\[record\]\)/);
assert.match(cloud, /function filterPushPayload\(key,data\)/);
assert.match(cloud, /isNevServerMediaRef/);
assert.match(html, /\^nev-media:\\\/\\\/\[a-f0-9\]\{48\}/);
assert.match(backend, /downloadAchievementDocument/);
assert.match(cloud, /const CLOUD_API_URL = "\/api"/);
assert.doesNotMatch(cloud, /CLOUD_SCRIPT_URL|script\.google\.com/);
assert.match(backend, /"Strict-Transport-Security": "max-age=31536000; includeSubDomains"/);
assert.match(backend, /"X-Content-Type-Options": "nosniff"/);
assert.match(backend, /"X-Frame-Options": "DENY"/);
assert.match(backend, /"Referrer-Policy": "strict-origin-when-cross-origin"/);
assert.match(backend, /"Cross-Origin-Opener-Policy": "same-origin"/);
assert.match(backend, /"Cross-Origin-Resource-Policy": "same-origin"/);
assert.match(backend, /function buildHtmlCsp\(nonce\)/);
assert.match(backend, /script-src 'self' 'nonce-\$\{nonce\}'/);
assert.match(html, /all\.min\.css"[\s\S]*integrity="sha384-/);
assert.match(html, /qrcode\.min\.js"[\s\S]*integrity="sha384-/);
assert.match(backend, /const geofenceRequired = !isOnlineSession && \(session\.creatorRole !== "KOOR KP" \|\| Boolean\(target\)\)/);
assert.match(backend, /if \(old && old\.attendanceSubmitted === true\)/);
assert.match(backend, /if \(session\.attendanceSubmitted === true\) \{\s*throw apiError\("Sesi Ngoprek yang sudah disubmit ke HRD tidak dapat dihapus oleh Koor KP\.", 403\)/);
assert.match(backend, /if \(session\.attendanceSubmitted === true\) \{\s*throw apiError\("Absensi pada sesi yang sudah disubmit ke HRD tidak dapat dihapus oleh Koor KP\.", 403\)/);
assert.match(backend, /async function deleteMediaIfUnreferenced/);
assert.doesNotMatch(backend, /function validateAttendance[\s\S]{0,1200}return \{ \.\.\.raw/);

console.log("PASS: role privacy, API authentication, attendance checks, MariaDB media access, HRD-only backups/photo cleanup, and request timeouts.");
