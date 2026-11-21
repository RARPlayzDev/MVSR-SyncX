import fs from 'fs';

const files = fs.readdirSync('mvsr-sync-campx/scratch');
for (const f of files) {
  if (!f.endsWith('.js')) continue;
  const content = fs.readFileSync('mvsr-sync-campx/scratch/' + f, 'utf8');
  if (content.includes('academics-events-by-academic-year') || content.includes('academic-calendar/timeline')) {
    console.log(`\n=== Found in ${f} ===`);
    const idx = content.indexOf('academics-events-by-academic-year');
    if (idx !== -1) {
      console.log(content.slice(Math.max(0, idx - 200), idx + 300));
    }
  }
}
