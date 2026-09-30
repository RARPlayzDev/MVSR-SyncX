/* Smoke test for api/learning.js — invokes the serverless handler directly.
   Usage: node scratch/_test_learning.mjs
   - no token        → expect 401 "No CampX session token provided"
   - bogus token     → expect 401 sessionExpired (proves live CampX probing
                       runs and session handling works end-to-end)          */
import handler from '../api/learning.js';

function mockRes() {
  const res = { headers: {}, statusCode: null, body: null };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.end = () => res;
  return res;
}

async function run(label, req) {
  const res = mockRes();
  const t0 = Date.now();
  await handler(req, res);
  const ms = Date.now() - t0;
  console.log(`\n[${label}] status=${res.statusCode} (${ms}ms)`);
  console.log(JSON.stringify(res.body, null, 2).slice(0, 1200));
  return { status: res.statusCode, body: res.body };
}

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error('ASSERT FAILED:', msg); } };

// 1. No token
const a = await run('no-token', { method: 'GET', headers: {}, query: {} });
assert(a.status === 401, `expected 401 without token, got ${a.status}`);
assert(/No CampX session token/.test(a.body?.error || ''), 'expected missing-token error');

// 2. OPTIONS preflight
const o = await run('options', { method: 'OPTIONS', headers: {}, query: {} });
assert(o.status === 200, `expected 200 for OPTIONS, got ${o.status}`);

// 3. Bogus token → live probe against CampX (401 Invalid session expected)
const b = await run('bogus-token', {
  method: 'GET',
  headers: { 'x-campx-token': 'bogus-session-token', 'x-campx-cookies': 'campx_session_key=bogus-session-token' },
  query: {}
});
assert(b.status === 401, `expected 401 for bogus session, got ${b.status}`);
assert(b.body?.sessionExpired === true, 'expected sessionExpired flag');

// ---------- Normalizer unit tests (synthetic LMS payloads) ----------
const { pickList, toCourses, toAssessments, toContents, marksToAssessments } =
  await import('../api/learning.js');

// 4. pickList unwraps common envelopes
assert(pickList({ data: [{ id: 1 }] }).length === 1, 'pickList: data envelope');
assert(pickList({ subjects: [{ a: 1 }, { a: 2 }] }).length === 2, 'pickList: subjects key');
assert(pickList([{ direct: true }]).length === 1, 'pickList: bare array');
assert(Array.isArray(pickList({ pagination: { total: 3 }, semNo: 2 })) &&
       pickList({ pagination: { total: 3 }, semNo: 2 }).length === 0,
       'pickList: no list → empty array');

// 5. toCourses: LMS rows → stable course shape (junk filtered out)
const courses = toCourses([
  { classroomSubjectId: 7, subjectCode: 'CS345', subjectName: 'Data Structures', facultyName: 'Dr. Rao' },
  { subjectName: '', subjectCode: '' },            // junk → dropped
  'not-an-object',                                 // junk → dropped
  { courseCode: 'MA201', courseName: 'Linear Algebra' }
]);
assert(courses.length === 2, `toCourses: expected 2, got ${courses.length}`);
assert(courses[0].code === 'CS345' && courses[0].name === 'Data Structures', 'toCourses: field mapping');
assert(courses[0].faculty === 'Dr. Rao', 'toCourses: faculty mapping');
assert(courses[0].attendance === null, 'toCourses: attendance starts null');
assert(courses[1].name === 'Linear Algebra' && courses[1].code === 'MA201', 'toCourses: alt field names');

// 6. toAssessments: LMS rows → assessment shape
const asms = toAssessments([
  { id: 1, title: 'Unit Test 1', subjectCode: 'CS345', type: 'Quiz', assessmentDate: '2026-08-01', maxMarks: 20, score: 17 },
  { title: '' },
  {}
]);
assert(asms.length === 1, `toAssessments: expected 1, got ${asms.length}`);
assert(asms[0].kind === 'lms' && asms[0].score === 17 && asms[0].maxMarks === 20, 'toAssessments: mapping');

// 7. marksToAssessments: internal marks → assessment rows (marks kind)
const marks = marksToAssessments([
  { subjectName: 'Data Structures', subjectCode: 'CS345', sessional1: 18, sessional2: 16, total: 34, maxMarks: 50 },
  { subjectName: '' }
]);
assert(marks.length === 1, `marksToAssessments: expected 1, got ${marks.length}`);
assert(marks[0].kind === 'marks' && marks[0].marks.sessional1 === 18, 'marksToAssessments: marks kind + s1');
assert(marks[0].type === 'Internal marks', 'marksToAssessments: type label');

// 8. toContents: content rows → content shape
const contents = toContents([
  { id: 9, title: 'Week 1 Notes', contentType: 'PDF', url: 'https://cdn.example/x.pdf', updatedAt: '2026-08-02' },
  {}
]);
assert(contents.length === 1, `toContents: expected 1, got ${contents.length}`);
assert(contents[0].url.startsWith('https://') && contents[0].type === 'PDF', 'toContents: mapping');

console.log(`\n${failed === 0 ? 'ALL ASSERTIONS PASSED' : failed + ' ASSERTION(S) FAILED'}`);
process.exit(failed === 0 ? 0 : 1);
