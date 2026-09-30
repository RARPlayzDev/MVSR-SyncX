/* TEMP: module 33519 (axios base) + tests/assessments API + courses-tab endpoints */
import fs from 'node:fs';
const dir = 'scratch/_smfe';
const files = fs.readdirSync(dir);

// 1. module 33519 definition (any format)
for (const f of files) {
  const s = fs.readFileSync(dir + '/' + f, 'utf8');
  const m = s.match(/33519\s*:\s*(?:function|\()/);
  if (m) {
    console.log('== 33519 in', f, '@', m.index);
    console.log(s.slice(m.index, m.index + 3500).replace(/\s+/g, ' '));
    break;
  }
}

// 2. qg export (fetchTests) — find its impl: search 'qg:()=>' refs
for (const f of files) {
  const s = fs.readFileSync(dir + '/' + f, 'utf8');
  if (/qg:\s*\(\)=>/.test(s)) {
    const i = s.search(/qg:\s*\(\)=>/);
    console.log('\n== qg impl in', f);
    // print surrounding module
    const start = s.lastIndexOf('function(', i - 400) ;
    console.log(s.slice(Math.max(0, i - 1500), i + 300).replace(/\s+/g, ' '));
    break;
  }
}

// 3. tests-related API paths across _smfe
const seen = new Set();
for (const f of files) {
  const s = fs.readFileSync(dir + '/' + f, 'utf8');
  for (const m of s.matchAll(/\.(?:get|post)\(\s*(?:`|["'])([^"'`]{2,160}tests[^"'`]*)["'`]/gi)) seen.add(m[1]);
}
console.log('\n== tests paths:', [...seen]);
