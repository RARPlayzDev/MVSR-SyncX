import { CAMPX_BASE, campxGet, pick } from './_lib/campx.js';

// Marks endpoint — uses the CampX base to try a likely marks/result endpoint for
// sessional marks. Because the exact path isn't documented yet, we probe a set of
// candidate paths and return the first that yields JSON. This is deliberately
// resilient and non-fatal when the path doesn't exist.
const CANDIDATE_PATHS = [
  '/student-api/student-marks/my-sessional-marks',
  '/student-api/student-results/my-marks',
  '/student-api/students/my-marks',
  '/student-api/exam/my-marks',
  '/student-api/student-marks/my-marks'
];

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  const semester = req.query.semester || req.query.semNo || null;
  const marks = [];

  // Try each candidate path until one returns data
  for (const path of CANDIDATE_PATHS) {
    try {
      const url = semester
        ? `${CAMPX_BASE}${path}?semNo=${encodeURIComponent(semester)}`
        : `${CAMPX_BASE}${path}`;
      const raw = await campxGet(url, token, { timeout: 20000, retries: 0 });

      const body = raw?.data && !Array.isArray(raw) ? raw.data : raw;
      const arr = Array.isArray(body) ? body : Array.isArray(body?.subjects) ? body.subjects : Array.isArray(body?.marks) ? body.marks : [];
      if (arr.length > 0) {
        for (const m of arr) {
          marks.push({
            code: pick(m, ['subjectCode', 'subject_code', 'code'], ''),
            subject: pick(m, ['subjectName', 'subject', 'name'], 'Unknown Subject'),
            sessional1: pick(m, ['sessional1', 'sessional_1', 'internal1', 'cia1'], null),
            sessional2: pick(m, ['sessional2', 'sessional_2', 'internal2', 'cia2'], null),
            sessional3: pick(m, ['sessional3', 'sessional_3', 'internal3', 'cia3'], null),
            total: pick(m, ['total', 'maxMarks', 'score'], null),
            maxMarks: pick(m, ['maxMarks', 'maximumMarks'], 50)
          });
        }
        break;
      }
    } catch {
      // Path not found or not authorized — try the next candidate
    }
  }

  return res.status(200).json({
    success: true,
    assigned: marks.length > 0,
    subjects: marks
  });
}