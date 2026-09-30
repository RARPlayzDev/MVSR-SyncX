/* TEMP: fetch student-workspace sync assets + grep LMS remote for routes/assignments */
import fs from 'node:fs';
import path from 'node:path';

const mf = JSON.parse(fs.readFileSync('scratch/_mf_ums.json', 'utf8'));
const sw = (mf.exposes || []).find(e => e.name === 'student-workspace');
const files = [];
const collect = a => (Array.isArray(a) ? a.forEach(collect) : typeof a === 'string' && a.endsWith('.js') && files.push(a.replace(/^\.\//, '')));
collect(sw.assets?.js?.sync); collect(sw.assets?.js?.async);
console.log('student-workspace sync assets:'); files.forEach(f => console.log('  ', f));

const have = [];
for (const f of files) {
  const local = 'scratch/_mf_ums_' + path.basename(f);
  if (!fs.existsSync(local)) {
    const r = await fetch(`https://mvsr.campx.in/ums/${f}`);
    if (r.ok) fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()));
    else console.log('MISS', f, r.status);
  }
  if (fs.existsSync(local)) have.push(local);
}

// add LMS remote files we already have
const lms = fs.readdirSync('scratch').filter(f => /^_lms.*\.js$/.test(f)).map(f => 'scratch/' + f);
const targets = [...have, ...lms];
console.log('\nscanning', targets.length, 'files');

for (const f of targets) {
  const s = fs.readFileSync(f, 'utf8');
  const kw = /learning-management|submission|assignment|upload|\/handouts|my-courses/;
  if (!kw.test(s)) { console.log('  (no kw)', path.basename(f), s.length); continue; }
  console.log('\n##', path.basename(f), s.length, 'bytes');
  for (const re of [/learning-management/g, /\.post\(\s*["'`][^"'`]{0,160}/g, /["'`]\/[^"'`\s]{0,160}(?:submission|assignment|upload)[^"'`\s]{0,120}["'`]/g, /path\s*:\s*["'][^"']{1,80}["']/g]) {
    let i = 0;
    for (const m of s.matchAll(re)) {
      if (i++ >= 6) break;
      console.log('   ⤷', s.slice(Math.max(0, m.index - 220), m.index + 380).replace(/\s+/g, ' '));
    }
  }
}
