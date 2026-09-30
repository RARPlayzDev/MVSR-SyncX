import fs from 'node:fs';
// 1. api/lib -> api/_lib  (Vercel ignores _-prefixed paths when counting functions)
if (fs.existsSync('api/_lib')) { console.log('api/_lib already exists'); }
else { fs.renameSync('api/lib', 'api/_lib'); console.log('renamed api/lib -> api/_lib'); }
// 2. rewrite imports (utf8 round-trip, byte-safe for the rest of each file)
let touched = 0;
for (const dir of ['api', 'scratch']) {
  for (const f of fs.readdirSync(dir)) {
    if (!/\.(js|mjs|cjs)$/.test(f)) continue;
    const p = `${dir}/${f}`;
    const src = fs.readFileSync(p, 'utf8');
    const out = src
      .replace(/(['"])(\.\/)?lib\/campx\.js\1/g, (m, q, dot) => `${q}${dot || ''}_lib/campx.js${q}`)
      .replace(/(['"])(\.\.\/api\/)lib\/campx\.js\1/g, (m, q, pre) => `${q}${pre}_lib/campx.js${q}`);
    if (out !== src) { fs.writeFileSync(p, out, 'utf8'); touched++; console.log('updated', p); }
  }
}
console.log('files updated:', touched);
