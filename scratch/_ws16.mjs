/* TEMP: hunt remote registry mechanism */
import fs from 'node:fs';

const files = [
  ...fs.readdirSync('scratch').filter(f => /^_shell.*\.js$/.test(f)).map(f => 'scratch/' + f),
  'D:/Kaarthi/Dev Space/Winou/.freebuff/campxjs2/62509.4a2e7579.js',
  'D:/Kaarthi/Dev Space/Winou/.freebuff/campxjs2/42692.dfd0099d.js',
  'D:/Kaarthi/Dev Space/Winou/.freebuff/campxjs2/37458.4750278f.js',
];
const pats = [/registerRemote\s*\(/g, /addRemote|setRemote|remoteMap|entryUrl/g, /import\(\s*["'`][^)"'`]{3,120}["'`]\s*\)/g, /\.concat\(\s*["'`]\/(?:mf-manifest|remoteEntry)[^)]{0,60}/g, /["'`]\/(?:mf-manifest|remoteEntry)[^"'`]{0,40}["'`]/g, /UmsWeb/g];
for (const f of files) {
  if (!fs.existsSync(f)) { console.log('missing', f); continue; }
  const s = fs.readFileSync(f, 'utf8');
  for (const re of pats) {
    re.lastIndex = 0;
    let i = 0;
    for (const m of s.matchAll(re)) {
      if (i++ >= 3) break;
      const nm = f.replace(/^.*[\\/]/, '');
      // skip obvious runtime internals for UmsWeb pattern unless interesting
      console.log('\n##', nm, '|', re.source.slice(0, 50));
      console.log('   …' + s.slice(Math.max(0, m.index - 250), m.index + 400).replace(/\s+/g, ' ') + '…');
    }
  }
}
