import { CAMPX_BASE, CAMPX_ENDPOINTS, campxGet, pick } from './lib/campx.js';
import { normalizeSubjectList } from './attendance.js'; // shared normalizer (one contract)

/* ============================================================
   Learning Management — proxy over the REAL CampX student API
   ------------------------------------------------------------
   Every route below was extracted from the production
   StudentMicrofrontend bundle (no guessed/probed paths):
     GET  /student-api/subjects?semNo=              (chunk 73241, module 86048)
     GET  /student-api/student-assignments/active-assignments
            ?assignmentType=Integrated              (chunk 53951, module 93436)
     GET  /student-api/student-assignments/completed-assignments
            ?assignmentType=Integrated              (chunk 53951, module 93436)
     GET  /student-api/handouts?subjectId=&classroomId=
                                                    (chunk 53951, resources tab)
   Submission lives in api/assignment.js:
     POST /student-api/student-assignments/upload-submission-file
     POST /student-api/student-assignments          {assignmentId, fileKey, isSubmitted:true}
     POST /student-api/student-assignments/delete-submission
   The % overlay comes from the verified attendance endpoint.

   Response shape:
     { success, source, courses[], assignments[], assessments[],
       content[], meta: { currentSemNo, overall, endpoints } }
   ============================================================ */

const ENDPOINTS = {
  subjects: `${CAMPX_BASE}/student-api/subjects`,
  activeAssignments: `${CAMPX_BASE}/student-api/student-assignments/active-assignments`,
  completedAssignments: `${CAMPX_BASE}/student-api/student-assignments/completed-assignments`,
  handouts: `${CAMPX_BASE}/student-api/handouts`
};

const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const normKey = (v) => str(v).toLowerCase().replace(/[^a-z0-9]/g, '');

// Pull a usable record list out of whatever envelope CampX answered with.
const LIST_KEYS = [
  'assignments', 'handouts', 'subjects', 'courses', 'classroomSubjects',
  'assessments', 'contents', 'content', 'items', 'list', 'rows',
  'records', 'results', 'data'
];
export function pickList(raw) {
  const envelopes = [raw, raw?.data, raw?.result, raw?.body, raw?.data?.data];
  for (const b of envelopes) {
    if (Array.isArray(b)) return b;
    if (!b || typeof b !== 'object') continue;
    for (const k of LIST_KEYS) {
      if (Array.isArray(b[k])) return b[k];
    }
  }
  return [];
}

// Run one CampX GET without letting a non-auth failure abort the batch.
async function settle(promise) {
  try {
    return await promise;
  } catch (err) {
    if (err?.code === 'SESSION_EXPIRED') throw err;
    return null; // network / 404 / 5xx — caller degrades gracefully
  }
}

// ---------- Normalizers → stable UI shapes -------------------------------
// Real /subjects rows (chunk 73241): { id, name, semNo, branchCode,
// subjectType:{type}, faculties:[{fullName}], credits, classroomId }
export function toCourses(list) {
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const name = str(pick(it, ['name', 'subjectName', 'title'], ''));
    const code = str(pick(it, ['subjectCode', 'code', 'subjectShortName'], ''));
    if (!name && !code) continue;
    const faculty = Array.isArray(it.faculties)
      ? it.faculties.map(f => str(f?.fullName, '')).filter(Boolean).join(', ')
      : str(pick(it, ['facultyName', 'faculty', 'teacher'], ''), '');
    out.push({
      id: it.id ?? it.subjectId ?? null,
      code,
      name: name || code,
      faculty,
      credits: it.credits ?? null,
      subjectType: it.subjectType && typeof it.subjectType === 'object'
        ? str(it.subjectType.type, '')
        : str(it.subjectType, ''),
      branchCode: str(it.branchCode, ''),
      semester: it.semNo ?? pick(it, ['semester'], null),
      classroomId: it.classroomId ?? it.classRoomId ?? null,
      attendance: null // filled from the verified attendance endpoint below
    });
  }
  return out;
}

// Assignment rows (chunk 53951: module 93436 fetchers + card renderer):
// { assignmentId, assignment:{title,status,submissionType,maxMarks,
//   hasTimeLimit,hasSubmissionLimit,maxSubmissions}, isSubmitted, marks,
//   submissionStartDate, submissionEndDate, submissionsLeft, submittedAt, file }
export function toAssignments(list, phase = 'active') {
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const meta = (it.assignment && typeof it.assignment === 'object') ? it.assignment : {};
    const id = it.assignmentId ?? it.id ?? meta.id ?? null;
    const title = str(pick(meta, ['title', 'name'], '')) || str(pick(it, ['title', 'name'], ''));
    if (id == null || !title) continue;
    out.push({
      id,
      title,
      status: str(meta.status, ''),
      submissionType: str(meta.submissionType, ''),
      isSubmitted: it.isSubmitted === true,
      marks: it.marks ?? null,
      maxMarks: meta.maxMarks ?? null,
      startDate: it.submissionStartDate ?? null,
      dueDate: it.submissionEndDate ?? null,
      submissionsLeft: it.submissionsLeft ?? null,
      maxSubmissions: meta.maxSubmissions ?? null,
      submittedAt: it.submittedAt ?? it.file?.createdAt ?? it.updatedAt ?? null,
      phase
    });
  }
  return out;
}

