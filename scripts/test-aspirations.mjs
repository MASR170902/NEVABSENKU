import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const client=readFileSync(new URL("../aspirations.js",import.meta.url),"utf8");
const backend=readFileSync(new URL("../server/index.mjs",import.meta.url),"utf8");
const schema=readFileSync(new URL("../db/schema.sql",import.meta.url),"utf8");

assert.match(html,/Fitur NevAbsenku/);
const featureStart=html.indexOf('<section class="staff-mobile-feature-section">');
const featureEnd=html.indexOf("</section>",featureStart);
const featureSection=html.slice(featureStart,featureEnd);
assert.doesNotMatch(featureSection,/Dokumen Peraturan|Sampaikan keluhan ke HRD|Tahap berikutnya/);
assert.match(featureSection,/onclick="showPage\('staf-aspirasi'\)"/);
assert.doesNotMatch(featureSection,/showPage\('staf-aspirasi'\)[^>]*disabled/);
assert.match(html,/id="page-staf-aspirasi"/);
assert.match(html,/id="page-hrd-aspirasi"/);
assert.match(html,/"STAF":\[[^\]]*"staf-aspirasi"/);
assert.match(html,/"HRD":\[[^\]]*"hrd-aspirasi"/);
assert.match(html,/if\(page==="staf-aspirasi" && typeof loadStaffAspirations==="function"\)/);
assert.match(html,/if\(page==="hrd-aspirasi" && typeof loadHrdAspirations==="function"\)/);
assert.match(html,/src="aspirations\.js\?v=\d+"/);
assert.match(html,/Nama dan identitas akun Anda akan terlihat oleh HRD/);

assert.match(client,/cloudPost\("submitAspiration"/);
assert.match(client,/cloudPost\("getAspirations"/);
assert.match(client,/cloudPost\("reviewAspiration"/);
assert.match(client,/window\.loadStaffAspirations/);
assert.match(client,/window\.loadHrdAspirations/);
assert.match(backend,/if \(!\["STAF", "HRD"\]\.includes\(actor\.role\)\) throw apiError\("Akses aspirasi ditolak\."/);
assert.match(backend,/if \(actor\.role !== "STAF"\) throw apiError\("Hanya STAF yang dapat mengirim aspirasi\."/);
assert.match(backend,/if \(actor\.role !== "HRD"\) throw apiError\("Hanya HRD yang dapat meninjau aspirasi\."/);
assert.match(backend,/item\.staffId === actor\.id/);
assert.match(backend,/ASPIRATION_CATEGORIES\.includes\(category\)/);
assert.match(backend,/SELECT payload, staff_id FROM aspirations WHERE request_id = \?/);
assert.match(schema,/CREATE TABLE IF NOT EXISTS aspirations/);
assert.match(schema,/UNIQUE/);
console.log("Staff aspirations UI, persistence, and access checks passed.");
