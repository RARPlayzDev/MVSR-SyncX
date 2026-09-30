/* TEMP: locate apiPath interceptor + module 33519 (flexible pattern) */
import fs from 'node:fs';
const dirs = ['scratch/_smfe', 'scratch/_smfe_shared'];
outer: for (const d of dirs) {
  for (const f of fs.readdirSync(d)) {
    const c = fs.readFileSync(d + '/' + f, 'utf8');
    const m = c.match(/33519\s*[:=(]/);
    if (m && /33519\s*:\s*(?:function|\()|33519\s*\(/.test(c)) {
      const i = c.search(/33519\s*:\s*(?:function|\()|33519\s*\(/);
      console.log('== 33519 in', f, '@', i);
      console.log(c.slice(i, i + 4500).replace(/\s+/g, ' '));
      break outer;
    }
  }
}
// apiPath / baseURL interceptor in shared utils
for (const d of dirs) {
  for (const f of fs.readdirSync(d)) {
    const c = fs.readFileSync(d + '/' + f, 'utf8');
    if (c.includes('apiPath')) {
      console.log('\n== apiPath in', f);
      let i = 0;
      for (const mm of c.matchAll(/apiPath/g)) {
        if (i++ >= 5) break;
        console.log('  …' + c.slice(Math.max(0, mm.index - 350), mm.index + 450).replace(/\s+/g, ' ') + '…');
      }
    }
  }
}
