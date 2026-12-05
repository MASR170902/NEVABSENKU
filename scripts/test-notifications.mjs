import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const notifications=readFileSync(new URL("../notifications.js",import.meta.url),"utf8");
const css=readFileSync(new URL("../notifications.css",import.meta.url),"utf8");

assert.match(html,/id="staffMobileNotify"/,"STAF mobile header must expose a dedicated notification button");
assert.doesNotMatch(html,/staff-mobile-notify"[^>]*onclick="showPage\('my-warning'\)"/,"Notification button must not navigate directly to warnings");
assert.match(html,/notifications\.css\?v=2/,"Notification styles must use the refreshed cache version");
assert.match(html,/notifications\.js\?v=3/,"Notification module must use the refreshed cache version");
assert.match(html,/window\.NEVNotifications && typeof window\.NEVNotifications\.add==="function"/,"Successful attendance must create an in-app notification");
assert.match(notifications,/Acara \/ kegiatan mendatang/,"Upcoming event notifications must be included");
assert.match(notifications,/Surat peringatan baru/,"Warning notifications must be included");
assert.match(notifications,/Status pengajuan /,"Permit status notifications must be included");
assert.match(notifications,/function addNotification/,"Local event notifications must be persistable");
assert.match(html,/id:"attendance:"\+\(savedAttendance\.id\|\|record\.id\)/,"Attendance notification ids must be stable per attendance record");
assert.match(notifications,/staff-mobile-notify/,"STAF mobile bell must be reused as the notification trigger");
assert.match(notifications,/dashboard\.classList\.contains\("active"\)/,"The bell must detect whether the STAF Home page is active");
assert.match(notifications,/is-staff-floating/,"The bell must remain available as a floating control on other STAF mobile pages");
assert.match(css,/\.nev-notif-root\.is-staff-floating\{position:fixed/,"The STAF mobile notification button must stay visible while the topbar is hidden");
assert.match(html,/window\.NEVNotifications && typeof window\.NEVNotifications\.refresh==="function"/,"Page navigation must immediately refresh the notification button placement");
assert.match(css,/\.nev-notif-panel\{position:fixed/,"Notification panel must not be clipped by the dashboard header");
assert.match(css,/\.nev-notif-icon\.attendance/,"Attendance notifications must have a distinct visual treatment");

console.log("Unified notification center checks passed.");
