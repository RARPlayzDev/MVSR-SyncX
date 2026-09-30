/* TEMP: pinpoint learning-management route table + assignment submit contract → _findings3.txt */
import fs from 'node:fs';
import path from 'node:path';
const L = []; const log = (...a) => L.push(a.join(' '));

const roots = ['scratch', '.freebuff/campxjs'];
const files = [];
for (const d of roots) if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (/\.(js|mjs|json)$/.test(f)) files.push(path.join(d, f));

log('=== files containing "learning-management" ===');
const hitLM = [];
for (const f of files) {
  let s; try { s = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (s.includes('learning-management')) { hitLM.push([f, s]); log('  ', f, s.length); }
}

log('\n=== snippets ===');
for (const [f, s] of hitLM) {
  log('\n##', f);
  let i = 0;
  for (const m of s.matchAll(/learning-management/g)) {
    if (i++ >= 5) break;
    log('   …' + s.slice(Math.max(0, m.index - 250), m.index + 600).replace(/\s+/g, ' ') + '…');
  }
}

// assignment submission contract: literals + method-call bodies
log('\n\n=== assignments submission contract ===');
for (const f of files) {
  let s; try { s = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (!/assignments/.test(s)) continue;
  const re = /\.(get|post|put|patch|delete)\(\s*(["'`])([^"'`]{0,180}assignment[^"'`]{0,180})\2([^)]{0,300})/gi;
  let i = 0, printed = false;
  for (const m of s.matchAll(re)) {
    if (i++ >= 5) break;
    if (!printed) { log('\n##', f); printed = true; }
    log(`   ${m[1].toUpperCase()} ${m[3]}`);
    const args = (m[4] || '').replace(/\s+/g, ' ').trim();
    if (args && args !== ')') log('      args:', args.slice(0, 300));
  }
}
fs.writeFileSync('scratch/_findings3.txt', L.join('\n'));
console.log('written', fs.statSync('scratch/_findings3.txt').size, 'bytes');
