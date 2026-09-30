/* TEMP: extract API path literals + routes from UmsWeb student-workspace chunks */
import fs from 'node:fs';
import path from 'node:path';

const files = process.argv.slice(2).length ? process.argv.slice(2)
  : fs.readdirSync('scratch').filter(f => /^_mf_ums_.*\.js$/.test(f));

const apiRe = /\.(get|post|put|patch|delete)\(\s*(["'`])([^"'`]{2,220})\2/g;
const relRe = /["'`](\/(?:student-api|square|classrooms|assessments|assignments|contents|courses|subjects|uploads?|submissions?|lms|learning|material|resources|files)[a-zA-Z0-9\-_/.{}?=&${}]*?)["'`]/g;

const out = new Map(); // path -> file
for (const f of files) {
  const p = path.join('scratch', f);
  let s;
  try { s = fs.readFileSync(p, 'utf8'); } catch { continue; }
  for (const m of s.matchAll(apiRe)) {
    const v = m[3];
    if (!/^["'`]?\/|^[a-z-]+-api\//i.test(v) && !/^\//.test(v)) continue;
    const key = `${m[1].toUpperCase()} ${v}`;
    if (!out.has(key)) out.set(key, f);
  }
}

const interesting = [...out].filter(([k]) => /assign|submi|upload|content|course|material|resource|subject|classroom|assessment|file|attach|note|document|lecture|progress/i.test(k));
console.log('=== interesting API calls ===');
for (const [k, f] of interesting.sort()) console.log(k.padEnd(120), '←', f);

console.log('\n=== ALL unique method+path count:', out.size, '===');
const routes = [...out].filter(([k]) => /student-workspace|route|:id|:subjectId/i.test(k));
console.log(routes);

// route table: find literal route strings in mfRoutes / student-workspace exposes
console.log('\n=== route strings ===');
for (const f of fs.readdirSync('scratch')) {
  if (!/_mf_ums_(mfRoutes|student_workspace|__federation_expose_student)/i.test(f) &&
      !/^_mf_ums___federation_expose_student_workspace/.test(f)) continue;
  const s = fs.readFileSync(path.join('scratch', f), 'utf8');
  const rs = [...s.matchAll(/["'`](learning-management[^"'`]{0,120}|student-workspace\/[^"'`]{0,120})["'`]/g)].map(m => m[1]);
  console.log(f, [...new Set(rs)]);
}
