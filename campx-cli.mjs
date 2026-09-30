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

  // Extract classroomId / semNo from whichever source has them (profile is richest)
  const prof = results.find(r => r.label === 'my-profile' && r.status === 200);
  const student = prof?.data?.student || {};
  classroomId = student.classroomId ?? classroomId;
  semNo = student.semNo ?? semNo;
  console.log(`  Profile → classroomId: ${classroomId}  semNo: ${semNo}  class: ${student.classroom?.name || '?'}\n`);

  if (classroomId) {
    results.push(await probe('my-secondary-attendance', `${API}/student-api/student-attendance/my-secondary-attendance`, token, { classroomId, semNo: semNo ?? 1 }));
  }

  // ---- 3. Candidate discovery battery ----------------------------------
  // With auth working, 404 = wrong guess; 200/400/405 = found something.
  const P = `${API}/student-api`;
  const candidates = [];
  const add = (label, url) => candidates.push([label, url]);

  // Timetable guesses
  for (const base of ['timetable', 'timetables', 'student-timetable', 'class-timetable', 'classroom-timetable', 'students/timetable']) {
    for (const tail of ['', '/my', '/my-timetable', '/my-class-timetable', '/my-classroom', '/current', '/student']) {
      if (tail === '' && !base.endsWith('timetable')) continue;
      add(`${base}${tail}`, `${P}/${base}${tail}`);
    }
  }
  // Exam guesses
  for (const base of ['exam', 'exams', 'student-exam', 'exam-schedule', 'exam-registration', 'exam-notification', 'exam-timetable', 'marks', 'student-marks', 'marks-card', 'results', 'student-result', 'grades']) {
    for (const tail of ['', '/my', '/my-exams', '/my-schedule', '/my-marks', '/my-results', '/my-grades', '/student']) {
      add(`${base}${tail}`, `${P}/${base}${tail}`);
    }
  }
  // Classroom/subject/dashboard guesses
  for (const base of ['classroom', 'classrooms', 'student-classroom', 'subject', 'subjects', 'student-subject', 'course', 'courses', 'student-course', 'dashboard', 'home', 'workspace', 'student-dashboard', 'calendar', 'calendars', 'almanac', 'almanacs', 'holiday', 'holidays', 'notice', 'notices', 'circular', 'circulars', 'announcement', 'announcements', 'assignment', 'assignments', 'library', 'leaves', 'gatepass', 'hostel', 'faculty', 'student-faculty', 'feedback', 'student-feedback']) {
    for (const tail of ['', '/my', '/my-all', '/all', '/current']) {
      add(`${base}${tail}`, `${P}/${base}${tail}`);
    }
  }
  // Known-good patterns with params style
  add('students/my-attendance', `${P}/students/my-attendance`);
  add('student-attendance/my-attendance', `${P}/student-attendance/my-attendance`);
  add('student-attendance/my-semester-attendance', `${P}/student-attendance/my-semester-attendance`);
  add('student-attendance/my-subject-attendance', `${P}/student-attendance/my-subject-attendance`);
  add('student-attendance/my-daily-attendance', `${P}/student-attendance/my-daily-attendance`);
  add('student-attendance/my-attendance-dates', `${P}/student-attendance/my-attendance-dates`);
  add('student-attendance/my-monthly-attendance', `${P}/student-attendance/my-monthly-attendance`);
  add('students/my-classrooms', `${P}/students/my-classrooms`);
  add('students/my-classroom-details', `${P}/students/my-classroom-details`);
  add('students/my-courses-enrolled', `${P}/students/my-courses-enrolled`);
  add('students/my-exam-registration', `${P}/students/my-exam-registration`);
  add('dropdowns/my-semesters', `${P}/dropdowns/my-semesters`);
  add('student-attendance/dropdowns/semesters', `${P}/student-attendance/dropdowns/semesters`);

  for (const [label, url] of candidates) {
    results.push(await probe(label, url, token));
    await sleep(150);
  }

  // ---- 4. Learning Management (CampX LMS) battery ------------------------
  // The LMS ships as a Module-Federation remote at /lms/; its student REST
  // contract is undocumented. Probe candidates (200 = contract found,
  // 404 = wrong guess, 400 = needs classroom/semester context) and keep the
  // JSON so api/learning.js can be pointed at whatever actually answers.
  {
    const LP = `${API}/student-api`;
    const lmsPaths = [
      // courses / classroom subjects
      'learning-management/my-courses', 'learning-management/courses/my-courses',
      'learning-management/courses', 'classroom-subjects/my-classroom-subjects',
      'classroom-subjects/my-courses', 'classroom-subjects/my', 'classroom-subjects',
      'students/my-classroom-subjects', 'student-courses/my-courses', 'student-courses/my',
      'courses/my-courses', 'courses/my', 'my-courses', 'lms/my-courses',
      // assessments
      'learning-management/my-assessments', 'learning-management/assessments/my-assessments',
      'learning-management/assessments', 'classroom-subject-assessments/my-assessments',
      'classroom-subject-assessments/my', 'assessments/my-assessments', 'assessments/my',
      'student-assessments/my-assessments', 'my-assessments', 'lms/my-assessments',
      // course content
      'learning-management/my-contents', 'learning-management/contents/my-contents',
      'learning-management/contents', 'classroom-subject-contents/my-contents',
      'lms-contents/my-contents', 'contents/my', 'my-contents'
    ];
    const ctx = {};
    if (classroomId) ctx.classroomId = classroomId;
    if (semNo) ctx.semNo = semNo;
    for (const p of lmsPaths) {
      const label = `lms_${p}`;
      const r = await probe(label, `${LP}/${p}`, token);
      results.push(r);
      // 404 = path is dead. Anything else → retry with classroom/sem context.
      if (r.status !== 404 && r.status !== 200 && Object.keys(ctx).length) {
        results.push(await probe(`${label}_ctx`, `${LP}/${p}`, token, ctx));
      }
      await sleep(120);
    }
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

