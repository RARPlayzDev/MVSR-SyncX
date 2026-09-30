/* TEMP: anonymous existence probe (401 = exists+auth required; 404/403 = missing) */
import axios from 'axios';
import crypto from 'node:crypto';

const CLIENT_ID = process.env.CAMPX_CLIENT_ID || 'efa4ddab-3031-4370-ad77-46557d4f0890';
const CLIENT_SECRET = process.env.CAMPX_CLIENT_SECRET || '9KubLTSkNJMStC+Q3MhXUHPCfgbkkEb4ssyib0jfaMs=';
const part = Buffer.from(JSON.stringify({ clientId: CLIENT_ID, iat: Math.floor(Date.now() / 1000) })).toString('base64url');
const sig = crypto.createHmac('sha256', CLIENT_SECRET).update(part).digest('base64url');
const headers = {
  'x-tenant-id': 'mvsr', 'x-institution-code': 'mvsr', 'x-platform-id': 'campx',
  'x-campx-client': `${part}.${sig}`, Accept: 'application/json, text/plain, */*'
};

const gets = [
  '/student-api/subjects', '/student-api/semesters', '/student-api/handouts',
  '/student-api/session-recordings', '/student-api/subject-units/with-topics',
  '/student-api/course-content/outline', '/student-api/topic-resources',
  '/student-api/quiz-portal/my-active-quizzes', '/student-api/student-assignments/active-assignments',
  '/student-api/student-assignments/1', '/student-api/student-attendance/subject-attendance-web/1',
  '/student-api/students/my-profile'
];
const posts = [
  '/student-api/student-assignments/upload-submission-file',
  '/student-api/student-assignments',
  '/student-api/student-assignments/delete-submission'
];
for (const p of gets) {
  try { const r = await axios.get('https://api.campx.in' + p, { headers, validateStatus: () => true, timeout: 15000 });
    console.log('GET ', String(r.status).padEnd(4), p, '|', typeof r.data === 'string' ? r.data.slice(0, 80) : JSON.stringify(r.data).slice(0, 100)); }
  catch (e) { console.log('GET  ERR ', p, e.message); }
}
for (const p of posts) {
  try { const r = await axios.post('https://api.campx.in' + p, {}, { headers, validateStatus: () => true, timeout: 15000 });
    console.log('POST', String(r.status).padEnd(4), p, '|', typeof r.data === 'string' ? r.data.slice(0, 80) : JSON.stringify(r.data).slice(0, 100)); }
  catch (e) { console.log('POST ERR ', p, e.message); }
}
