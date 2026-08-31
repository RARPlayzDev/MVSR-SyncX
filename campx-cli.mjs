/* ============================================================
   CampX Data Explorer — CLI discovery tool
   ------------------------------------------------------------
   Usage:  node campx-cli.mjs
   You'll be prompted for your roll number & password, then the
   tool logs into CampX and probes every known/candidate student
   endpoint, saving full JSON responses into ./campx-data/.

   Purpose: discover what data CampX exposes (timetable, marks,
   exams, holidays...) so new features can be planned.
   ============================================================ */
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import crypto from 'node:crypto';

const API = 'https://api.campx.in';
const SITE = 'https://mvsr.campx.in';
const OUT_DIR = path.join(process.cwd(), 'campx-data');

// Constants extracted from the official CampX web app bundle
const CLIENT_ID = 'efa4ddab-3031-4370-ad77-46557d4f0890';
const CLIENT_SECRET = '9KubLTSkNJMStC+Q3MhXUHPCfgbkkEb4ssyib0jfaMs=';
const TENANT = 'mvsr';

// x-campx-client = base64url({clientId, iat}) . base64url(HMAC-SHA256(part, secret))
function clientHeader() {
  const part = Buffer.from(JSON.stringify({ clientId: CLIENT_ID, iat: Math.floor(Date.now() / 1000) }))
    .toString('base64url');
  const sig = crypto.createHmac('sha256', CLIENT_SECRET).update(part).digest('base64url');
  return `${part}.${sig}`;
}

function authHeaders(token) {
  return {
    campx_session_key: token,
    Cookie: `campx_session_key=${token}`,
    'x-tenant-id': TENANT,
    'x-institution-code': TENANT,
    'x-platform-id': 'campx',
    'x-campx-client': clientHeader(),
    Accept: 'application/json, text/plain, */*',
    Origin: SITE,
    Referer: `${SITE}/`,
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  };
}

