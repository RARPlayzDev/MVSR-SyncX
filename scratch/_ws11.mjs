/* TEMP: resolve StudentMicrofrontend remote + pull its mfRoutes chunks */
import fs from 'node:fs';
import path from 'node:path';

const shellFiles = fs.readdirSync('scratch').filter(f => /^_shell(_A_|_)/.test(f)).map(f => 'scratch/' + f);
console.log('shell files:', shellFiles.length);

// 1. remote registration → entry URL
for (const f of shellFiles) {
  const s = fs.readFileSync(f, 'utf8');
  if (!/StudentMicrofrontend/.test(s)) continue;
  console.log('\n##', f, s.length);
  let i = 0;
  for (const m of s.matchAll(/StudentMicrofrontend/g)) {
    if (i++ >= 5) break;
    console.log('   …' + s.slice(Math.max(0, m.index - 350), m.index + 550).replace(/\s+/g, ' ') + '…');
  }
}

// 2. full learning-management route block
{
  const s = fs.readFileSync('scratch/_shellA_41886.7f38f4e2.js', 'utf8');
  const m = s.match(/path:"learning-management\/:subjectId\/\*"/);
  if (m) console.log('\n=== LM route block ===\n' + s.slice(m.index - 100, m.index + 1600).replace(/\s+/g, ' '));
}
