/* Wiring check: every element id the Learning UI touches must exist in
   index.html, and the handlers referenced by HTML must exist in main.js. */
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const js = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error('FAIL:', msg); } else console.log('ok  :', msg); };

// 1. New view + navigation exists
assert(/id="view-learning"/.test(html), 'index.html has #view-learning');
assert(/data-view="view-learning"/.test(html), 'nav links to view-learning');

// 2. Handlers referenced from HTML exist and are global
assert(/window\.openCourseDetail = openCourseDetail/.test(js), 'openCourseDetail exposed on window');
assert(/function openCourseDetail\(/.test(js), 'openCourseDetail defined');
assert(/window\.closeModals = closeModals/.test(js), 'closeModals exposed on window');
assert(/course-detail-modal/.test(html), 'course-detail-modal markup present');
assert(js.includes("targetId === 'view-learning'") && js.includes('loadLearning()'), 'switchView lazy-loads learning');

// 3. API contract: frontend reads fields the endpoint provides
const api = fs.readFileSync(new URL('../api/learning.js', import.meta.url), 'utf8');
for (const key of ['success', 'courses', 'assignments', 'assessments', 'content', 'meta']) {
  assert(api.includes(key), `api/learning.js returns "${key}"`);
}

// 4. CSS classes used by the new UI are defined
for (const cls of ['lm-grid', 'lm-card', 'lm-hero-top', 'ic-amber',
  'lm-assign-row', 'lm-assign-actions', 'lm-submit-btn', 'lms-pick', 'lms-preview', 'lms-actions']) {
  assert(css.includes('.' + cls), `style.css defines .${cls}`);
}

// 5. Assignments panel + submission modal markup
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
for (const id of ['lm-assignments', 'lm-assignments-panel', 'lm-assignments-empty',
  'lm-submit-modal', 'lms-file-input', 'lms-pick', 'lms-preview', 'lms-confirm', 'lms-remove']) {
  assert(htmlIds.has(id), `index.html has #${id}`);
}

// 6. Submission flow handlers exist and are global
for (const fn of ['openSubmitModal', 'lmsPickFile', 'lmsOnFile', 'lmsRemoveDraft', 'lmsConfirmSubmit', 'openAssessmentsModal', 'switchAssessmentsTab', 'switchResultsTab']) {
  assert(new RegExp(`window\\.${fn} = ${fn}`).test(js), `${fn} exposed on window`);
  assert(new RegExp(`function ${fn}\\b|async function ${fn}\\b`).test(js), `${fn} defined`);
}
assert(js.includes('indexedDB'), 'device-local draft cache uses IndexedDB');
assert(js.includes('/api/learning?action=upload') && js.includes('/api/learning?action=submit'),
  'frontend calls the upload + submit proxy actions');

// 7. Security & platform rules
assert(api.includes('upload-submission-file'), 'api/learning.js contains "upload-submission-file"');
assert(api.includes('delete-submission'), 'api/learning.js contains "delete-submission"');
assert(api.includes('isSubmitted: true'), 'api/learning.js contains "isSubmitted: true"');
assert(api.includes('campxPostForm'), 'api/learning.js contains "campxPostForm"');
assert(!/import\s+fs\b|from\s+['"]node:fs['"]|from\s+['"]fs['"]/.test(api), 'api/learning.js does no file persistence');

const apiFiles = fs.readdirSync(new URL('../api', import.meta.url))
  .filter(f => f.endsWith('.js') && !f.startsWith('_'));
assert(apiFiles.length <= 12, `api/ has ${apiFiles.length} function files (Hobby cap is 12)`);
assert(fs.existsSync(new URL('../api/_lib/campx.js', import.meta.url)),
  'shared CampX client lives in api/_lib (excluded from the function count)');

console.log(`\n${failed ? `${failed} CHECK(S) FAILED` : 'ALL WIRING CHECKS PASSED ✅'}`);
process.exit(failed ? 1 : 0);
