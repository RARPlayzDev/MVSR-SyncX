/* TEMP: extract assignment/upload/content contracts → scratch/_findings.txt */
import fs from 'node:fs';
import path from 'node:path';

const all = fs.readdirSync('scratch').filter(f => /^_mf_ums_.*\.js$/.test(f));
const read = f => fs.readFileSync(path.join('scratch', f), 'utf8');
const L = [];
const log = (...a) => L.push(a.join(' '));

// A. every quoted path literal containing assignment/content/upload/material (student-side verbs)
const lit = /["'`](\/[^"'`\s]{1,180}(?:assignment|assignments|submission|content|contents|material|materials|handout|resource|upload|attachment|attachments|notes|lecture|course-content)[^"'`\s]{0,180})["'`]/gi;
const found = new Map();
for (const f of all) {
  const s = read(f);
  for (const m of s.matchAll(lit)) {
    const v = m[1];
    if (!found.has(v)) found.set(v, new Set());
    found.get(v).add(f);
  }
}
log('=== A. path literals (assignment/content/upload family) ===');
for (const [v, fs_] of [...found].sort()) log(' ', v.padEnd(110), '←', [...fs_].slice(0, 3).join(', '));

// B. upload component: how uploadUrl is POSTed
log('\n=== B. upload component ===');
for (const f of all) {
  const s = read(f);
  if (!/uploadUrl/.test(s)) continue;
  const hasPost = /\.post\(\s*(?:e\.|t\.|n\.|s\.|r\.|a\.|i\.|o\.|l\.)?(?:uploadUrl|url)/.test(s) || /FormData/.test(s);
  if (!hasPost) continue;
  log('\n--', f, `(${s.length} bytes)`);
  let i = 0;
  for (const m of s.matchAll(/FormData|append\([^)]{0,80}\)|uploadUrl[^,;]{0,120}|UploadFileDialog/g)) {
    if (i++ >= 12) break;
    log('   …' + s.slice(Math.max(0, m.index - 240), m.index + 420).replace(/\s+/g, ' ') + '…');
  }
}

// C. student assignment flows in 8206 (the assessment/assignment chunk)
log('\n=== C. chunk 8206 quoted literals ===');
{
  const s = read('_mf_ums_8206.38fcc272.js');
  const set = new Set();
  for (const m of s.matchAll(/["'`]([^"'`]{0,40}(?:ssignment|ubmission|pload|ttachment)[^"'`]{0,60})["'`]/g)) set.add(m[1]);
  for (const v of [...set].sort()) log('  ', v);
}

// D. what the student 'courses' tab (learning-management) fetches — chunk 9068 quoted literals
log('\n=== D. chunk 9068 quoted literals (paths only) ===');
{
  const s = read('_mf_ums_9068.1aca8658.js');
  const set = new Set();
  for (const m of s.matchAll(/["'`](\/[^"'`\s]{1,160})["'`]/g)) {
    if (/^[a-z]/i.test(m[1]) && !/^\//.test(m[1])) continue;
    set.add(m[1]);
  }
  for (const v of [...set].sort()) log('  ', v);
  // route/tab names near learning-management
  log('\n--- 9068 route-ish strings ---');
  const r = new Set();
  for (const m of s.matchAll(/["'`]([a-z-]{3,30}(?:\/[a-z-]{3,30}){0,3})["'`]/gi)) {
    if (/courses|assignment|content|material|progress|attendance|assessment|note|resource|submis/i.test(m[1])) r.add(m[1]);
  }
  for (const v of [...r].sort()) log('  ', v);
}

fs.writeFileSync('scratch/_findings.txt', L.join('\n'));
console.log('written scratch/_findings.txt', fs.statSync('scratch/_findings.txt').size, 'bytes');
