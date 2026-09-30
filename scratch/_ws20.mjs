/* TEMP: extract API calls, upload + submission contracts from StudentMicrofrontend chunks */
import fs from 'node:fs';

const dir = 'scratch/_smfe';
const out = fs.createWriteStream('scratch/_smfe_findings.txt');
const files = fs.readdirSync(dir);
const apiRe = /\.(?:get|post|put|delete|patch)\(\s*(?:`|["'])([^"'`]{2,200})["'`]/g;
const upRe = /uploadUrl|FormData|multipart|presigned|signed-?url/gi;
const subRe = /submission|submitAssignment|assignment-submission|square\/assignments/gi;

for (const f of files) {
  const s = fs.readFileSync(dir + '/' + f, 'utf8');
  const api = new Set();
  for (const m of s.matchAll(apiRe)) {
    const p = m[1];
    if (/^https?:/.test(p) && !/api|campx/.test(p)) continue;
    if (/\.(png|jpg|svg|css|woff)/.test(p)) continue;
    api.add(p);
  }
  const up = [...s.matchAll(upRe)];
  const sub = [...s.matchAll(subRe)];
  if (api.size || up.length || sub.length) {
    out.write(`\n#### ${f} (${s.length})\n`);
    if (api.size) out.write('API:\n' + [...api].map(x => '  ' + x).join('\n') + '\n');
    for (const m of up.slice(0, 8)) {
      out.write('UPLOAD …' + s.slice(Math.max(0, m.index - 350), m.index + 500).replace(/\s+/g, ' ') + '…\n');
    }
    for (const m of sub.slice(0, 8)) {
      out.write('SUBMIT …' + s.slice(Math.max(0, m.index - 350), m.index + 550).replace(/\s+/g, ' ') + '…\n');
    }
  }
}
out.end();
console.log('written');
