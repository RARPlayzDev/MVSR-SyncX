import fs from 'node:fs';
const s = fs.readFileSync('scratch/_smfe/static_js_async_53951.2dfc073a.js', 'utf8');
const show = (label, idx, before = 100, span = 1600) => {
  if (idx < 0) { console.log('MISS:', label); return; }
  console.log('\n=== ' + label + ' ===\n' + s.slice(Math.max(0, idx - before), idx + span));
};
// 1. active-assignments query + how assignments render (first hit)
show('active-assignments usage', s.indexOf('active-assignments'), 300, 2200);
// 2. submit body construction — callers of isSubmitted
let i = s.indexOf('isSubmitted');
show('isSubmitted#0', i, 600, 900);
show('isSubmitted#1', s.indexOf('isSubmitted', i + 11), 400, 900);
// 3. detail usage: fields read after /student-assignments/{id} fetch (submission fields)
for (const k of ['submittedOn', 'submittedFileKey', 'fileKey', 'submissionEndDate', 'totalMarks', 'assignmentStatus']) {
  show('field ' + k, s.indexOf(k), 150, 400);
}
