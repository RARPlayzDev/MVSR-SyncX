/* TEMP: download shell async chunks captured from the real page → grep learning-management */
import fs from 'node:fs';
import path from 'node:path';

const urls = `45140.d7cb0c99.js 19415.0601ca27.js 35686.cebdd55f.js 41886.7f38f4e2.js 98586.733447ea.js 57457.18c7f4b2.js 98701.23a00eb8.js 94574.1e48970a.js 81538.651d56fa.js 85004.2a5681fc.js 28197.73fc023e.js 29550.05871c94.js 81567.630ce4a7.js 44874.d93f770f.js 25698.4204e58c.js 26453.9a9007c8.js 83250.ea660d3c.js 10111.d6b96e9a.js`.split(/\s+/);

for (const f of urls) {
  const local = 'scratch/_shellA_' + f;
  if (!fs.existsSync(local)) {
    const r = await fetch('https://mvsr.campx.in/static/js/async/' + f);
    if (!r.ok) { console.log('MISS', f, r.status); continue; }
    fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()));
  }
  const s = fs.readFileSync(local, 'utf8');
  const lm = s.includes('learning-management');
  const sw = s.includes('student-workspace');
  const asg = /assignments\/submission|assignment-submission/.test(s);
  console.log(f.padEnd(22), String(s.length).padStart(9), lm ? ' ★ learning-management' : '', sw ? ' · student-workspace' : '', asg ? ' ▲ submission' : '');
  if (lm) {
    let i = 0;
    for (const m of s.matchAll(/learning-management/g)) {
      if (i++ >= 6) break;
      console.log('   …' + s.slice(Math.max(0, m.index - 300), m.index + 700).replace(/\s+/g, ' ') + '…');
    }
  }
}
