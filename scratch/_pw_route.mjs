/* TEMP: Playwright network capture of the real learning-management URL (no login) */
import { createRequire } from 'node:module';
const req = createRequire('D:/Kaarthi/Dev Space/Winou/Backup Latest/mvsr-app/package.json');
const { chromium } = req('playwright');

const URL_ = 'https://mvsr.campx.in/mvsr/student-workspace/learning-management/5793/courses?classroomId=122';
const b = await chromium.launch({ headless: true });
const ctx = await b.newContext();
const page = await ctx.newPage();
const log = [];
page.on('request', r => {
  const t = r.resourceType();
  if (['script', 'xhr', 'fetch', 'document'].includes(t)) log.push(`${t.toUpperCase().padEnd(7)} ${r.method()} ${r.url()}`);
});
page.on('response', async r => {
  const req_ = r.request();
  const t = req_.resourceType();
  if (['xhr', 'fetch', 'document'].includes(t)) log.push(`  → ${r.status()} ${r.url()}`);
});
page.on('console', m => { if (m.type() === 'error') log.push(`CONSOLE-ERR ${m.text().slice(0, 300)}`); });
page.on('pageerror', e => log.push(`PAGEERR ${String(e).slice(0, 300)}`));

await page.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(e => log.push('GOTO ' + e.message));
await page.waitForTimeout(12000);
log.push('FINAL URL: ' + page.url());
console.log(log.join('\n'));
await b.close();
