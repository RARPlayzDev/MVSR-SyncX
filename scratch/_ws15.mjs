/* TEMP: brute-force remote manifest paths for StudentMicrofrontend (+ others) */
const cands = ['ums', 'lms', 'student', 'studentweb', 'student-web', 'student-mfe', 'smfe', 'studentmicrofrontend', 'micro-student', 'sfw', 'swe', 'studentapp', 'lmsweb', 'lms-web', 'umsweb', 'ums-web', 'engagement', 'engagementweb', 'accounting', 'accountingweb', 'academics', 'academicssweb', 'payments', 'paymentsweb', 'facility', 'facilityweb', 'dashboards', 'coursecoordinator', 'student-workspace', 'lms-student', 'student-lms'];
const out = [];
for (const c of cands) {
  for (const file of ['mf-manifest.json', 'remoteEntry.js']) {
    try {
      const r = await fetch(`https://mvsr.campx.in/${c}/${file}`, { method: 'GET' });
      if (r.status === 200) {
        const t = await r.text();
        let name = '';
        try { name = JSON.parse(t).name || ''; } catch { name = t.slice(0, 60); }
        out.push(`${c}/${file} → 200 name=${name}`);
      } else if (r.status !== 404) out.push(`${c}/${file} → ${r.status}`);
    } catch (e) { out.push(`${c}/${file} → ERR ${e.message}`); }
  }
}
console.log(out.join('\n') || 'no hits');
