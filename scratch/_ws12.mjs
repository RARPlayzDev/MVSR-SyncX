/* TEMP: find StudentMicrofrontend registration/entry URL */
import fs from 'node:fs';
import path from 'node:path';

const files = fs.readdirSync('scratch').filter(f => /\.(js|mjs|json)$/.test(f)).map(f => 'scratch/' + f);
let hits = 0;
for (const f of files) {
  let s; try { s = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (!s.includes('StudentMicrofrontend')) continue;
  hits++;
  console.log('\n##', f, s.length);
  let i = 0;
  for (const m of s.matchAll(/StudentMicrofrontend/g)) {
    if (i++ >= 4) break;
    console.log('   …' + s.slice(Math.max(0, m.index - 320), m.index + 520).replace(/\s+/g, ' ') + '…');
  }
}
console.log('\nfiles with hit:', hits);

// also: any remote entry registration pattern with URLs
for (const f of ['scratch/_shell_index.2618c372.js', 'scratch/_shell_62509.4a2e7579.js', 'scratch/_shellA_41886.7f38f4e2.js', 'scratch/_shell_42692.dfd0099d.js', 'scratch/_shell_37458.4750278f.js']) {
  if (!fs.existsSync(f)) continue;
  const s = fs.readFileSync(f, 'utf8');
  const re = /["'`](https?:\/\/[^"'`\s]{5,140}(?:remoteEntry|mf-manifest)[^"'`\s]{0,60}|\/[a-z0-9\-]{2,40}\/remoteEntry\.js)["'`]/g;
  const set = new Set();
  for (const m of s.matchAll(re)) set.add(m[1]);
  if (set.size) console.log('\nremote entries in', path.basename(f), [...set]);
}
