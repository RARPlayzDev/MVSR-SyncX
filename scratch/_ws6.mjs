/* TEMP: route table + student submit + uploadUrl usages → scratch/_findings2.txt */
import fs from 'node:fs';
import path from 'node:path';
const read = f => fs.readFileSync(path.join('scratch', f), 'utf8');
const L = []; const log = (...a) => L.push(a.join(' '));

// 1. route tree of the student-workspace expose
const expose = '_mf_ums___federation_expose_student_workspace.12c9eda2.js';
if (fs.existsSync(path.join('scratch', expose))) {
  const s = read(expose);
  log('=== expose size', s.length, '===');
  const paths = new Set();
  for (const m of s.matchAll(/path\s*:\s*([A-Za-z_$][\w$]*|"[^"]{1,80}"|'[^']{1,80}'|`[^`]{1,80}`)/g)) paths.add(m[0]);
  log('--- path: entries ---'); [...paths].forEach(p => log('  ', p));
  // lazy component imports reveal page modules
  log('--- import() chunk names ---');
  const im = new Set();
  for (const m of s.matchAll(/import\(["']([^"']{1,120})["']\)/g)) im.add(m[1]);
  [...im].forEach(p => log('  ', p));
} else log('EXPOSE MISSING:', expose, fs.readdirSync('scratch').filter(f => /expose_student/.test(f)));

// 2. uploadUrl usages across ums chunks (student submit uses UploadFileDialog)
log('\n=== uploadUrl usages ===');
for (const f of fs.readdirSync('scratch')) {
  if (!/^_mf_ums_.*\.js$/.test(f)) continue;
  const s = read(f);
  if (!/uploadUrl\s*:/.test(s)) continue;
  let i = 0;
  for (const m of s.matchAll(/uploadUrl\s*:\s*[^,}]{1,240}/g)) {
    if (i++ >= 4) break;
    log('  ', f, '::', m[0]);
  }
}

// 3. every method call whose path mentions submission/assignment (with body hint)
log('\n=== assignment-related method calls ===');
for (const f of ['_mf_ums_8206.38fcc272.js', '_mf_ums_373.00b7ee24.js', '_mf_ums_9068.1aca8658.js', '_mf_ums_8278.08ada37a.js']) {
  let s; try { s = read(f); } catch { continue; }
  log('\n--', f);
  const re = /\.(get|post|put|patch|delete)\(\s*(["'`])([^"'`]{0,200})\2([^)]{0,260})/g;
  for (const m of s.matchAll(re)) {
    if (!/assign|submission|submit|content|handout|my-courses/i.test(m[3] + m[4])) continue;
    log(`   ${m[1].toUpperCase()} ${m[3]}`);
    if (m[4] && m[4].trim() && m[4].trim() !== ')') log('        args:', m[4].slice(0, 240).replace(/\s+/g, ' '));
  }
}

// 4. my-courses / handouts context (student courses tab)
for (const [label, file, re] of [
  ['my-courses', '_mf_ums_9068.1aca8658.js', /my-courses/g],
  ['handouts list', '_mf_ums_9068.1aca8658.js', /["'`]\/handouts/g],
  ['course-content', '_mf_ums_9068.1aca8658.js', /course-content|topic-contents/g]
]) {
  const s = read(file);
  log(`\n=== ${label} context ===`);
  let i = 0;
  for (const m of s.matchAll(re)) {
    if (i++ >= 4) break;
    log('   …' + s.slice(Math.max(0, m.index - 300), m.index + 500).replace(/\s+/g, ' ') + '…');
  }
}
fs.writeFileSync('scratch/_findings2.txt', L.join('\n'));
console.log('written', fs.statSync('scratch/_findings2.txt').size, 'bytes');
