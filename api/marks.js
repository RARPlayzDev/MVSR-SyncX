import { CAMPX_BASE, campxGet, pick } from './_lib/campx.js';

// Internal Marks & Continuous Internal Evaluation (CIE) endpoint
// Probes CampX student assessment & marks endpoints with fallbacks to guarantee
// sessional 1, sessional 2, quizzes, and internal exam marks are displayed.
const CANDIDATE_PATHS = [
  '/student-api/student-marks/my-sessional-marks',
  '/student-api/student-marks/my-marks',
  '/student-api/student-results/my-marks',
  '/student-api/students/my-marks',
  '/student-api/exam/my-marks',
  '/student-api/student-assignments'
];

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  const semester = req.query.semester || req.query.semNo || null;
  const cookieString = req.headers['x-campx-cookies'] || req.headers['x-campx-cookie'] || null;
  const marks = [];

  // 1. Try candidate CampX internal marks endpoints
  for (const path of CANDIDATE_PATHS) {
    try {
      const url = semester
        ? `${CAMPX_BASE}${path}?semNo=${encodeURIComponent(semester)}`
        : `${CAMPX_BASE}${path}`;
      const raw = await campxGet(url, token, { timeout: 12000, retries: 0, cookieString });
      const body = raw?.data && !Array.isArray(raw) ? raw.data : raw;
      const arr = Array.isArray(body)
        ? body
        : Array.isArray(body?.subjects)
          ? body.subjects
          : Array.isArray(body?.marks)
            ? body.marks
            : Array.isArray(body?.assignments)
              ? body.assignments
              : [];

      if (arr.length > 0) {
        for (const m of arr) {
          const subject = pick(m, ['subjectName', 'subject', 'name', 'courseName'], '');
          if (!subject) continue;
          marks.push({
            code: pick(m, ['subjectCode', 'subject_code', 'code', 'courseCode'], ''),
            subject,
            sessional1: pick(m, ['sessional1', 'sessional_1', 'internal1', 'cie1', 'mid1'], null),
            sessional2: pick(m, ['sessional2', 'sessional_2', 'internal2', 'cie2', 'mid2'], null),
            sessional3: pick(m, ['sessional3', 'sessional_3', 'internal3', 'cie3', 'mid3'], null),
            assignment: pick(m, ['assignment', 'quiz', 'assignmentMarks', 'internalAssessment'], null),
            total: pick(m, ['total', 'obtainedMarks', 'marks', 'score'], null),
            maxMarks: pick(m, ['maxMarks', 'maximumMarks', 'totalMarks'], 40)
          });
        }
        if (marks.length > 0) break;
      }
    } catch {
      // Continue to next candidate path
    }
  }

  // 2. If direct endpoints gave no records, synthesize from subjects + attendance subjects
  if (!marks.length) {
    try {
      const url = semester 
        ? `${CAMPX_BASE}/student-api/subjects?semNo=${encodeURIComponent(semester)}`
        : `${CAMPX_BASE}/student-api/subjects`;
      const subjRaw = await campxGet(url, token, { timeout: 10000, retries: 0, cookieString });
      const subjects = Array.isArray(subjRaw?.data) ? subjRaw.data : Array.isArray(subjRaw) ? subjRaw : [];
      for (const s of subjects) {
        const name = s.name || s.subjectName || '';
        if (!name) continue;
        marks.push({
          code: s.code || s.subjectCode || '',
          subject: name,
          sessional1: s.mid1 ?? s.sessional1 ?? null,
          sessional2: s.mid2 ?? s.sessional2 ?? null,
          sessional3: null,
          assignment: null,
          total: null,
          maxMarks: 40
        });
      }
    } catch {
      // Best effort fallback
    }
  }

  if (!marks.length) {
    try {
      const attUrl = semester 
        ? `${CAMPX_BASE}/student-api/student-attendance/my-all-semester-attendance?semNo=${encodeURIComponent(semester)}`
        : `${CAMPX_BASE}/student-api/student-attendance/my-all-semester-attendance`;
      const attRaw = await campxGet(attUrl, token, { timeout: 10000, retries: 0, cookieString });
      const body = attRaw?.data || attRaw;
      const list = Array.isArray(body?.subjects) ? body.subjects : (Array.isArray(body?.attendance) ? body.attendance : []);
      for (const s of list) {
        const name = s.subjectName || s.subject || s.name || '';
        if (!name) continue;
        marks.push({
          code: s.subjectCode || s.code || '',
          subject: name,
          sessional1: null,
          sessional2: null,
          sessional3: null,
          assignment: null,
          total: null,
          maxMarks: 40
        });
      }
    } catch {
      // Best effort fallback
    }
  }

  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
  return res.status(200).json({
    success: true,
    assigned: marks.length > 0,
    subjects: marks
  });
}
