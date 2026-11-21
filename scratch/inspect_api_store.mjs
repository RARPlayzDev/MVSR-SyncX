import fs from 'fs';

const content = fs.readFileSync('mvsr-sync-campx/scratch/_mf_ums_8278.08ada37a.js', 'utf8');
const regex = /(?:get|post|fetch)[a-zA-Z0-9_]*:\s*async\s*[^}]*?axios\.(?:get|post)\(["'`]([^"'`]+)["'`]/g;
let match;
while ((match = regex.exec(content)) !== null) {
  if (match[1].includes('calendar') || match[1].includes('holiday') || match[1].includes('exam') || match[1].includes('event') || match[1].includes('internal')) {
    console.log(match[0]);
  }
}
