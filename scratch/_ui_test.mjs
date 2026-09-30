/* Browser UI test for the Learning Management feature.
   - Serves ./dist with a tiny static server
   - Stubs /api/learning with a synthetic payload (no CampX creds needed)
   - Verifies: More Tools card → view renders courses/assessments/content →
     course detail modal → existing tools still work
   Usage: node scratch/_ui_test.mjs                                  */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire('D:/Kaarthi/Dev Space/Winou/Backup Latest/mvsr-app/package.json');
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

const PAYLOAD = {
  success: true, source: 'campx',
  courses: [
    { id: 1, code: 'CS345', name: 'Data Structures', faculty: 'Dr. Rao', semester: 3, credits: 4, subjectType: 'Core', classroomId: 77, attendance: { held: 48, attended: 44, percentage: 91.7 } },
    { id: 2, code: 'MA201', name: 'Linear Algebra', faculty: '', semester: 3, credits: 3, subjectType: 'Core', classroomId: 77, attendance: { held: 40, attended: 28, percentage: 70 } },
    { id: 3, code: 'CS351', name: 'DBMS', faculty: 'Prof. Khan', semester: 3, credits: 4, subjectType: 'Core', classroomId: 77, attendance: { held: 36, attended: 34, percentage: 94.4 } }
  ],
  assignments: [
    { id: 55, title: 'Lab Report 3', status: 'Active', submissionType: 'File upload', isSubmitted: false, marks: null, maxMarks: 20, startDate: '2026-09-20T00:00:00Z', dueDate: '2099-10-15T00:00:00Z', submissionsLeft: 1, maxSubmissions: 2, submittedAt: null, phase: 'active' },
    { id: 56, title: 'Quiz Doc', status: 'Completed', submissionType: 'File upload', isSubmitted: true, marks: 18, maxMarks: 20, startDate: null, dueDate: '2026-09-01T00:00:00Z', submissionsLeft: null, maxSubmissions: null, submittedAt: '2026-09-01T10:00:00Z', phase: 'active' }
  ],
  assessments: [
    { id: 1, title: 'Unit Test 1', course: 'Data Structures', courseCode: 'CS345', type: 'Quiz', date: '2026-08-01', maxMarks: 20, score: 17, kind: 'lms', status: '' },
    { id: 2, title: 'Data Structures', course: 'Data Structures', courseCode: 'CS345', type: 'Internal marks', kind: 'marks', date: null, maxMarks: 50, score: 34, marks: { sessional1: 18, sessional2: 16, sessional3: null }, status: '' }
  ],
  content: [
    { id: 9, title: 'Week 1 Notes', course: 'Data Structures', courseCode: 'CS345', type: 'PDF', url: 'https://example.com/notes.pdf', updated: '2026-08-02' }
  ],
  meta: { currentSemNo: 3, classAverage: 79.2, overall: 88.5, endpoints: { subjects: '/student-api/subjects', activeAssignments: '/student-api/student-assignments/active-assignments' } }
};

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error('FAIL:', msg); } else console.log('ok  :', msg); };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(dist, p);
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise(r => server.listen(4820, r));
const browser = await chromium.launch();
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(String(e.message || e)));

// NOTE: Playwright matches routes in reverse registration order → register the
// catch-all FIRST, then more specific stubs on top of it.
await page.route('**/api/**', r => r.fulfill({ json: { success: true, data: { subjects: [], overall: { percentage: 88.5, held: 100, attended: 88 } }, semWise: [] } }));
await page.route('**/api/app-config*', r => r.fulfill({ json: { success: true, settings: {} } }));
await page.route('**/api/learning*', r => r.fulfill({ json: PAYLOAD }));
// Assignment proxy stubs (registered last → matched first)
const uploadBodies = [];
const submitBodies = [];
await page.route('**/api/assignment*', async (r) => {
  const url = r.request().url();
  const body = r.request().postDataJSON();
  if (url.includes('action=upload')) { uploadBodies.push(body); return r.fulfill({ json: { success: true, key: 'stub-key-1' } }); }
  if (url.includes('action=submit')) { submitBodies.push(body); return r.fulfill({ json: { success: true } }); }
  if (url.includes('action=delete')) return r.fulfill({ json: { success: true } });
  return r.fulfill({ json: { success: true, data: {} } });
});

await page.addInitScript(() => {
  localStorage.setItem('campx_token', 'test-token');
  localStorage.setItem('campx_cookie', 'campx_session_key=test-token');
  localStorage.setItem('campx_remember', 'false');
  localStorage.setItem('campx_profile', JSON.stringify({ name: 'Test Student', roll: '2451-25-733-042', section: 'CSE-A', classRoomId: 123, semNo: 3 }));
});

await page.goto('http://localhost:4820/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#dashboard-screen.active, #app.active, .screen.active', { timeout: 15000 }).catch(() => {});

// 1. More Tools shows the Learning Management card
await page.evaluate(() => switchView('view-more'));
await page.waitForSelector('#view-learning', { state: 'attached' });
assert(await page.isVisible('button.tool-card:has-text("Learning Management")'), 'More Tools card "Learning Management" visible');

