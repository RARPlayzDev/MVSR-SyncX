import { CAMPX_BASE, CAMPX_ENDPOINTS, campxGet, campxPost, campxPostForm, pick } from './_lib/campx.js';
import https from 'node:https';

const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 50, timeout: 30000 });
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
   Submission (same function, ?action=upload|submit|delete|detail):
     POST /student-api/student-assignments/upload-submission-file
     POST /student-api/student-assignments          {assignmentId, fileKey, isSubmitted:true}
     POST /student-api/student-assignments/delete-submission
   The % overlay comes from the verified attendance endpoint.

   Response shape:
     { success, source, courses[], assignments[], assessments[],
       content[], meta: { currentSemNo, overall, endpoints } }
   ============================================================ */

// NOTE: assignment submission (upload / submit / delete) is served by this same
// function through ?action=... — see handleAssignmentAction below. Vercel Hobby
// allows only 12 Serverless Functions per deployment and every file under /api
// counts, so these actions deliberately live here (11 functions total).
// The uploaded bytes are forwarded in-memory (FormData -> fetch); this file
// contains no filesystem access at all.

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

    const st = str(it.status || meta.status, '').toLowerCase();

    // Faculty Question Paper file (attached to assignment)
    let qpUrl = str(
      meta.file?.url ||
      meta.resource?.url ||
      meta.attachment?.url ||
      meta.attachmentUrl ||
      meta.questionPaper?.url ||
      meta.questionPaperUrl ||
      it.questionPaper?.url ||
      it.questionPaperUrl ||
      it.attachmentUrl ||
      it.resource?.url ||
      meta.url ||
      ''
    );
    const qpKey = meta.file?.key || meta.resource?.key || meta.fileKey || meta.attachment?.key || it.questionPaper?.key || it.questionPaperKey || it.resource?.key || null;
    const qpName = str(meta.file?.originalFileName || meta.file?.name || meta.resource?.name || meta.title || 'Question Paper.pdf');
    if (!qpUrl && qpKey) {
      qpUrl = `${CAMPX_BASE}/student-api/resources/${encodeURIComponent(qpKey)}`;
    }

    // Student's submitted file (uploaded by student)
    const subRecord = it.studentAssignmentSubmission || it.submission || it.submissionFile;
    let subUrl = str(
      subRecord?.file?.url ||
      subRecord?.url ||
      it.submissionFile?.url ||
      (it.studentAssignmentSubmission ? it.file?.url : '') ||
      it.submissionUrl ||
      ''
    );
    const subKey = subRecord?.file?.key ||
      subRecord?.fileKey ||
      subRecord?.key ||
      it.submissionFile?.key ||
      (it.studentAssignmentSubmission ? it.file?.key : '') ||
      it.studentAssignmentSubmission?.fileKey ||
      null;
    const subName = str(
      subRecord?.file?.originalFileName ||
      subRecord?.file?.name ||
      subRecord?.name ||
      it.submissionFile?.name ||
      'submission.pdf'
    );
    if (!subUrl && subKey) {
      subUrl = `${CAMPX_BASE}/student-api/resources/${encodeURIComponent(subKey)}`;
    }

    // A student has submitted ONLY if there is a verified submission record,
    // a submitted file, an explicit submittedAt timestamp, or isSubmitted === true.
    // Crucial: meta.marks/maxMarks is NEVER treated as submitted!
    const hasStudentFile = Boolean(subUrl || subKey);
    const hasSubmissionRecord = Boolean(it.studentAssignmentSubmission && it.studentAssignmentSubmission.id != null);
    const isSub = Boolean(
      it.isSubmitted === true ||
      phase === 'completed' ||
      hasSubmissionRecord ||
      hasStudentFile ||
      Boolean(it.submittedAt) ||
      (st === 'submitted' || (st === 'completed' && (hasStudentFile || Boolean(it.submittedAt))))
    );

    const course = str(
      it.subjectName ||
      meta.subjectName ||
      it.courseName ||
      meta.courseName ||
      it.subject?.name ||
      meta.subject?.name ||
      it.subject?.subjectName ||
      meta.subject?.subjectName ||
      it.subject?.title ||
      meta.subject?.title ||
      it.classroomSubject?.name ||
      meta.classroomSubject?.name ||
      it.classroomSubject?.subject?.name ||
      meta.classroomSubject?.subject?.name ||
      it.classroomCourse?.name ||
      meta.classroomCourse?.name ||
      it.classroom?.name ||
      it.classroom?.subjectName ||
      it.course?.name ||
      meta.course?.name ||
      ''
    );
    const courseCode = str(
      it.subjectCode ||
      meta.subjectCode ||
      it.courseCode ||
      meta.courseCode ||
      it.subject?.code ||
      meta.subject?.code ||
      it.classroomSubject?.code ||
      meta.classroomSubject?.code ||
      it.classroomSubject?.subject?.code ||
      meta.classroomSubject?.subject?.code ||
      ''
    );
    const subjectId = it.subjectId ?? meta.subjectId ?? it.subject?.id ?? meta.subject?.id ?? null;
    const classroomId = it.classroomId ?? meta.classroomId ?? null;

    out.push({
      id,
      title,
      course,
      courseCode,
      subjectId,
      classroomId,
      status: str(it.status || meta.status, isSub ? 'Submitted' : 'Pending'),
      submissionType: str(meta.submissionType || it.submissionType, ''),
      isSubmitted: isSub,
      marks: it.studentMarks ?? subRecord?.marks ?? it.obtainedMarks ?? null, // earned marks only
      maxMarks: meta.maxMarks ?? meta.marks ?? it.maxMarks ?? null, // total possible marks
      startDate: it.submissionStartDate ?? meta.submissionStartDate ?? null,
      dueDate: it.submissionEndDate ?? meta.submissionEndDate ?? null,
      submissionsLeft: it.submissionsLeft ?? null,
      maxSubmissions: meta.maxSubmissions ?? null,
      submittedAt: it.submittedAt ?? subRecord?.createdAt ?? null,
      fileUrl: subUrl || qpUrl || '',
      fileKey: subKey || qpKey || null,
      fileName: subName || 'submission.pdf',
      qpUrl,
      qpKey,
      qpName,
      subUrl,
      subKey,
      subName,
      phase: isSub ? 'completed' : phase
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
    const title = str(pick(it, ['title', 'name', 'fileName', 'originalFileName'], ''));
    if (!title) continue;
    let url = str(it?.resource?.url, '')
      || str(it?.file?.url, '')
      || (Array.isArray(it.links) && it.links.length ? str(it.links[0], '') : '')
      || str(pick(it, ['url', 'link', 'fileUrl', 'attachmentUrl', 'documentUrl', 'downloadUrl'], ''), '');
    if (url && !url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('data:')) {
      url = `${CAMPX_BASE}${url.startsWith('/') ? '' : '/'}${url}`;
    } else if (!url && (it.resource?.key || it.key)) {
      const k = it.resource?.key || it.key;
      url = `${CAMPX_BASE}/student-api/resources/${encodeURIComponent(k)}`;
    }
    out.push({
      id: it.id ?? null,
      title,
      course: str(it.subjectName || it.courseName || '', ''),
      courseCode: str(it.subjectCode || it.courseCode || '', ''),
      type: 'Handout',
      url,
      updated: pick(it, ['updatedAt', 'createdAt'], null)
    });
  }
  return out;
}

