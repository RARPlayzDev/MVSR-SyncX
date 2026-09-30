/* TEMP: locate remote-name→URL registry (registerRemotes/loadRemote/entries) in shell */
import fs from 'node:fs';

const files = fs.readdirSync('scratch').filter(f => /^_shell.*\.js$/.test(f)).map(f => 'scratch/' + f);
const pats = [/registerRemotes/g, /loadRemote/g, /["'`]UmsWeb["'`]/g, /\/ums\/mf-manifest/g, /remotes\s*:\s*\{/g, /getRemoteEntry/g, /remoteUrls|remoteConfig|mfConfig|__MF_/g];
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  for (const re of pats) {
    re.lastIndex = 0;
    let i = 0;
    for (const m of s.matchAll(re)) {
      if (i++ >= 3) break;
      console.log('\n##', f.slice(9), re.source.slice(0, 40));
      console.log('   …' + s.slice(Math.max(0, m.index - 250), m.index + 450).replace(/\s+/g, ' ') + '…');
    }
  }
}
