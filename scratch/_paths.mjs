/* TEMP: extract endpoint-like strings from CampX bundles */
import fs from 'node:fs';

const files = process.argv.slice(2);
for (const f of files) {
  const c = fs.readFileSync(f, 'utf8');
  const set = new Set();
  for (const m of c.matchAll(/"(\/[a-z0-9][a-z0-9/_-]{3,70})"/g)) {
    const s = m[1];
    if (/api|student|auth|lms|course|learn|assess|enroll|workspace|content|asset|module/i.test(s)) set.add(s);
  }
  console.log('#####', f);
  console.log([...set].sort().join('\n'));
}