// Handout rows (resources tab, chunk 53951): { title, units, topics,
// resource:{url}, links:[url,...] }
export function toContents(list) {
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const title = str(pick(it, ['title', 'name', 'fileName'], ''));
    if (!title) continue;
    const url = str(it?.resource?.url, '')
      || (Array.isArray(it.links) && it.links.length ? str(it.links[0], '') : '')
      || str(pick(it, ['url', 'link', 'fileUrl'], ''), '');
    out.push({
      id: it.id ?? null,
      title,
      course: '',
      courseCode: '',
      type: 'Handout',
      url,
      updated: pick(it, ['updatedAt', 'createdAt'], null)
    });
  }
  return out;
}

// ---------- Verified attendance endpoint → course % overlay ---------------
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
    console.warn('[learning] attendance overlay unavailable:', err.message);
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
    const semNo = req.query.semNo || null;
    const classroomId = req.query.classroomId || null;

    const subjectsUrl = ENDPOINTS.subjects + (semNo ? `?semNo=${encodeURIComponent(semNo)}` : '');
    const withType = (base) => `${base}?assignmentType=Integrated`;

    const [subjectsRaw, activeRaw, completedRaw, attendance] = await Promise.all([
      settle(campxGet(subjectsUrl, token, { timeout: 15000, retries: 0, cookieString })),
      settle(campxGet(withType(ENDPOINTS.activeAssignments), token, { timeout: 15000, retries: 0, cookieString })),
      settle(campxGet(withType(ENDPOINTS.completedAssignments), token, { timeout: 15000, retries: 0, cookieString })),
      fetchAttendance(token, cookieString)
    ]);

    // Everything failed → real error (not an empty 200)
    if (subjectsRaw == null && activeRaw == null && completedRaw == null && !attendance.subjects.length) {
      throw new Error('All CampX learning endpoints unreachable');
    }

    let courses = toCourses(pickList(subjectsRaw));
    const assignments = toAssignments(pickList(activeRaw), 'active');
    const completed = toAssignments(pickList(completedRaw), 'completed');
    let source = 'campx';

    // Attendance overlay by subject name/code (matched both ways)
    if (attendance.subjects.length) {
      const idx = new Map();
      for (const s of attendance.subjects) {
        if (normKey(s.code)) idx.set(normKey(s.code), s);
        if (normKey(s.subject)) idx.set(normKey(s.subject), s);
      }
      for (const c of courses) {
        const s = idx.get(normKey(c.code)) || idx.get(normKey(c.name));
        if (s) c.attendance = { held: s.held, attended: s.attended, percentage: s.percentage };
      }
    }

    // Subjects route empty/down → derive courses from attendance so the tab never goes blank
    if (!courses.length && attendance.subjects.length) {
      source = 'attendance';
      courses = attendance.subjects.map(s => ({
        id: null,
        code: s.code || '',
        name: s.subject,
        faculty: '',
        credits: null,
        subjectType: '',
        branchCode: '',
        semester: attendance.currentSemNo,
        classroomId: null,
        attendance: { held: s.held, attended: s.attended, percentage: s.percentage }
      }));
    }

    // Completed assignments feed the Assessments panel (real, scored rows)
    const assessments = completed.map(a => ({
      id: a.id,
      title: a.title,
      course: '',
      courseCode: '',
      type: 'Assignment',
      date: a.submittedAt || a.dueDate,
      maxMarks: a.maxMarks,
      score: a.marks,
      status: a.status || (a.isSubmitted ? 'Submitted' : ''),
      kind: 'assignment'
    }));

    // Handouts → content panel (best effort, capped at 6 subjects, needs classroomId)
    let contents = [];
    if (classroomId) {
      const sample = courses.filter(c => c.id != null).slice(0, 6);
      const results = await Promise.allSettled(sample.map(c => campxGet(
        `${ENDPOINTS.handouts}?subjectId=${encodeURIComponent(c.id)}&classroomId=${encodeURIComponent(classroomId)}`,
        token, { timeout: 12000, retries: 0, cookieString }
      )));
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        contents.push(...toContents(pickList(r.value)));
      }
    }

    return res.status(200).json({
      success: true,
      source,
      courses,
      assignments,       // active — actionable in the Assignments panel
      assessments,       // completed assignments (graded)
      content: contents, // handouts
      meta: {
        currentSemNo: attendance.currentSemNo ?? (semNo || null),
        classAverage: attendance.classAvg,
        overall: attendance.overall,
        endpoints: {
          subjects: '/student-api/subjects',
          activeAssignments: '/student-api/student-assignments/active-assignments',
          completedAssignments: '/student-api/student-assignments/completed-assignments',
          handouts: classroomId ? '/student-api/handouts' : null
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
