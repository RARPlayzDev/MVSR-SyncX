import { CAMPX_BASE, CAMPX_ENDPOINTS, campxGet, pick } from './lib/campx.js';
import { normalizeSubjectList } from './attendance.js'; // shared normalizer (one contract)

/* ============================================================
   Learning Management — CampX LMS proxy
   ------------------------------------------------------------
   CampX ships its Learning Management module (courses,
   assessments, course content) as a Module-Federation micro-
   frontend at https://mvsr.campx.in/lms/ — the student-facing
   REST contract behind it is not documented. This function
   *discovers* it at runtime: it probes a battery of candidate
   paths (200 = contract found, 404 = wrong guess, 400 = needs
   classroom/semester context) and, when none answer, derives a
   course list from the verified attendance endpoint so the UI
   always has real data to show.

   Response shape:
     { success, source: 'lms'|'attendance', courses[], assessments[],
       content[], meta: { currentSemNo, overall, endpoints, probed } }
   ============================================================ */

// Candidate student paths (grouped by concern). Ordered: most likely first.
const COURSE_PATHS = [
  '/student-api/learning-management/my-courses',
  '/student-api/learning-management/courses/my-courses',
  '/student-api/learning-management/courses',
  '/student-api/classroom-subjects/my-classroom-subjects',
  '/student-api/classroom-subjects/my-courses',
  '/student-api/classroom-subjects/my',
  '/student-api/classroom-subjects',
  '/student-api/students/my-classroom-subjects',
  '/student-api/student-courses/my-courses',
  '/student-api/student-courses/my',
  '/student-api/courses/my-courses',
  '/student-api/courses/my',
  '/student-api/my-courses',
  '/student-api/lms/my-courses'
];

const ASSESSMENT_PATHS = [
  '/student-api/learning-management/my-assessments',
  '/student-api/learning-management/assessments/my-assessments',
  '/student-api/learning-management/assessments',
  '/student-api/classroom-subject-assessments/my-assessments',
  '/student-api/classroom-subject-assessments/my',
  '/student-api/assessments/my-assessments',
  '/student-api/assessments/my',
  '/student-api/student-assessments/my-assessments',
  '/student-api/my-assessments',
  '/student-api/lms/my-assessments'
];

const CONTENT_PATHS = [
  '/student-api/learning-management/my-contents',
  '/student-api/learning-management/contents/my-contents',
  '/student-api/learning-management/contents',
  '/student-api/classroom-subject-contents/my-contents',
  '/student-api/lms-contents/my-contents',
  '/student-api/contents/my',
  '/student-api/my-contents'
];

// Fallback "assessments" source: same internal-marks candidates as api/marks.js
const MARKS_PATHS = [
  '/student-api/student-marks/my-sessional-marks',
  '/student-api/student-results/my-marks',
  '/student-api/students/my-marks',
  '/student-api/exam/my-marks',
  '/student-api/student-marks/my-marks'
];
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const normKey = (v) => str(v).toLowerCase().replace(/[^a-z0-9]/g, '');

function sessionExpiredError() {
  const e = new Error('Session expired');
  e.code = 'SESSION_EXPIRED';
  return e;
}

function statusOf(err) {
  if (err?.code === 'SESSION_EXPIRED') return 401;
  return err?.cause?.response?.status ?? err?.response?.status ?? null;
}

// Pull a usable record list out of whatever envelope CampX answered with.
const LIST_KEYS = [
  'subjects', 'courses', 'classroomSubjects', 'classroomSubjectList', 'myCourses',
  'assessments', 'myAssessments', 'contents', 'content', 'contentList',
  'items', 'list', 'rows', 'records', 'results', 'data'
];
export function pickList(raw) {
  const envelopes = [raw, raw?.data, raw?.result, raw?.body, raw?.data?.data];
  for (const b of envelopes) {
    if (Array.isArray(b)) return b;
    if (!b || typeof b !== 'object') continue;
    for (const k of LIST_KEYS) {
      if (Array.isArray(b[k]) && b[k].length) return b[k];
    }
  }
  return [];
}

/**
 * Probe candidate paths in order until one yields a non-empty list.
 * 404/405 kills the path (and its param variant); 400/403/422 mean the route
 * likely needs classroom/semester context, so the param variant is still tried.
 */
