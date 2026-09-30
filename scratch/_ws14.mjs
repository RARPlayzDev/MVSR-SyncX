/* TEMP: collect remote entry URLs + registration calls from shell */
import fs from 'node:fs';

const files = fs.readdirSync('scratch').filter(f => /^_shell.*\.js$/.test(f)).map(f => 'scratch/' + f);
const urls = new Set();
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/["'`](?:https?:\/\/[a-z0-9.\-]+)?\/[a-z0-9\-]{1,40}\/(?:mf-manifest\.json|remoteEntry[^"'`\s]{0,30})["'`]/g)) urls.add(m[0]);
  for (const m of s.matchAll(/registerRemotes\(\[/g)) {
    console.log('registerRemotes in', f, '@', m.index, '::', s.slice(m.index, m.index + 700).replace(/\s+/g, ' '));
  }
  for (const m of s.matchAll(/name:\s*"(?:UmsWeb|StudentMicrofrontend|LmsWeb)"/g)) {
    console.log('NAME-CFG in', f, '::', s.slice(Math.max(0, m.index - 200), m.index + 400).replace(/\s+/g, ' '));
  }
}
console.log('\nentry URLs found:', [...urls]);
