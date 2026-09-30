/* Smoke test for api/learning.js (LM list + assignment submission actions) —
   invokes the handler directly.
   Usage: npm run test:learning   (= node --env-file=.env scratch/_test_learning.mjs)
   - learning: no token → 401; OPTIONS → 200; bogus token → 401 sessionExpired
     (proves the live CampX subjects/assignments fetches run with auth handling)
   - normalizer unit tests on payloads shaped like the REAL production contract
     (chunk 73241: /subjects rows; chunk 53951 module 93436: assignment rows;
      resources tab: handout rows)
   - assignment actions (?action=upload|submit|delete|detail) served by the same
     function: validation paths + source-level guarantee that no filesystem
     access exists (file bytes are never persisted server-side)              */
import handler from '../api/learning.js';
import fs from 'node:fs';

function mockRes() {
  const res = { headers: {}, statusCode: null, body: null };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.end = () => res;
  return res;
}

async function run(h, label, req) {
  const res = mockRes();
  const t0 = Date.now();
  await h(req, res);
  const ms = Date.now() - t0;
  console.log(`\n[${label}] status=${res.statusCode} (${ms}ms)`);
  console.log(JSON.stringify(res.body, null, 2).slice(0, 1200));
  return { status: res.statusCode, body: res.body };
}

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error('ASSERT FAILED:', msg); } };

// ================= api/learning.js =================

// 1. No token
const a = await run(handler, 'no-token', { method: 'GET', headers: {}, query: {} });
assert(a.status === 401, `expected 401 without token, got ${a.status}`);
assert(/No CampX session token/.test(a.body?.error || ''), 'expected missing-token error');

// 2. OPTIONS preflight
const o = await run(handler, 'options', { method: 'OPTIONS', headers: {}, query: {} });
assert(o.status === 200, `expected 200 for OPTIONS, got ${o.status}`);

// 3. Bogus token → live fetch of /subjects + assignments against CampX
//    (401 Invalid session expected → handler must answer sessionExpired)
const b = await run(handler, 'bogus-token', {
  method: 'GET',
  headers: { 'x-campx-token': 'bogus-session-token', 'x-campx-cookies': 'campx_session_key=bogus-session-token' },
  query: {}
});
assert(b.status === 401, `expected 401 for bogus session, got ${b.status}`);
assert(b.body?.sessionExpired === true, 'expected sessionExpired flag');

// ---------- Normalizer unit tests (real production row shapes) ----------
const { pickList, toCourses, toAssignments, toContents } = await import('../api/learning.js');

// 4. pickList unwraps the real envelopes (array | .assignments | .handouts | .data)
assert(pickList([{ direct: true }]).length === 1, 'pickList: bare array');
assert(pickList({ assignments: [{ id: 1 }], other: [] }).length === 1, 'pickList: assignments key');
assert(pickList({ handouts: [{ id: 2 }] }).length === 1, 'pickList: handouts key');
assert(pickList({ data: [{ id: 3 }] }).length === 1, 'pickList: data envelope');
assert(pickList({ handouts: [] }).length === 0, 'pickList: empty array → []');
assert(pickList({ pagination: { total: 3 }, semNo: 2 }).length === 0, 'pickList: no list → []');

// 5. toCourses: real /subjects rows (chunk 73241) → stable course shape
const courses = toCourses([
  { id: 11, name: 'Data Structures', semNo: 3, branchCode: 'CSE', subjectType: { type: 'Core' },
    faculties: [{ fullName: 'Dr. Rao' }, { fullName: 'Prof. Khan' }], credits: 4, classroomId: 77 },
  { name: '' },            // junk → dropped
  'not-an-object',         // junk → dropped
  { id: 12, name: 'Linear Algebra' }
]);
assert(courses.length === 2, `toCourses: expected 2, got ${courses.length}`);
assert(courses[0].name === 'Data Structures' && courses[0].faculty === 'Dr. Rao, Prof. Khan', 'toCourses: name + faculties join');
assert(courses[0].subjectType === 'Core' && courses[0].credits === 4 && courses[0].semester === 3, 'toCourses: type/credits/sem');
assert(courses[0].classroomId === 77 && courses[0].attendance === null, 'toCourses: classroomId + attendance starts null');
assert(courses[1].name === 'Linear Algebra' && courses[1].faculty === '', 'toCourses: sparse row tolerated');

// 6. toAssignments: real assignment rows (chunk 53951 module 93436)
const active = toAssignments([
  { assignmentId: 55, assignment: { title: 'Lab Report 3', status: 'Active', submissionType: 'File upload', maxMarks: 20, hasTimeLimit: true },
    isSubmitted: false, submissionEndDate: '2026-10-15T00:00:00Z' },
  { assignmentId: null, assignment: { title: '' }, isSubmitted: false }, // junk → dropped
  { assignmentId: 56, assignment: { title: 'Quiz Doc', status: 'Completed', maxMarks: 20 },
    isSubmitted: true, marks: 18, submittedAt: '2026-09-01T10:00:00Z' }
], 'active');
assert(active.length === 2, `toAssignments: expected 2, got ${active.length}`);
assert(active[0].id === 55 && active[0].title === 'Lab Report 3', 'toAssignments: id + assignment.title');
assert(active[0].isSubmitted === false && active[0].maxMarks === 20, 'toAssignments: isSubmitted + maxMarks');
assert(active[0].dueDate === '2026-10-15T00:00:00Z' && active[0].phase === 'active', 'toAssignments: dueDate + phase');
assert(active[1].isSubmitted === true && active[1].marks === 18, 'toAssignments: marks + submitted');
assert(active[1].submittedAt === '2026-09-01T10:00:00Z', 'toAssignments: submittedAt');