// 2. Open it → stubbed payload renders
await page.click('button.tool-card:has-text("Learning Management")');
await page.waitForSelector('#lm-body', { state: 'visible', timeout: 10000 });
assert(await page.locator('#lm-courses .lm-card').count() === 3, '3 course cards rendered');
assert((await page.textContent('#lm-overall')).trim() === '88.5%', 'hero shows 88.5% overall');
assert(await page.isVisible('#lm-assessments-panel'), 'assessments panel visible');
assert(await page.locator('#lm-assessments .bm-row').count() === 2, '2 assessment rows rendered');
assert(await page.locator('#lm-content .bm-row').count() === 1, '1 content row rendered');
console.log('source chip:', await page.textContent('#lm-source'));
assert((await page.textContent('#lm-source')).trim() === 'Live CampX', 'source chip says Live CampX');

// 2.5 Assignments panel: rows + status chips + submit action
assert(await page.isVisible('#lm-assignments-panel'), 'assignments panel visible');
assert(await page.locator('#lm-assignments .lm-assign-row').count() === 2, '2 assignment rows rendered');
assert(await page.isVisible('#lm-assignments .lm-submit-btn'), 'unsubmitted assignment offers Submit');
assert((await page.locator('#lm-assignments .lm-assign-row:first-child .bm-chip').textContent()).trim() === 'Not submitted', 'unsubmitted chip');
assert(await page.locator('#lm-assignments .bm-chip.good').count() === 1, 'submitted assignment shows good chip');

// 2.6 Submission flow: pick file → device draft preview → confirm → upload → submit
await page.click('#lm-assignments .lm-submit-btn');
await page.waitForSelector('#lm-submit-modal', { state: 'visible', timeout: 5000 });
assert((await page.textContent('#lms-title')).trim() === 'Lab Report 3', 'modal shows assignment title');
await page.setInputFiles('#lms-file-input', {
  name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 stub content')
});
await page.waitForSelector('#lms-preview', { state: 'visible', timeout: 5000 });
assert((await page.textContent('#lms-file-name')).trim() === 'report.pdf', 'preview shows the chosen file name');
assert(!(await page.isDisabled('#lms-confirm')), 'confirm enabled after device draft saved');
await page.click('#lms-confirm');
await page.waitForSelector('#lm-submit-modal', { state: 'hidden', timeout: 15000 });
assert(uploadBodies.length === 1, 'upload proxy called exactly once');
assert(uploadBodies[0]?.assignmentId === 55 && uploadBodies[0]?.fileName === 'report.pdf'
  && typeof uploadBodies[0]?.dataBase64 === 'string' && uploadBodies[0]?.dataBase64.length > 0,
  'upload body = {assignmentId, fileName, mime, dataBase64}');
assert(submitBodies.length === 1 && submitBodies[0]?.fileKey === 'stub-key-1'
  && submitBodies[0]?.isSubmitted === true, 'submit body = {assignmentId, fileKey, isSubmitted:true}');
// draft must be cleared after a successful submit
const draftLeft = await page.evaluate(async () => {
  const db = await new Promise((res) => { const r = indexedDB.open('campx-lm', 1); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
  if (!db) return 'no-db';
  return new Promise((res) => {
    const tx = db.transaction('drafts', 'readonly');
    const rq = tx.objectStore('drafts').get('55');
    rq.onsuccess = () => res(rq.result ? 'draft-remains' : 'cleared');
    rq.onerror = () => res('err');
  });
});
assert(draftLeft === 'cleared', `device draft cleared after submit (got ${draftLeft})`);

// 3. Course detail modal (attendance stats + related assessments/content)
await page.click('#lm-courses .lm-card:first-child');
await page.waitForSelector('#course-detail-modal', { state: 'visible', timeout: 5000 });
assert((await page.textContent('#cd-name')).trim() === 'Data Structures', 'modal shows course name');
assert(await page.locator('#cd-body .bm-stat').count() === 2, 'modal shows 2 attendance stats');
assert(await page.locator('#cd-body .bm-list .bm-row').count() >= 2, 'modal lists related assessments');
await page.click('#course-detail-modal .icon-btn'); // close
assert(!(await page.isVisible('#course-detail-modal')), 'modal closes');

// 4. Regression: existing tools still open without errors
await page.evaluate(() => switchView('view-bunkmeter'));
assert(await page.isVisible('#view-bunkmeter'), 'Bunk Meter still opens');
await page.evaluate(() => switchView('view-gpacalculator'));
assert(await page.isVisible('#view-gpacalculator'), 'CGPA calculator still opens');
await page.evaluate(() => switchView('view-more'));
assert(await page.locator('#view-more .tool-card').count() === 5, 'More Tools still lists 5 cards');

// 5. No uncaught page errors
const realErrors = pageErrors.filter(e => !/Failed to fetch|NetworkError|esm\.sh|supabase/i.test(e));
assert(realErrors.length === 0, `no uncaught page errors (${realErrors.join(' | ') || 'none'})`);

await browser.close();
server.close();
console.log(failed === 0 ? '\nUI TEST PASSED' : `\n${failed} UI CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);

