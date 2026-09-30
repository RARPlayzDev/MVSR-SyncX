/* TEMP: deep-dive assignment submission, upload component, routes, axios base */
import fs from 'node:fs';
import path from 'node:path';

const all = fs.readdirSync('scratch').filter(f => /^_mf_ums_.*\.js$/.test(f));
const read = f => fs.readFileSync(path.join('scratch', f), 'utf8');

const show = (label, file, re, n = 6, before = 200, after = 420) => {
  let s; try { s = read(file); } catch { console.log('missing', file); return; }
  console.log(`\n######## ${label} (${file})`);
  let i = 0;
  for (const m of s.matchAll(new RegExp(re.source, 'g'))) {
    if (i++ >= n) break;
    console.log('  …' + s.slice(Math.max(0, m.index - before), m.index + after).replace(/\s+/g, ' ') + '…');
  }
  if (!i) console.log('  (no match)');
};

// 1. assignment submission (student side)
show('assignment submit', '_mf_ums_8206.38fcc272.js', /square\/assignments\/submission|assignments\/\$\{|assignment-submission/i, 8);
show('assignment list (student)', '_mf_ums_8206.38fcc272.js', /square\/assignments/gi, 6);

// 2. the shared UploadFileDialog / uploadUrl component implementation
for (const f of all) {
  const s = read(f);
  if (/uploadUrl\s*[:=]/.test(s) && /FormData|append\(/.test(s) && /uploadUrl/.test(s)) {
    const mIdx = s.search(/class\s+\w+|UploadFileDialog|function\s+\w*Upload/i);
    console.log('\n######## upload component candidate:', f, 'size', s.length);
    // find where uploadUrl is consumed: .uploadUrl usage
    let i = 0;
    for (const m of s.matchAll(/uploadUrl[^,;)]{0,160}|\.post\(uploadUrl[^)]{0,200}|FormData/g)) {
      if (i++ >= 10) break;
      console.log('  …' + s.slice(Math.max(0, m.index - 200), m.index + 380).replace(/\s+/g, ' ') + '…');
    }
    break;
  }
}

// 3. generic attachment upload endpoints (file → attachment id)
console.log('\n=== attachment/upload endpoints across ums chunks ===');
const up = new Set();
for (const f of all) {
  const s = read(f);
  for (const m of s.matchAll(/(?:post|put)\(\s*(["'`])([^"'`]*(?:upload|attachment|attachments|files)[^"'`]*)\1/gi)) up.add(`${m[2]}   ← ${f}`);
}
console.log([...up].sort().join('\n'));

// 4. learning-management route literals
console.log('\n=== learning-management route literals ===');
for (const f of all) {
  const s = read(f);
  const rs = [...s.matchAll(/["'`]([^"'`]*learning-management[^"'`]*)["'`]/g)].map(m => m[1]);
  if (rs.length) console.log(f, JSON.stringify([...new Set(rs)]));
}

// 5. axios base URL for student-workspace
console.log('\n=== axios base config ===');
for (const f of ['_mf_ums_5253.23dc1463.js', '_mf_ums_lib-axios.ad59581d.js']) {
  try {
    const s = read(f);
    let i = 0;
    for (const m of s.matchAll(/baseURL[^,;}]{0,200}|student-api[^"'`]{0,120}/g)) {
      if (i++ >= 8) break;
      console.log(f, '…' + s.slice(Math.max(0, m.index - 160), m.index + 260).replace(/\s+/g, ' ') + '…');
    }
  } catch (e) { console.log('skip', f); }
}
