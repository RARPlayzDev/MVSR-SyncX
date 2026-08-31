import { CAMPX_ENDPOINTS, campxGet, pick } from './lib/campx.js';

// Adaptive normalizer for the my-secondary-attendance payload.
// CampX returns per-subject attendance; we accept several known layouts.
function normalizeSecondary(raw) {
  // Unwrap the CampX response wrapper — handles both { data: {...} } and { data: [...] }
  let body = raw;
  if (raw && raw.data && typeof raw.data === 'object') {
    body = raw.data;
  }
  const subjects = [];
  let totalHeld = 0, totalAttended = 0;

  const list = Array.isArray(body)
    ? body
    : Array.isArray(body?.subjects) ? body.subjects
    : Array.isArray(body?.attendance) ? body.attendance
    : Array.isArray(body?.subjectAttendance) ? body.subjectAttendance
    : Array.isArray(body?.details) ? body.details
    : Array.isArray(body?.data) ? body.data // nested data array
    : Array.isArray(body?.records) ? body.records
    : Array.isArray(body?.classAttendance) ? body.classAttendance
    : [];

  // Object-of-objects layout: { "CS301": { held: .., attended: .. }, ... }
  if (!list.length && body && typeof body === 'object') {
    for (const [key, val] of Object.entries(body)) {
      if (val && typeof val === 'object' && (val.held != null || val.attended != null || val.totalClasses != null)) {
        list.push({ subjectCode: key, ...val });
      }
    }
  }

  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const held = parseFloat(pick(s, ['held', 'totalClasses', 'classesConducted', 'totalHeld', 'total'], 0)) || 0;
    const attended = parseFloat(pick(s, ['attended', 'classesAttended', 'totalAttended', 'present', 'attendedCount'], 0)) || 0;
    totalHeld += held;
    totalAttended += attended;
    subjects.push({
      code: pick(s, ['subjectCode', 'subject_code', 'code', 'courseCode'], ''),
      subject: pick(s, ['subjectName', 'subject', 'name', 'courseName', 'courseTitle'], 'Unknown Subject'),
      held,
      attended,
      percentage: held > 0 ? (attended / held) * 100 : 0,
      history: Array.isArray(s.history) ? s.history : (Array.isArray(s.attendanceDetails) ? s.attendanceDetails : [])
    });
  }
  return { subjects, totalHeld, totalAttended };
}

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  try {
    // 1. All-semester selector → { currentSemNo, semNos }
    const selector = await campxGet(CAMPX_ENDPOINTS.allSemesterAttendance, token, { timeout: 12000, retries: 0 });
    const currentSemNo = selector?.currentSemNo ?? selector?.data?.currentSemNo ?? null;
    const semNos = (selector?.semNos || selector?.data?.semNos || [currentSemNo].filter(Boolean));

    // 2. Resolve classroomId: query param → student profile
    let classroomId = req.query.classroomId || null;
    if (!classroomId) {
      try {
        const prof = await campxGet(CAMPX_ENDPOINTS.myProfile, token, { timeout: 30000, retries: 1 });
        classroomId = prof?.student?.classroomId ?? prof?.classroomId ?? prof?.data?.student?.classroomId ?? null;
      } catch { /* best effort */ }
    }

    // 3. Real per-subject data lives in my-secondary-attendance
    const semWise = [];
    const allSubjects = [];
    let totalHeld = 0, totalAttended = 0;

    if (classroomId && semNos.length) {
      const results = await Promise.allSettled(
        semNos.map(semNo => campxGet(
          `${CAMPX_ENDPOINTS.secondaryAttendance}?classroomId=${classroomId}&semNo=${semNo}`,
          token, { timeout: 25000, retries: 1 }
        ))
      );
      const errors = [];
      results.forEach((r, i) => {
        if (r.status !== 'fulfilled') {
          console.error(`[attendance] semNo=${semNos[i]} failed:`, r.reason?.message || r.reason);
          errors.push({ semNo: semNos[i], error: r.reason?.message || String(r.reason) });
          return;
        }
        const { subjects, totalHeld: h, totalAttended: a } = normalizeSecondary(r.value);
        if (!subjects.length) {
          console.warn(`[attendance] semNo=${semNos[i]} normalized to 0 subjects. Raw keys:`, Object.keys(r.value || {}));
        }
        totalHeld += h;
        totalAttended += a;
        allSubjects.push(...subjects);
        semWise.push({ semester: semNos[i], subjects });
      });
    } else if (!classroomId) {
      // Fallback: try all-semester payload itself in case it carries subjects
      const { subjects, totalHeld: h, totalAttended: a } = normalizeSecondary(selector);
      totalHeld += h; totalAttended += a;
      allSubjects.push(...subjects);
      semWise.push({ semester: currentSemNo, subjects });
    }

    return res.status(200).json({
      success: true,
      data: {
        currentSemNo,
        overall: {
          percentage: totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0,
          held: totalHeld,
          attended: totalAttended
        },
        subjects: allSubjects,
        semWise,
        _debug: {
          classroomId,
          semNos,
          subjectCount: allSubjects.length,
          errors: typeof errors !== 'undefined' ? errors : []
        }
      }
    });
  } catch (error) {
    if (error.code === 'SESSION_EXPIRED') {
      return res.status(401).json({ error: 'Session expired', sessionExpired: true });
    }
    console.error('[attendance]', error.message);
    return res.status(500).json({ error: 'Failed to fetch attendance from CampX. Service temporarily unavailable.' });
  }
}