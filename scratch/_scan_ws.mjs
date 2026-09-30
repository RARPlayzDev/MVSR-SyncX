/* TEMP: locate the /mvsr/student-workspace app + its API calls */
import fs from 'node:fs';
import path from 'node:path';

const URL_ = 'https://mvsr.campx.in/mvsr/student-workspace/learning-management/5793/courses?classroomId=122';

// 1. raw HTML shell → script tags
const html = await (await fetch(URL_)).text();
console.log('=== SHELL SCRIPTS ===');
for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) console.log(' ', m[1]);
for (const m of html.matchAll(/<link[^>]*href="([^"]+)"/g)) console.log('  link', m[1]);

// 2. manifests for the /mvsr/ app and siblings
for (const base of ['mvsr', 'ums', 'student-workspace']) {
  const r = await fetch(`https://mvsr.campx.in/${base}/mf-manifest.json`);
  console.log(`=== manifest /${base}/ → ${r.status}`);
  if (r.ok) {
    const j = await r.json();
    fs.writeFileSync(`scratch/_mf_${base}.json`, JSON.stringify(j));
    console.log('  name:', j.name, '| remotes:', JSON.stringify(j.remotes?.map(x => x.entry || x.name) || []));
    console.log('  exposes:', (j.exposes || []).map(e => e.name).join(', '));
  }
}

// 3. scan local chunk caches for the workspace routes + API verbs
const dirs = ['scratch', '.freebuff/campxjs'];
const kw = /student-workspace|submit-assignment|assignments\/submit|upload-attachment|classroom-subjects\/\d/i;
const seen = new Set();
for (const dir of dirs) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!/\.(js|json|mjs)$/.test(f)) continue;
    const p = path.join(dir, f);
    let s;
    try { s = fs.readFileSync(p, 'utf8'); } catch { continue; }
    if (!kw.test(s)) continue;
    const size = s.length;
    const key = f;
    if (seen.has(key)) continue;
    seen.add(key);
    const hits = [...s.matchAll(new RegExp(kw.source, 'gi'))].length;
    console.log(`\n### ${p} (${size} bytes, ${hits} hits)`);
    // print snippets around each unique-ish match
    let n = 0;
    for (const m of s.matchAll(new RegExp(kw.source, 'gi'))) {
      if (n++ >= 8) break;
      console.log('   …' + s.slice(Math.max(0, m.index - 140), m.index + 180).replace(/\n/g, ' ') + '…');
    }
  }
}