// ---------- Verified attendance endpoint → course % overlay ---------------
async function fetchAttendance(token, cookieString, semNo) {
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

// ---------- Assignment submission actions (POST ?action=...) -----------------
const MAX_FILE_BYTES = 3.2 * 1024 * 1024; // base64 inflation + ~4.5 MB body cap

const badRequest = (error) => ({ status: 400, body: { error } });

async function handleAssignmentAction(action, body, token, cookieString) {
  // upload: multipart forwarded in-memory, returns the CampX file key
  if (action === 'upload') {
    const { assignmentId, fileName, mime, dataBase64 } = body;
    if (assignmentId == null || assignmentId === '' || !fileName || !dataBase64) {
      return badRequest('assignmentId, fileName and dataBase64 are required');
    }
    const buf = Buffer.from(String(dataBase64), 'base64');
    if (!buf.length) return badRequest('File is empty');
    if (buf.length > MAX_FILE_BYTES) {
      return { status: 413, body: { error: `File too large (${(buf.length / 1048576).toFixed(1)} MB). Max 3.2 MB.` } };
    }
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mime || 'application/octet-stream' }), String(fileName));
    form.append('assignmentId', String(assignmentId)); // FormData sends strings (matches the web app)
    const data = await campxPostForm(
      `${CAMPX_BASE}/student-api/student-assignments/upload-submission-file`,
      form, token, { cookieString, timeout: 60000 }
    );
    const key = (data && typeof data === 'object' && (data.key ?? data?.data?.key)) || null;
    if (!key) return { status: 502, body: { error: 'CampX accepted the upload but returned no file key' } };
    return { status: 200, body: { success: true, key, data } };
  }

  // submit: { assignmentId, fileKey, isSubmitted: true }
  if (action === 'submit') {
    const { assignmentId, fileKey } = body;
    if (assignmentId == null || assignmentId === '' || !fileKey) {
      return badRequest('assignmentId and fileKey are required');
    }
    const data = await campxPost(`${CAMPX_BASE}/student-api/student-assignments`,
      { assignmentId: String(assignmentId), fileKey, isSubmitted: true },
      token, { cookieString, timeout: 20000 });
    return { status: 200, body: { success: true, data } };
  }

  // delete: { assignmentId }
  if (action === 'delete') {
    const { assignmentId } = body;
    if (assignmentId == null || assignmentId === '') return badRequest('assignmentId is required');
    const data = await campxPost(`${CAMPX_BASE}/student-api/student-assignments/delete-submission`,
      { assignmentId: String(assignmentId) }, token, { cookieString, timeout: 20000 });
    return { status: 200, body: { success: true, data } };
  }

  return badRequest('Unknown action. Use ?action=detail|upload|submit|delete');
}