async function probePaths(paths, { token, cookieString, params, deadline }) {
  const tried = [];
  let emptyHit = null;
  for (const p of paths) {
    if (Date.now() > deadline) { tried.push(`TIMEOUT_BUDGET ${p}`); break; }
    const variants = params && Object.keys(params).length ? [{}, params] : [{}];
    for (const q of variants) {
      const qs = new URLSearchParams(q).toString();
      try {
        const raw = await campxGet(`${CAMPX_BASE}${p}${qs ? `?${qs}` : ''}`, token, {
          timeout: 8000, retries: 0, cookieString
        });
        const list = pickList(raw);
        tried.push(`200 ${p}`);
        if (list.length) return { list, path: p, tried };
        if (!emptyHit) emptyHit = { list: [], path: p, tried };
        break; // contract found, just empty — no need for the param variant
      } catch (err) {
        if (err?.code === 'SESSION_EXPIRED') throw err;
        const st = statusOf(err);
        if (st === 401) throw sessionExpiredError();
        tried.push(`${st || 'ERR'} ${p}`);
        if (st === 400 || st === 403 || st === 422) continue; // needs context — try with params
        break; // 404 / 405 / network error — this path is dead
      }
    }
  }
  return emptyHit || { list: [], path: null, tried };
}
// ---------- Normalizers → stable UI shapes -------------------------------
export function toCourses(list) {
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const name = str(pick(it, ['subjectName', 'courseName', 'title', 'name', 'subject', 'course'], ''));
    const code = str(pick(it, ['subjectCode', 'courseCode', 'code', 'subjectShortName'], ''));
    if (!name && !code) continue;
    out.push({
      id: pick(it, ['id', 'classroomSubjectId', 'courseId', 'subjectId', 'uuid', '_id'], null),
      code,
      name: name || code,
      faculty: str(pick(it, ['facultyName', 'teacherName', 'instructorName', 'faculty', 'teacher', 'staffName'], '')),
      semester: pick(it, ['semNo', 'semester', 'sem'], null),
      attendance: null // filled from the verified attendance endpoint below
    });
  }
  return out;
}

export function toAssessments(list) {
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const title = str(pick(it, ['title', 'assessmentName', 'name', 'examName', 'assessmentTitle'], ''));
    if (!title) continue;
    out.push({
      id: pick(it, ['id', 'assessmentId', 'examId', 'uuid'], null),
      title,
      course: str(pick(it, ['subjectName', 'courseName', 'subject', 'course'], '')),
      courseCode: str(pick(it, ['subjectCode', 'courseCode', 'code'], '')),
      type: str(pick(it, ['type', 'assessmentType', 'examType', 'kind'], 'Assessment')),
      date: pick(it, ['assessmentDate', 'examDate', 'scheduledOn', 'dueDate', 'date'], null),
      maxMarks: pick(it, ['maxMarks', 'maximumMarks', 'totalMarks'], null),
      score: pick(it, ['score', 'obtainedMarks', 'marksObtained', 'securedMarks'], null),
      status: str(pick(it, ['status', 'state'], '')),
      kind: 'lms'
    });
  }
  return out;
}
export function toContents(list) {
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const title = str(pick(it, ['title', 'name', 'contentName', 'fileName', 'documentName'], ''));
    if (!title) continue;
    out.push({
      id: pick(it, ['id', 'contentId', 'uuid'], null),
      title,
      course: str(pick(it, ['subjectName', 'courseName', 'subject', 'course'], '')),
      courseCode: str(pick(it, ['subjectCode', 'courseCode', 'code'], '')),
      type: str(pick(it, ['type', 'contentType', 'fileType', 'kind'], 'Content')),
      url: str(pick(it, ['url', 'link', 'fileUrl', 'documentUrl', 'path'], '')),
      updated: pick(it, ['updatedAt', 'uploadedOn', 'createdOn', 'date'], null)
    });
  }
  return out;
}

