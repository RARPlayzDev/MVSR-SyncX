/* TEMP: extract endpoint-ish strings and route paths from a JS bundle */
import fs from 'node:fs';
const file = process.argv[2];
const c = fs.readFileSync(file, 'utf8');
const routes = new Set([...c.matchAll(/path:\s*"([^"]{1,90})"/g)].map(m => m[1]));
console.log('### route paths (' + routes.size + '):');
console.log([...routes].sort().join('\n'));
const eps = new Set();
for (const m of c.matchAll(/"(my[a-z-]{0,4}-[a-z][a-z0-9-]{2,70}|[a-z][a-z0-9-]*-my[a-z0-9-]*|[a-z0-9-]*(?:assess|course|subject|content|classroom)[a-z0-9-/]*)"/gi)) {
  const s = m[1];
  if (s.length > 4 && s.length < 80) eps.add(s);
}
console.log('### endpoint-ish (' + eps.size + '):');
console.log([...eps].sort().join('\n'));
