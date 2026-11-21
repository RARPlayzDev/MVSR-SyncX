import crypto from 'node:crypto';

const API = 'https://api.campx.in';
const CLIENT_ID = 'efa4ddab-3031-4370-ad77-46557d4f0890';
const CLIENT_SECRET = '9KubLTSkNJMStC+Q3MhXUHPCfgbkkEb4ssyib0jfaMs=';
const TENANT = 'mvsr';

function clientHeader() {
  const part = Buffer.from(JSON.stringify({ clientId: CLIENT_ID, iat: Math.floor(Date.now() / 1000) })).toString('base64url');
  const sig = crypto.createHmac('sha256', CLIENT_SECRET).update(part).digest('base64url');
  return `${part}.${sig}`;
}

const headers = {
  'x-tenant-id': TENANT,
  'x-institution-code': TENANT,
  'x-platform-id': 'campx',
  'x-campx-client': clientHeader(),
  Accept: 'application/json, text/plain, */*'
};

const paths = [
  '/student-api/students/my-academic-performance',
  '/student-api/students/my-performance',
  '/student-api/students/my-grades',
  '/student-api/students/my-profile',
  '/student-api/student-performance',
  '/student-api/student-performance/my-performance',
  '/student-api/student-academic-performance',
  '/student-api/student-academics/my-academic-performance',
  '/student-api/student-academics',
  '/student-api/academic-performance',
  '/student-api/student-performance/performance',
  '/student-api/student-marks',
  '/student-api/student-marks/my-marks',
  '/student-api/student-results',
  '/student-api/student-results/my-results',
  '/student-api/student-assessments',
  '/student-api/student-assessments/my-assessments',
  '/student-api/exam-fee/get-student-internal-exams',
  '/student-api/exam-fee/get-student-internal-subjects',
  '/student-api/student-academics/academic-performance',
  '/student-api/student-academics/performance',
  '/student-api/student-academic-performances',
  '/student-api/student-academic-performances/my-performance',
  '/student-api/students/academic-performance',
  '/student-api/student-attendance/my-all-semester-attendance',
  '/student-api/classroom-timetables',
  '/student-api/almanac',
  '/student-api/holidays',
  '/student-api/events',
  '/student-api/academic-calendar',
  '/student-api/internal-exams',
  '/student-api/internal-marks',
  '/student-api/cie-marks',
  '/student-api/assessments',
  '/student-api/assessments/my-assessments',
  '/student-api/quizzes',
  '/student-api/quizzes/my-quizzes',
  '/student-api/quiz-portal/my-active-quizzes',
  '/student-api/quiz-portal/my-quizzes',
  '/student-api/student-assignments/active-assignments',
  '/student-api/student-assignments/completed-assignments'
];

for (const p of paths) {
  try {
    const res = await fetch(`${API}${p}`, { headers });
    if (res.status !== 404) {
      console.log('>>> FOUND (non-404):', res.status, p);
    }
  } catch (e) {
    console.log('ERR', p, e.message);
  }
}
