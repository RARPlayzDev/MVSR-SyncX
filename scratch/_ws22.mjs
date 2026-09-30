/* TEMP: axios base config + API lists from other LM sync chunks */
import fs from 'node:fs';

const dir = 'scratch/_smfe';
const files = fs.readdirSync(dir);

// 1. find module 33519 definition (axios instance used by LM pages)
for (const f of files) {
  const s = fs.readFileSync(dir + '/' + f, 'utf8');
  const i = s.search(/33519[:=]function/);
  if (i >= 0) {
    console.log('== module 33519 in', f);
    console.log(s.slice(i, i + 2500).replace(/\s+/g, ' '));
    break;
  }
}

// 2. API lists from other sync/nearby chunks
const targets = files.filter(f => /61296|99595|38904|73241|61296|904|99595/.test(f));
console.log('\n== target files:', targets);
const apiRe = /\.(?:get|post|put|delete|patch)\(\s*(?:`|["'])([^"'`]{2,200})["'`]/g;
for (const f of new Set([...targets, 'static_js_async_73241.bcc544b0.js', 'static_js_async_38904.45beedc5.js', 'static_js_async_61296.836ac8d0.js', 'static_js_async_99595.af05394d.js'])) {
  if (!fs.existsSync(dir + '/' + f)) continue;
  const s = fs.readFileSync(dir + '/' + f, 'utf8');
  const seen = new Set();
  for (const m of s.matchAll(apiRe)) if (!seen.has(m[1])) seen.add(m[1]);
  console.log('\n==', f, s.length, '→', seen.size, 'paths');
  console.log([...seen].join('\n'));
}