// Sessional / internal marks → assessment rows (fallback when no LMS route answers)
export function marksToAssessments(list) {
  const out = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const subject = str(pick(s, ['subjectName', 'subject', 'name', 'courseName'], ''));
    if (!subject) continue;
    out.push({
      id: null,
      title: subject,
      course: subject,
      courseCode: str(pick(s, ['subjectCode', 'code', 'courseCode'], '')),
      type: 'Internal marks',
      kind: 'marks',
      date: null,
      maxMarks: pick(s, ['maxMarks', 'maximumMarks'], null) ?? 50,
      score: pick(s, ['total', 'score', 'obtainedMarks'], null),
      marks: {
        sessional1: pick(s, ['sessional1', 'sessional_1', 'internal1', 'cia1'], null),
        sessional2: pick(s, ['sessional2', 'sessional_2', 'internal2', 'cia2'], null),
        sessional3: pick(s, ['sessional3', 'sessional_3', 'internal3', 'cia3'], null)
      },
      status: ''
    });
  }
  return out;
}
// ---------- Verified attendance endpoint → course list + % ----------------
async function fetchAttendance(token, cookieString) {
  const empty = { subjects: [], overall: null, classAvg: null, currentSemNo: null };
  try {
    const selector = await campxGet(CAMPX_ENDPOINTS.allSemesterAttendance, token, {
      timeout: 12000, retries: 0, cookieString
    });
    const sel = normalizeSubjectList(selector);
    const semNos = (selector?.semNos || selector?.data?.semNos || [sel.semNo].filter(Boolean));
    const currentSemNo = sel.semNo;

    let subjects = [];
    let overall = sel.overall;
    let classAvg = sel.classAvg;
    if (semNos.length) {
      const results = await Promise.allSettled(
        semNos.map(n => campxGet(`${CAMPX_ENDPOINTS.allSemesterAttendance}?semNo=${encodeURIComponent(n)}`,
          token, { timeout: 20000, retries: 0, cookieString }))
      );
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        const parsed = normalizeSubjectList(r.value);
        if (parsed.subjects.length) {
          subjects.push(...parsed.subjects);
          if (parsed.overall != null && parsed.semNo === currentSemNo) overall = parsed.overall;
          if (parsed.classAvg != null && parsed.semNo === currentSemNo) classAvg = parsed.classAvg;
        }
      }
    }

    const totalHeld = subjects.reduce((a, s) => a + s.held, 0);
    const totalAttended = subjects.reduce((a, s) => a + s.attended, 0);
    if (overall == null) overall = totalHeld > 0 ? (totalAttended / totalHeld) * 100 : null;
    return { subjects, overall, classAvg, currentSemNo };
  } catch (err) {
    if (err?.code === 'SESSION_EXPIRED') throw err;
    console.warn('[learning] attendance fallback unavailable:', err.message);
    return empty;
  }
}
export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  try {
    const cookieString = req.headers['x-campx-cookies'] || null;
    const classroomId = req.query.classroomId || null;
    const semNo = req.query.semNo || null;
    const deadline = Date.now() + 42000; // vercel function budget: 60s
    const params = {};
    if (classroomId) params.classroomId = classroomId;
    if (semNo) params.semNo = semNo;
    const probeOpts = { token, cookieString, params, deadline };

    // All three probe groups run in parallel; a 401 anywhere aborts the lot.
    const [coursesProbe, assessProbe, contentProbe, attendance] = await Promise.all([
      probePaths(COURSE_PATHS, probeOpts),
      probePaths(ASSESSMENT_PATHS, probeOpts),
      probePaths(CONTENT_PATHS, probeOpts),
      fetchAttendance(token, cookieString)
    ]);

    // Courses: live LMS list, else derived from attendance subjects
    let courses = toCourses(coursesProbe.list);
    const source = courses.length ? 'lms' : 'attendance';
    if (!courses.length && attendance.subjects.length) {
      courses = attendance.subjects.map(s => ({
        id: null,
        code: s.code || '',
        name: s.subject,
        faculty: '',
        semester: attendance.currentSemNo,
        attendance: { held: s.held, attended: s.attended, percentage: s.percentage }
      }));
    }

    // Attach per-course attendance (matched on code or name) when both exist
    if (attendance.subjects.length && courses.some(c => !c.attendance)) {
      const idx = new Map();
      for (const s of attendance.subjects) {
        if (normKey(s.code)) idx.set(normKey(s.code), s);
        if (normKey(s.subject)) idx.set(normKey(s.subject), s);
      }
      for (const c of courses) {
        if (c.attendance) continue;
        const s = idx.get(normKey(c.code)) || idx.get(normKey(c.name));
        if (s) c.attendance = { held: s.held, attended: s.attended, percentage: s.percentage };
      }
    }

    // Assessments: live LMS list, else internal-marks rows, else empty
    let assessments = toAssessments(assessProbe.list);
    let assessmentSource = assessments.length ? 'lms' : null;
    if (!assessments.length) {
      const marksProbe = await probePaths(MARKS_PATHS, probeOpts);
      assessProbe.tried.push(...marksProbe.tried);
      assessments = marksToAssessments(marksProbe.list);
      if (assessments.length) assessmentSource = 'marks';
    }

    const contents = toContents(contentProbe.list);

    return res.status(200).json({
      success: true,
      source,
      assessmentSource,
      courses,
      assessments,
      content: contents,
      meta: {
        currentSemNo: attendance.currentSemNo,
        classAverage: attendance.classAvg,
        overall: attendance.overall,
        endpoints: {
          courses: coursesProbe.path,
          assessments: assessProbe.path,
          content: contentProbe.path
        },
        probed: {
          courses: coursesProbe.tried,
          assessments: assessProbe.tried,
          content: contentProbe.tried
        }
      }
    });
  } catch (error) {
    if (error.code === 'SESSION_EXPIRED') {
      return res.status(401).json({ error: 'Session expired', sessionExpired: true });
    }
    console.error('[learning]', error.message);
    return res.status(500).json({ error: 'Failed to fetch learning data from CampX. Service temporarily unavailable.' });
  }
}





