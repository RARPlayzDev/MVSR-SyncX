/* Wiring check: every element id the Learning UI touches must exist in
   index.html, and the handlers referenced by HTML must exist in main.js. */
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const js = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error('FAIL:', msg); } else console.log('ok  :', msg); };

// 1. New view + cards exist
assert(/id="view-learning"/.test(html), 'index.html has #view-learning');
assert((html.match(/switchView\('view-learning'\)/g) || []).length === 1, 'tool card links to view-learning');
assert((html.match(/class="tool-card glass"/g) || []).length === 5, 'tool grid has 5 cards');

// 2. Every lm-*/cd-* id referenced from main.js exists in the HTML
const refs = new Set();
for (const m of js.matchAll(/\$\('([a-z0-9-]+)'\)/gi)) refs.add(m[1]);
for (const m of js.matchAll(/lmShow\('([a-z0-9-]+)'/g)) refs.add(m[1]);
const lmRefs = [...refs].filter(id => /^(lm|cd)-/.test(id));
assert(lmRefs.length >= 12, `main.js references ${lmRefs.length} lm-/cd- ids (expected >= 12)`);
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
const missing = lmRefs.filter(id => !htmlIds.has(id));
assert(missing.length === 0, `all lm-/cd- ids present in HTML (missing: ${missing.join(', ') || 'none'})`);

// 3. Handlers referenced from HTML exist and are global
assert(/window\.openCourseDetail = openCourseDetail/.test(js), 'openCourseDetail exposed on window');
assert(/function openCourseDetail\(/.test(js), 'openCourseDetail defined');
assert(/window\.closeModals = closeModals/.test(js), 'closeModals exposed on window');
assert(/course-detail-modal/.test(html), 'course-detail-modal markup present');
assert(js.includes("targetId === 'view-learning'") && js.includes('loadLearning()'), 'switchView lazy-loads learning');

// 4. API contract: frontend reads fields the endpoint provides
const api = fs.readFileSync(new URL('../api/learning.js', import.meta.url), 'utf8');
for (const key of ['success', 'courses', 'assignments', 'assessments', 'content', 'meta']) {
  assert(api.includes(key), `api/learning.js returns "${key}"`);
}

// 5. CSS classes used by the new UI are defined
for (const cls of ['lm-grid', 'lm-card', 'lm-bar', 'lm-hero-top', 'cd-stats', 'ic-amber',
  'lm-assign-row', 'lm-assign-actions', 'lm-submit-btn', 'lms-pick', 'lms-preview', 'lms-actions']) {
  assert(css.includes('.' + cls), `style.css defines .${cls}`);
}

// 6. Assignments panel + submission modal markup
for (const id of ['lm-assignments', 'lm-assignments-panel', 'lm-assignments-empty',
  'lm-submit-modal', 'lms-file-input', 'lms-pick', 'lms-preview', 'lms-confirm', 'lms-remove']) {
  assert(htmlIds.has(id), `index.html has #${id}`);
}

// 7. Submission flow handlers exist and are global
for (const fn of ['openSubmitModal', 'lmsPickFile', 'lmsOnFile', 'lmsRemoveDraft', 'lmsConfirmSubmit']) {
  assert(new RegExp(`window\\.${fn} = ${fn}`).test(js), `${fn} exposed on window`);
  assert(new RegExp(`function ${fn}\\b|async function ${fn}\\b`).test(js), `${fn} defined`);
}
assert(js.includes('indexedDB'), 'device-local draft cache uses IndexedDB');
assert(js.includes('/api/learning?action=upload') && js.includes('/api/learning?action=submit'),
  'frontend calls the upload + submit proxy actions');

// 8. LM loads on boot (no sync button)
assert(/loadAnnouncements\(\), loadLearning\(\)/.test(js), 'bootDashboard loads learning on boot');
const lmSection = html.slice(html.indexOf('id="view-learning"'), html.indexOf('id="view-profile"'));
assert(lmSection.length > 0 && !/sync/i.test(lmSection), 'no "sync" control inside #view-learning');

// 9. Assignment submission is served by api/learning.js (?action=...) — real
//     routes, and no filesystem access anywhere in the upload path.
const asn = fs.readFileSync(new URL('../api/learning.js', import.meta.url), 'utf8');
for (const k of ['upload-submission-file', 'delete-submission', 'isSubmitted: true', 'campxPostForm']) {
  assert(asn.includes(k), `api/learning.js contains "${k}"`);
}
assert(!/node:fs|writeFile/.test(asn), 'api/learning.js does no file persistence');

// 10. Vercel Hobby budget: max 12 Serverless Functions per deployment and every
//     root-level api/*.js file counts. Shared code must live in api/_lib/.
const apiDir = new URL('../api/', import.meta.url); // trailing slash = directory
const apiFiles = fs.readdirSync(apiDir).filter(f => f.endsWith('.js'));
assert(apiFiles.length <= 12, `api/ has ${apiFiles.length} function files (Hobby cap is 12)`);
assert(fs.existsSync(new URL('_lib/campx.js', apiDir)), 'shared CampX client lives in api/_lib (excluded from the function count)');
assert(!fs.existsSync(new URL('lib/campx.js', apiDir)), 'api/lib was renamed to api/_lib');

console.log(failed === 0 ? '\nWIRING CHECK PASSED' : `\n${failed} CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
