// Extract LM-list flow: /subjects + /semesters usage and field names; courseId source
import fs from 'node:fs';
const f = 'scratch/_smfe/static_js_async_73241.bcc544b0.js';
const s = fs.readFileSync(f, 'utf8');
const show = (label, idx, span = 700) => {
  if (idx < 0) { console.log('MISS:', label); return; }
  console.log('\n=== ' + label + ' @' + idx + ' ===\n' + s.slice(Math.max(0, idx - 200), idx + span));
};
for (const k of ['/subjects?', '/semesters?', 'courseId']) {
  let i = 0, n = 0;
  while ((i = s.indexOf(k, i)) >= 0 && n < 4) { show(k + '#' + n, i); i += k.length; n++; }
}
// field names used when rendering subject rows
for (const k of ['subjectName', 'facultyName', 'classroomId', 'semNo']) {
  const i = s.indexOf(k);
  show('field ' + k, i, 300);
}

