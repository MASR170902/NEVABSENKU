import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const nav=readFileSync(new URL("../responsive-navigation.js",import.meta.url),"utf8");
const mobileCss=readFileSync(new URL("../mobile-navigation.css",import.meta.url),"utf8");
const desktopCss=readFileSync(new URL("../desktop-layout.css",import.meta.url),"utf8");
const evaluations=readFileSync(new URL("../staff-evaluation.js",import.meta.url),"utf8");
const backend=readFileSync(new URL("../server/index.mjs",import.meta.url),"utf8");

assert.match(html,/href="mobile-navigation\.css\?v=\d+"/,"Mobile navigation stylesheet must be loaded");
assert.match(html,/href="desktop-layout\.css\?v=\d+"/,"Desktop layout stylesheet must be loaded");
assert.match(html,/src="responsive-navigation\.js\?v=\d+"/,"Mobile navigation script must be loaded by the app");
assert.equal((html.match(/src="responsive-navigation\.js/g)||[]).length,1,"Navigation script must be loaded exactly once");
assert.match(html,/aria-controls="sidebar"/,"Mobile menu trigger must reference the sidebar");
assert.match(html,/aria-expanded="false"/,"Mobile menu trigger must expose expanded state");
assert.match(html,/app\.dataset\.role=currentUser\.role/,"Current role must be exposed on the app root");

const navBlock=nav.match(/const NAV=\{([\s\S]*?)\n  \};/);
assert.ok(navBlock,"Role navigation map must exist");
const allowBlock=html.match(/const allowed = \{([\s\S]*?)\n    \};/);
assert.ok(allowBlock,"showPage role access map must exist");
const buildStart=html.indexOf("function buildSidebar(){");
const buildEnd=html.indexOf("\n\nfunction menuTitle(title)",buildStart);
assert.ok(buildStart>=0 && buildEnd>buildStart,"Role sidebar builder must exist");
const sidebarBuilder=html.slice(buildStart,buildEnd);

const allowedByRole=new Map();
for(const match of allowBlock[1].matchAll(/"([^"]+)"\s*:\s*\[([^\]]*)\]/g)){
  allowedByRole.set(match[1],new Set([...match[2].matchAll(/"([^"]+)"/g)].map(x=>x[1])));
}

const expected={
  "STAF":["staf-dashboard","staf-calendar","staf-scan","staf-history","staf-profile"],
  "HRD":["hrd-dashboard","staff-recap","hrd-permit","documents"],
  "KOOR KP":["koor-dashboard","koor-qr","koor-attendance","staff-recap"]
};

let rolesChecked=0;
for(const match of navBlock[1].matchAll(/"([^"]+)"\s*:\s*\[([\s\S]*?)\]\s*,?/g)){
  const role=match[1];
  const body=match[2];
  const directPages=[...body.matchAll(/page:"([^"]+)"/g)].map(x=>x[1]);
  const sidebarPattern='if\\(currentUser\\.role==="'+role+'"\\)\\{([\\s\\S]*?)\\n    \\}';
  const sidebarRole=sidebarBuilder.match(new RegExp(sidebarPattern));
  assert.ok(sidebarRole,"Sidebar must define role "+role);
  const sidebarPages=[...sidebarRole[1].matchAll(/menuItem\("([^"]+)"/g)].map(x=>x[1]);

  assert.ok(allowedByRole.has(role),"Role "+role+" must have an access list in showPage()");
  for(const page of directPages){
    assert.ok(allowedByRole.get(role).has(page),role+" bottom navigation contains unauthorized route "+page);
    const staticPage=html.includes('id="page-'+page+'"');
    const dynamicPage=evaluations.includes('section.id="page-'+page+'"');
    assert.ok(staticPage || dynamicPage,"Missing static/dynamic page section for "+page);
    assert.ok(sidebarPages.includes(page),"Bottom route "+page+" must exist in "+role+" sidebar");
  }
  assert.match(sidebarRole[1],/menuItem\("documents","fa-folder-open","Pusat Dokumen"\)/,role+" must expose an active document-center route");
  for(const page of sidebarPages){
    assert.ok(allowedByRole.get(role).has(page),role+" sidebar contains unauthorized route "+page);
    const staticPage=html.includes('id="page-'+page+'"');
    const dynamicPage=evaluations.includes('section.id="page-'+page+'"');
    assert.ok(staticPage || dynamicPage,"Sidebar route "+page+" has no real target");
  }
  assert.deepEqual(directPages,expected[role],role+" bottom navigation priority changed unexpectedly");
  if(role==="STAF"){
    assert.match(body,/page:"staf-profile",label:"Profil"/,"STAF footer must link to the profile page");
    assert.doesNotMatch(body,/action:"more"/,"STAF footer must not show More");
  }else{
    assert.match(body,/action:"more"/,role+" must provide More navigation");
  }
  rolesChecked++;
}
assert.equal(rolesChecked,3,"All supported roles must have bottom navigation");

assert.match(nav,/\{page:"documents",label:"Pusat Dokumen"/,"HRD document-center slot must be enabled");
assert.match(html,/menuItem\("documents","fa-folder-open","Pusat Dokumen"/,"Role sidebars must expose the document center");
assert.doesNotMatch(html,/id="page-document-center"/,"Do not create a fake document page");
assert.match(backend,/action === "getDocuments"/,"Document API must be implemented in the backend");

assert.match(nav,/window\.showPage\(item\.page\)/,"Page buttons must reuse showPage()");
assert.match(nav,/window\.toggleSidebar\(\)/,"More must open the existing sidebar");
assert.match(nav,/event\.key==="Escape"/,"Sidebar drawer must close with Escape");
assert.match(nav,/aria-current/,"Current page must be announced accessibly");
assert.match(nav,/scrimBound/,"Scrim event listener must be bound once");
assert.doesNotMatch(nav,/setInterval|MutationObserver/,"Navigation must not poll or observe the entire DOM");
assert.match(html,/window\.nevNavigationSync/,"Existing showPage/sidebar/auth flow must synchronize navigation");
assert.match(html,/window\.nevNavigationLogout/,"Logout must clear mobile navigation state");

assert.match(mobileCss,/env\(safe-area-inset-bottom\)/,"Bottom navigation must respect device safe area");
assert.match(mobileCss,/min-height:52px/,"Bottom navigation controls need comfortable touch height");
assert.match(mobileCss,/@media\(max-width:800px\)/,"Mobile navigation breakpoint must be defined");
assert.match(mobileCss,/\.modal\{z-index:1500/,"Modal must render above the mobile navigation");
assert.match(mobileCss,/@media\(min-width:801px\)/,"Desktop must hide the bottom navigation");

assert.match(desktopCss,/@media\(min-width:801px\)/,"Desktop layout breakpoint must be defined");
assert.match(desktopCss,/--sidebar:260px/,"Desktop sidebar width must be consistent");
assert.match(desktopCss,/margin-left:var\(--sidebar\)/,"Desktop content must remain aligned to the fixed sidebar");
assert.match(desktopCss,/overflow-x:auto/,"Wide tables must remain scrollable within their wrappers");


const staffMobile=readFileSync(new URL("../staff-mobile.js",import.meta.url),"utf8");
const complaints=readFileSync(new URL("../complaints.js",import.meta.url),"utf8");
assert.match(html,/id="page-staf-profile"/,"STAF profile page must exist");
assert.match(nav,/page:"staf-profile",label:"Profil"/,"STAF footer must open Profile");
assert.match(html,/onclick="showPage\('staf-complaints'\)"/,"STAF App Features must open the complaint form");
assert.match(html,/<section id="page-staf-complaints" class="page">/,"STAF complaint page must exist");
assert.match(html,/<section id="page-hrd-complaints" class="page">/,"HRD complaint inbox page must exist");
assert.doesNotMatch(html,/menuItem\("staff-evaluation","fa-star","Penilaian Saya"\)/,"STAF sidebar must not expose Penilaian Saya");
assert.doesNotMatch(html,/"STAF":\[[^\]]*staff-evaluation/,"STAF must not be authorized to open Penilaian Saya");
assert.match(complaints,/window\.loadStaffComplaints/,"STAF complaint history must load");
assert.match(complaints,/window\.submitStaffComplaint/,"STAF must be able to submit a complaint");
assert.match(complaints,/window\.loadHrdComplaints/,"HRD complaint inbox must load");
assert.match(complaints,/cloudPost\("reviewComplaint"/,"HRD must be able to save complaint reviews");
assert.match(backend,/if \(!\["STAF", "HRD"\]\.includes\(actor\.role\)\) throw apiError\("Akses pengaduan ditolak\."/,"Complaint retrieval must reject roles outside STAF and HRD");
assert.match(backend,/if \(actor\.role !== "STAF"\) throw apiError\("Hanya STAF yang dapat mengirim pengaduan\."/,"Only STAF can submit complaints");
assert.match(backend,/if \(actor\.role !== "HRD"\) throw apiError\("Hanya HRD yang dapat meninjau pengaduan\."/,"Only HRD can review complaints");
assert.match(backend,/existing\[0\]\.staff_id !== actor\.id/,"Complaint retries must not expose another staff member's submission");
assert.match(staffMobile,/cloudPost\("saveProfilePhoto"/,"Profile photo upload must use the backend");
assert.match(staffMobile,/cloudPost\("changeOwnPassword"/,"Password change must use the backend");
assert.match(backend,/action === "saveProfilePhoto"/,"Backend must expose profile photo upload");
assert.match(backend,/action === "changeOwnPassword"/,"Backend must expose verified password change");
assert.match(backend,/verifyPassword\(data\.currentPassword, actor\.passwordHash\)/,"Backend must verify the current password");


const staffProfileMarkup=html.slice(html.indexOf('id="page-staf-profile"'),html.indexOf('id="page-settings"'));
assert.match(staffProfileMarkup,/id="staffProfileEditToggle"[^>]*aria-expanded="false"/,"Profile must open in read-only mode with Edit Profile button");
assert.match(staffProfileMarkup,/id="staffProfileEditPanel"[^>]*hidden/,"Photo controls must be hidden until Edit Profile is pressed");
assert.match(staffProfileMarkup,/id="staffProfileSecurityCard"[^>]*hidden/,"Password form must be hidden until Edit Profile is pressed");
assert.match(staffMobile,/staffToggleProfileEdit/,"Staff mobile must provide an Edit Profile toggle");
assert.match(staffProfileMarkup,/id="staffProfileLogout"[^>]*onclick="[^"]*logout\(\)/,"Staff Profile must provide a logout action");
assert.match(staffProfileMarkup,/id="staffProfileLogout"[\s\S]*?Keluar/,"Staff Profile logout button must be labeled Keluar");


const staffMobileCss=readFileSync(new URL("../staff-mobile.css",import.meta.url),"utf8");
assert.match(staffMobileCss,/\.staff-profile-edit-panel[^{]*\{[^}]*margin:0 0 20px/,"Profile edit panel must have separation from account information");
assert.match(staffMobileCss,/\.staff-profile-photo-actions[^{]*\{[^}]*flex-direction:column/,"Profile photo controls must stack without colliding on mobile");
assert.match(staffMobileCss,/\.staff-profile-info[^{]*\{[^}]*repeat\(2,minmax\(0,1fr\)\)/,"Profile info grid must use constrained mobile columns");
console.log("Responsive navigation and layout checks passed for "+rolesChecked+" roles.");
