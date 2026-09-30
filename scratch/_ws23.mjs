/* TEMP: read 73241 (LM list API) + grep my-courses/classroom-subjects/classroomId usage */
import fs from 'node:fs';
const dir = 'scratch/_smfe';

console.log('===== 73241 (full) =====');
console.log(fs.readFileSync(dir + '/static_js_async_73241.bcc544b0.js', 'utf8').replace(/\s+/g, ' '));

console.log('\n===== grep across _smfe =====');
for (const f of fs.readdirSync(dir)) {
  const s = fs.readFileSync(dir + '/' + f, 'utf8');
  for (const re of [/my-courses/g, /classroom-subjects/g, /classroomId/g]) {
    let i = 0;
    for (const m of s.matchAll(re)) {
      if (i++ >= 3) break;
      console.log('\n##', f, '|', re.source);
      console.log('  …' + s.slice(Math.max(0, m.index - 250), m.index + 350).replace(/\s+/g, ' ') + '…');
    }
  }
}