function assignmentError(res, error) {
  if (error?.code === 'SESSION_EXPIRED') {
    return res.status(401).json({ error: 'Session expired', sessionExpired: true });
  }
  const status = error?.cause?.response?.status ?? null;
  console.error('[assignment]', error.message);
  return status
    ? res.status(502).json({ error: `CampX rejected the request (${status}). Try again.` })
    : res.status(502).json({ error: 'Could not reach CampX. Try again.' });
}

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  const cookieString = req.headers['x-campx-cookies'] || null;
  const action = String(req.query.action || '');

  // ---- POST ?action=upload|submit|delete (assignment submission) ----
  if (req.method === 'POST') {
    try {
      const out = await handleAssignmentAction(action, req.body || {}, token, cookieString);
      return res.status(out.status).json(out.body);
    } catch (error) {
      return assignmentError(res, error);
    }
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  // ---- GET ?action=detail&id=... (one assignment) ----
  if (action === 'detail') {
    const id = req.query.id;
    if (id == null || id === '') return res.status(400).json({ error: 'id required' });
    try {
      const data = await campxGet(`${CAMPX_BASE}/student-api/student-assignments/${encodeURIComponent(id)}`,
        token, { timeout: 20000, retries: 0, cookieString });
      return res.status(200).json({ success: true, data });
    } catch (error) {
      return assignmentError(res, error);
    }
  }

  // ---- GET ?action=units&subjectId=... (units, topics, handouts for course) ----
  if (action === 'units' || action === 'course-details') {
    const subjectId = req.query.subjectId;
    const classroomId = req.query.classroomId;
    const masterCourseId = req.query.masterCourseId || subjectId;
    try {
      const [unitsRaw, detailsRaw, handoutsRaw] = await Promise.allSettled([
        masterCourseId ? settle(campxGet(`${CAMPX_BASE}/student-api/subject-units/with-topics?masterCourseId=${encodeURIComponent(masterCourseId)}`, token, { timeout: 15000, cookieString })) : Promise.resolve(null),
        subjectId ? settle(campxGet(`${CAMPX_BASE}/student-api/subjects/${encodeURIComponent(subjectId)}/details`, token, { timeout: 15000, cookieString })) : Promise.resolve(null),
        (subjectId && classroomId) ? settle(campxGet(`${CAMPX_BASE}/student-api/handouts?subjectId=${encodeURIComponent(subjectId)}&classroomId=${encodeURIComponent(classroomId)}`, token, { timeout: 15000, cookieString })) : Promise.resolve(null)
      ]);

      const units = pickList(unitsRaw.status === 'fulfilled' ? unitsRaw.value : null);
      const details = detailsRaw.status === 'fulfilled' ? (detailsRaw.value?.data || detailsRaw.value) : null;
      const handouts = toContents(pickList(handoutsRaw.status === 'fulfilled' ? handoutsRaw.value : null));

      return res.status(200).json({
        success: true,
        units: units || [],
        details: details || null,
        handouts: handouts || []
      });
    } catch (error) {
      return assignmentError(res, error);
    }
  }

  try {
    const semNo = req.query.semNo || null;
    const classroomId = req.query.classroomId || null;

    const subjectsUrl = ENDPOINTS.subjects + (semNo ? `?semNo=${encodeURIComponent(semNo)}` : '');
    const withType = (base) => `${base}?assignmentType=Integrated`;

    const [
      subjectsRaw,
      activeRaw,
      activeRawPlain,
      completedRaw,
      completedRawPlain,
      allAssignmentsRaw,
      attendance
    ] = await Promise.all([
      settle(campxGet(subjectsUrl, token, { timeout: 15000, retries: 0, cookieString })),
      settle(campxGet(withType(ENDPOINTS.activeAssignments), token, { timeout: 15000, retries: 0, cookieString })),
      settle(campxGet(ENDPOINTS.activeAssignments, token, { timeout: 15000, retries: 0, cookieString })),
      settle(campxGet(withType(ENDPOINTS.completedAssignments), token, { timeout: 15000, retries: 0, cookieString })),
      settle(campxGet(ENDPOINTS.completedAssignments, token, { timeout: 15000, retries: 0, cookieString })),
      settle(campxGet(`${CAMPX_BASE}/student-api/student-assignments`, token, { timeout: 15000, retries: 0, cookieString })),
      fetchAttendance(token, cookieString)
    ]);

    // Everything failed → real error (not an empty 200)
    if (subjectsRaw == null && activeRaw == null && completedRaw == null && !attendance.subjects.length) {
      throw new Error('All CampX learning endpoints unreachable');
    }

    let courses = toCourses(pickList(subjectsRaw));
    const rawAll = [
      ...toAssignments(pickList(activeRaw), 'active'),
      ...toAssignments(pickList(activeRawPlain), 'active'),
      ...toAssignments(pickList(completedRaw), 'completed'),
      ...toAssignments(pickList(completedRawPlain), 'completed'),
      ...toAssignments(pickList(allAssignmentsRaw), 'active')
    ];

    const assMap = new Map();
    for (const a of rawAll) {
      if (!assMap.has(a.id) || (a.isSubmitted && !assMap.get(a.id).isSubmitted)) {
        assMap.set(a.id, a);
      }
    }
    const allUnique = [...assMap.values()];
    const assignments = allUnique.filter(a => !a.isSubmitted && a.phase !== 'completed');
    const completed = allUnique.filter(a => a.isSubmitted || a.phase === 'completed');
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

    // Enrich assignments with course names from subjects/courses
    const resolveCourse = (a) => {
      const text = `${a.title || ''} ${a.fileName || ''} ${a.fileUrl || ''}`.toLowerCase();
      // 1. Precise subject detection from assignment title, file, or description
      if (/\b(?:dbms|database)\b/i.test(text)) return 'Database Management Systems';
      if (/\b(?:ds|data\s*structures?)\b/i.test(text) || text.includes('ds-using-c')) return 'Data Structures using C';
      if (/\b(?:comp|coam|organization|microprocessor)\b/i.test(text) || text.includes('comp-assignment')) return 'Computer Organization and Microprocessor';
      if (/\b(?:dm|discrete|math(?:ematics)?)\b/i.test(text)) return 'Discrete Mathematics';
      if (/\b(?:evs|environmental)\b/i.test(text)) return 'Environmental Science';
      if (/\b(?:logic|switching)\b/i.test(text)) return 'Logic and Switching Theory';

      // 2. Check if a course name appears in text
      for (const c of courses) {
        if (!c.name) continue;
        const cn = c.name.toLowerCase();
        if (text.includes(cn)) return c.name;
      }

      // 3. Match by code
      if (a.courseCode) {
        const m = courses.find(c => c.code && c.code.toLowerCase() === a.courseCode.toLowerCase());
        if (m && m.name) return m.name;
      }

      // 4. Match by real subjectId (NOT classroomId!)
      if (a.subjectId != null) {
        const m = courses.find(c => c.id === a.subjectId || c.subjectId === a.subjectId);
        if (m && m.name) return m.name;
      }

      if (a.course && a.course.trim() && !/logic and switching/i.test(a.course)) return a.course.trim();
      return a.courseCode || '';
    };

    for (const a of allUnique) {
      if (!a.course) {
        a.course = resolveCourse(a);
      }
    }

    // Completed assignments feed the Assessments panel (real, scored rows)
    const assessments = completed.map(a => ({
      id: a.id,
      title: a.title,
      course: a.course || '',
      courseCode: a.courseCode || '',
      type: 'Assignment',
      date: a.submittedAt || a.dueDate,
      maxMarks: a.maxMarks,
      score: a.marks,
      status: a.status || (a.isSubmitted ? 'Submitted' : ''),
      fileUrl: a.fileUrl || '',
      fileKey: a.fileKey || '',
      fileName: a.fileName || '',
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
      for (let i = 0; i < sample.length; i++) {
        const r = results[i];
        if (r.status !== 'fulfilled') continue;
        const parsed = toContents(pickList(r.value));
        parsed.forEach(p => {
          if (!p.course) p.course = sample[i].name || '';
          if (!p.courseCode) p.courseCode = sample[i].code || '';
        });
        contents.push(...parsed);
      }
    }

    return res.status(200).json({
      success: true,
      source,
      courses,
      assignments,       // active — actionable in the Assignments panel
      completed,         // completed submissions with fileUrl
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