const LOGIN_PAYLOAD = (u, p) => ({
  username: u, password: p, loginId: u, loginType: 'USER', tokenType: 'WEB',
  deviceType: 'browser', clientName: 'Chrome', os: 'Windows', osVersion: '10',
  latitude: null, longitude: null
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function login(username, password) {
  const resp = await axios.post(`${API}/auth-server/auth-v2/login`, LOGIN_PAYLOAD(username, password), {
    headers: { 'Content-Type': 'application/json', Origin: SITE, Referer: `${SITE}/` },
    validateStatus: () => true
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`Login failed (${resp.status}): ${JSON.stringify(resp.data)}`);
  }
  const token = resp.data?.session?.token || resp.data?.token || resp.data?.access_token;
  if (!token) throw new Error(`No token in login response: ${JSON.stringify(resp.data).slice(0, 300)}`);
  console.log(`✓ Login OK. Token: ${String(token).slice(0, 12)}...`);
  console.log(`  Session keys: ${Object.keys(resp.data.session || resp.data).join(', ')}`);
  return token;
}

async function probe(label, url, token, params) {
  try {
    const resp = await axios.get(url, {
      params,
      headers: authHeaders(token),
      validateStatus: () => true,
      timeout: 25000
    });
    const data = resp.data;
    const shape = Array.isArray(data)
      ? `array[${data.length}]` + (data[0] ? ` keys: ${Object.keys(data[0]).join(',')}` : '')
      : (data && typeof data === 'object' ? `keys: ${Object.keys(data).join(',')}` : typeof data);
    console.log(`${resp.status === 200 ? '✓' : ' '} ${String(resp.status).padEnd(4)} ${label.padEnd(42)} ${shape}`);
    return { label, url: axios.getUri({ url, params }), status: resp.status, data };
  } catch (err) {
    console.log(`  ERR ${label.padEnd(42)} ${err.message}`);
    return { label, url, status: 0, error: err.message, data: null };
  }
}

async function main() {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const username = (await rl.question('Roll number / username: ')).trim();
  const password = await rl.question('Password: ');
  rl.close();

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const token = await login(username, password);

  const results = [];

  // ---- 1. Auth & workspace context -------------------------------------
  results.push(await probe('workspaces', `${API}/auth-server/auth-v2/workspaces`, token));
  const wsData = results[0].data;
  let classroomId = null, semNo = null, institutionCode = null;
  const hunt = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (/classroom/i.test(k) && (typeof v === 'number' || typeof v === 'string')) classroomId ??= v;
      if (/^sem(no|ester)?$/i.test(k) && typeof v === 'number') semNo ??= v;
      if (/institutionCode/i.test(k)) institutionCode ??= v;
      if (v && typeof v === 'object') hunt(v);
    }
  };
  hunt(wsData);
  console.log(`\n  Context → classroomId: ${classroomId}  semNo: ${semNo}  institution: ${institutionCode}\n`);

  // ---- 2. Known endpoints ----------------------------------------------
  results.push(await probe('my-profile', `${API}/student-api/students/my-profile`, token));
  results.push(await probe('my-profile (site route)', `${SITE}/mvsr/student-workspace/my-profile`, token));
  results.push(await probe('my-all-semester-attendance', `${API}/student-api/student-attendance/my-all-semester-attendance`, token));
  if (classroomId) {
    results.push(await probe('my-secondary-attendance', `${API}/student-api/student-attendance/my-secondary-attendance`, token, { classroomId, semNo: semNo ?? 3 }));
  }

  // ---- 3. Candidate discovery battery ----------------------------------
  const candidates = [
    ['my-timetable', `${API}/student-api/students/my-timetable`],
    ['timetable/my', `${API}/student-api/timetable/my`],
    ['timetables/my', `${API}/student-api/timetables/my`],
    ['my-class-timetable', `${API}/student-api/students/my-class-timetable`],
    ['my-subjects', `${API}/student-api/students/my-subjects`],
    ['my-courses', `${API}/student-api/students/my-courses`],
    ['my-semester', `${API}/student-api/students/my-semester`],
    ['my-classroom', `${API}/student-api/students/my-classroom`],
    ['my-classrooms', `${API}/student-api/students/my-classrooms`],
    ['my-exams', `${API}/student-api/students/my-exams`],
    ['my-exam-schedule', `${API}/student-api/students/my-exam-schedule`],
    ['exams/my-schedule', `${API}/student-api/exams/my-schedule`],
    ['my-marks', `${API}/student-api/students/my-marks`],
    ['marks/my', `${API}/student-api/marks/my`],
    ['my-internal-marks', `${API}/student-api/students/my-internal-marks`],
    ['my-results', `${API}/student-api/students/my-results`],
    ['my-grades', `${API}/student-api/students/my-grades`],
    ['my-cgpa', `${API}/student-api/students/my-cgpa`],
    ['my-announcements', `${API}/student-api/students/my-announcements`],
    ['my-notices', `${API}/student-api/students/my-notices`],
    ['my-circulars', `${API}/student-api/students/my-circulars`],
    ['my-holidays', `${API}/student-api/students/my-holidays`],
    ['my-almanac', `${API}/student-api/students/my-almanac`],
    ['my-calendar', `${API}/student-api/students/my-calendar`],
    ['my-library-books', `${API}/student-api/students/my-library-books`],
    ['my-leaves', `${API}/student-api/students/my-leaves`],
    ['my-assignments', `${API}/student-api/students/my-assignments`],
    ['dropdowns/semesters', `${API}/student-api/dropdowns/semesters`],
    ['dropdowns/courses', `${API}/student-api/dropdowns/courses`],
  ];
  for (const [label, url] of candidates) {
    results.push(await probe(label, url, token));
    await sleep(150);
  }

  // ---- 4. Save everything ----------------------------------------------
  const summary = [];
  for (const r of results) {
    const safe = r.label.replace(/[^a-z0-9-]/gi, '_');
    const file = path.join(OUT_DIR, `${String(r.status).padStart(3, '0')}_${safe}.json`);
    fs.writeFileSync(file, JSON.stringify(r, null, 2));
    summary.push({ label: r.label, status: r.status, file: path.basename(file) });
  }
  fs.writeFileSync(path.join(OUT_DIR, '_summary.json'), JSON.stringify({ username, classroomId, semNo, institutionCode, results: summary }, null, 2));

  const ok = summary.filter(s => s.status === 200);
  console.log('\n' + '='.repeat(60));
  console.log(`DONE. ${ok.length}/${summary.length} endpoints returned 200.`);
  console.log(`Successful: ${ok.map(o => o.label).join(', ') || 'none'}`);
  console.log(`Full JSON saved in: ${OUT_DIR}`);
}

main().catch(err => { console.error('FATAL:', err.message); process.exit(1); });

