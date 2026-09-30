/* TEMP: extract app-config loader + tw() from 41886 */
import fs from 'node:fs';
const s = fs.readFileSync('scratch/_shellA_41886.7f38f4e2.js', 'utf8');
const m = s.match(/Object\.keys\(e\.remotes\)/);
if (m) {
  console.log('=== bootstrap window (2500 before) ===');
  console.log(s.slice(Math.max(0, m.index - 2500), m.index + 300).replace(/\s+/g, ' '));
}
const t = s.match(/function tw\(\)|tw=\(\)\{|tw=\(\)=>|let tw=|var tw=/);
if (t) {
  console.log('\n=== tw() ===');
  console.log(s.slice(t.index, t.index + 700).replace(/\s+/g, ' '));
}
// find fetch of config: look for "config" fetches near bootstrap
for (const re of [/fetch\(["'`][^)"'`]{2,120}["'`]\)/g, /\.get\(["'`][^)"'`]{2,120}["'`]\)/g]) {
  let i = 0;
  for (const mm of s.matchAll(re)) {
    if (i++ >= 25) break;
    const ctx = s.slice(Math.max(0, mm.index - 120), mm.index + 200).replace(/\s+/g, ' ');
    if (/config|bootstrap|app-settings|settings|remotes|manifest/i.test(ctx)) console.log('\nFETCH ::', ctx);
  }
}