// 7. toContents: handout rows (resources tab) → content rows
const contents = toContents([
  { id: 1, title: 'Unit 1 Notes', resource: { url: 'https://cdn.example/n.pdf' }, links: [], createdAt: '2026-08-02' },
  { id: 2, title: 'Extra reading', links: ['https://cdn.example/x.pdf'] },
  { title: '' } // junk → dropped
]);
assert(contents.length === 2, `toContents: expected 2, got ${contents.length}`);
assert(contents[0].url === 'https://cdn.example/n.pdf' && contents[0].type === 'Handout', 'toContents: resource.url mapping');
assert(contents[1].url === 'https://cdn.example/x.pdf', 'toContents: links[0] fallback');

// ================= assignment actions (same function, ?action=...) =================

// 8. No token
const s1 = await run(handler, 'asn-no-token', { method: 'GET', headers: {}, query: { action: 'detail', id: '1' } });
assert(s1.status === 401, `expected 401 without token, got ${s1.status}`);

// 9. OPTIONS preflight
const s2 = await run(handler, 'asn-options', { method: 'OPTIONS', headers: {}, query: {} });
assert(s2.status === 200, `expected 200 for OPTIONS, got ${s2.status}`);

// 10. Unknown action → 400 (no network involved)
const s3 = await run(handler, 'asn-unknown', { method: 'POST', headers: { 'x-campx-token': 'bogus' }, query: {}, body: {} });
assert(s3.status === 400, `expected 400 for unknown action, got ${s3.status}`);

// 11. Upload validation (all before any network call)
const s4 = await run(handler, 'asn-upload-missing', {
  method: 'POST', headers: { 'x-campx-token': 'bogus' }, query: { action: 'upload' },
  body: { assignmentId: 5 }
});
assert(s4.status === 400, `expected 400 for missing file fields, got ${s4.status}`);

const s5 = await run(handler, 'asn-upload-oversize', {
  method: 'POST', headers: { 'x-campx-token': 'bogus' }, query: { action: 'upload' },
  body: { assignmentId: 5, fileName: 'big.pdf', mime: 'application/pdf', dataBase64: 'A'.repeat(4600000) }
});
assert(s5.status === 413, `expected 413 for >3.2MB file, got ${s5.status}`);
assert(/too large/i.test(s5.body?.error || ''), 'expected size error message');

// 12. detail without id → 400 (before any network call)
const s6 = await run(handler, 'asn-detail-noid', {
  method: 'GET', headers: { 'x-campx-token': 'bogus' }, query: { action: 'detail' }
});
assert(s6.status === 400, `expected 400 for missing id, got ${s6.status}`);

// 13. submit without fileKey → 400 (before any network call)
const s7 = await run(handler, 'asn-submit-nokey', {
  method: 'POST', headers: { 'x-campx-token': 'bogus' }, query: { action: 'submit' },
  body: { assignmentId: 5 }
});
assert(s7.status === 400, `expected 400 for missing fileKey, got ${s7.status}`);

// 13b. PUT is rejected
const s8 = await run(handler, 'asn-bad-method', {
  method: 'PUT', headers: { 'x-campx-token': 'bogus' }, query: {}, body: {}
});
assert(s8.status === 405, `expected 405 for PUT, got ${s8.status}`);

// 14. Source-level guarantee: no server-side file persistence anywhere in the
//     upload/submit path (requirement: files go straight to CampX).
for (const f of ['../api/learning.js', '../api/_lib/campx.js']) {
  const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  assert(!/node:fs|require\(['"]fs['"]\)|writeFile|createWriteStream|multer|formidable/i.test(src),
    `${f} never touches the filesystem`);
}
// ...and the multipart forward happens in-memory via FormData/fetch
const asnSrc = fs.readFileSync(new URL('../api/learning.js', import.meta.url), 'utf8');
assert(asnSrc.includes('upload-submission-file'), 'handler hits the real upload route');
assert(asnSrc.includes('isSubmitted: true'), 'submit body matches the extracted contract {assignmentId, fileKey, isSubmitted:true}');
assert(asnSrc.includes('campxPostForm'), 'upload forwards via the in-memory FormData helper');

// 15. Learning handler must reference only the extracted real endpoints
const lmSrc = asnSrc;
for (const p of ['/student-api/subjects', 'active-assignments', 'completed-assignments', '/student-api/handouts']) {
  assert(lmSrc.includes(p), `api/learning.js uses extracted endpoint ${p}`);
}
assert(!/probePaths|CANDIDATE_PATHS|learning-management\/my-courses/.test(lmSrc), 'no guessed/probed paths remain');

// 16. Vercel Hobby budget: <= 12 deployable functions, shared code in api/_lib
const apiDir = new URL('../api/', import.meta.url); // trailing slash = directory
const apiFiles = fs.readdirSync(apiDir).filter(f => f.endsWith('.js'));
assert(apiFiles.length <= 12, `api/ has ${apiFiles.length} function files (Hobby cap is 12)`);
assert(fs.existsSync(new URL('_lib/campx.js', apiDir)), 'shared client in api/_lib (not counted as a function)');

console.log(`\n${failed === 0 ? 'ALL ASSERTIONS PASSED' : failed + ' ASSERTION(S) FAILED'}`);
process.exit(failed === 0 ? 0 : 1);
