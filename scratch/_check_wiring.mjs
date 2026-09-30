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
for (const key of ['success', 'courses', 'assessments', 'content', 'meta']) {
  assert(api.includes(key), `api/learning.js returns "${key}"`);
}

// 5. CSS classes used by the new UI are defined
for (const cls of ['lm-grid', 'lm-card', 'lm-bar', 'lm-hero-top', 'cd-stats', 'ic-amber']) {
  assert(css.includes('.' + cls), `style.css defines .${cls}`);
}

console.log(failed === 0 ? '\nWIRING CHECK PASSED' : `\n${failed} CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
