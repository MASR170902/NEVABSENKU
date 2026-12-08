import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const geo=readFileSync(new URL("../geo-selfie.js",import.meta.url),"utf8");
const backend=readFileSync(new URL("../server/index.mjs",import.meta.url),"utf8");
const schema=readFileSync(new URL("../db/schema.sql",import.meta.url),"utf8");

// QR decoder is preloaded only when the authenticated STAF opens the scan page.
assert.match(html,/if\(page==="staf-scan" && currentUser\.role==="STAF"\)[\s\S]{0,450}ensureNevQrScanner/);
assert.match(html,/window\.ensureNevQrScanner\(\)\.catch/);
assert.doesNotMatch(html,/cloudPost\("checkSession"/,"Redundant client-side checkSession request should not run before addAttendance");

// A valid scan must stop the QR camera and open the capture flow without waiting
// for a duplicated checkSession request.
assert.match(html,/await stopScanner\(\);[\s\S]{0,250}beginAttendanceCapture\(session,token\)/);
assert.match(html,/fps:18, disableFlip:true/);
assert.match(html,/Math\.min\(w,h\)\*0\.80/);

// The scanner stop operation is awaitable to release the rear camera before selfie startup.
assert.match(html,/let scannerStopPromise=null;[\s\S]{0,650}return scannerStopPromise;/);

// GPS requests are coalesced, recent fixes are reused, and location is optional
// when no event/office geofence is configured.
assert.match(geo,/let attendanceLocationCache=null;[\s\S]*let attendanceLocationRequest=null/);
assert.match(geo,/if\(attendanceLocationRequest\) return attendanceLocationRequest/);
assert.match(geo,/Date\.now\(\)-cached\.timestamp<=config\.maximumAge/);
assert.match(geo,/function isAttendanceGeofenceRequired\(session\)/);
assert.match(geo,/maximumAge:target\?10000:30000/);
assert.match(geo,/creatorRole==="KOOR KP"/);

// Selfie camera and GPS start in the same capture flow; strict geofence waits only
// when it is configured. No location check is skipped for an enforced geofence.
assert.match(geo,/navigator\.mediaDevices\.getUserMedia[\s\S]{0,650}attempt\.geofencePromise=checkGeofence\(session\)/);
assert.match(geo,/if\(attempt\.locationOk===null && attempt\.geofencePromise\)[\s\S]{0,350}await attempt\.geofencePromise/);
assert.match(geo,/attempt\.locationOk===false/);

// Client sends one final write; server remains authoritative for every critical check.
assert.match(html,/cloudPost\("addAttendance"/);
assert.match(backend,/async function addAttendance\(actor, data\)/);
for(const required of [
 'session.active !== true || session.attendanceSubmitted === true',
 'String(data.token) !== String(session.token)',
 'session.division !== actor.division',
 'session_id = ? AND user_id = ?',
 'distanceMeters(lat, lng, target.lat, target.lng)'
]){
  assert.ok(backend.includes(required),"Server-side attendance validation missing: "+required);
}
assert.match(backend,/SELECT GET_LOCK\(\?, 5\)/);
assert.match(backend,/await insertRecord\("attendance", record, connection\)/);
assert.match(backend,/if \(session\.creatorRole === "KOOR KP"\) return null/);
assert.match(backend,/const \{ token, \.\.\.safeSession \} = session/);
assert.match(schema,/INDEX idx_attendance_session_user \(session_id, user_id\)/);
assert.doesNotMatch(schema,/UNIQUE KEY uq_attendance_session_user/);

console.log("QR attendance performance and safety checks passed.");
