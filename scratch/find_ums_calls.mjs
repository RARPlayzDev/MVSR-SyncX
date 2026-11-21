import fs from 'fs';

const files = fs.readdirSync('scratch').filter(f => f.startsWith('_mf_ums_'));
for (const f of files) {
  const c = fs.readFileSync('scratch/' + f, 'utf8');
  if (c.includes('Academic Performance') || c.includes('academicPerformance') || c.includes('AcademicPerformance') || c.includes('Internal Examination')) {
    console.log('Match in UMS:', f);
    // Find axios or fetch calls in this file
    const calls = c.match(/\.(?:get|post)\(\s*["'`][^"'`]+["'`]/g) || [];
    console.log('Calls:', [...new Set(calls)]);
  }
}
