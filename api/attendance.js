import { CAMPX_ENDPOINTS, campxGet, pick } from './_lib/campx.js';

// Adaptive attendance fetcher.
// Verified by live probing:
//   - my-all-semester-attendance            → { currentSemNo, semNos } (selector only!)
//   - my-all-semester-attendance?semNo=N    → { semNo, overallAttendance, classAverage,
//                                               subjects: [{ subjectName, present, numberOfClasses, percentage }] }
//   - my-secondary-attendance?classroomId&semNo → per-subject fallback
export function normalizeSubjectList(raw) {
  const body = raw && raw.data && !Array.isArray(raw.data) && typeof raw.data === 'object' ? raw.data : raw;
  if (!body || typeof body !== 'object') return { subjects: [], semNo: null, overall: null, classAvg: null };

  let list = Array.isArray(body.subjects) ? body.subjects
    : Array.isArray(body.attendance) ? body.attendance
    : Array.isArray(body.subjectAttendance) ? body.subjectAttendance
    : Array.isArray(body.details) ? body.details
    : [];

  // Object-of-objects layout: { "CS301": { held, attended } }
  if (!list.length && body && typeof body === 'object') {
    for (const [key, val] of Object.entries(body)) {
      if (val && typeof val === 'object' && (val.held != null || val.attended != null || val.numberOfClasses != null || val.totalClasses != null)) {
        list.push({ subjectCode: key, ...val });
      }
    }
  }

  const subjects = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const held = parseFloat(pick(s, ['numberOfClasses', 'totalClasses', 'held', 'classesConducted', 'totalHeld', 'total'], 0)) || 0;
    const attended = parseFloat(pick(s, ['present', 'attended', 'classesAttended', 'totalAttended'], 0)) || 0;
    if (!held && !attended) continue;
    subjects.push({
      code: pick(s, ['subjectCode', 'code', 'courseCode'], ''),
      subject: pick(s, ['subjectName', 'subject', 'name', 'courseName'], 'Unknown Subject'),
      held,
      attended,
      percentage: s.percentage != null ? parseFloat(s.percentage) : (held > 0 ? (attended / held) * 100 : 0),
      history: []
    });
  }
  return {
    subjects,
    semNo: body?.semNo ?? body?.currentSemNo ?? null,
    overall: body?.overallAttendance != null ? parseFloat(body.overallAttendance) : null,
    classAvg: body?.classAverage != null ? parseFloat(body.classAverage) : null
  };
}

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  const cookieString = req.headers['x-campx-cookies'] || null;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  const requestedSemNo = req.query.semNo ? parseInt(req.query.semNo, 10) : null;
  const classroomId = req.query.classroomId || null;

  try {
    let subjects = [];
    let overallPct = null;
    let classAvg = null;
    let currentSemNo = requestedSemNo;

    // Fast-path: When semNo is supplied by client, hit target semester directly!
    // This turns a sequential 2-roundtrip delay into a single 150ms roundtrip.
    if (requestedSemNo) {
      const [targetRes, selectorRes] = await Promise.allSettled([
        campxGet(`${CAMPX_ENDPOINTS.allSemesterAttendance}?semNo=${encodeURIComponent(requestedSemNo)}`, token, { timeout: 15000, retries: 0, cookieString }),
        campxGet(CAMPX_ENDPOINTS.allSemesterAttendance, token, { timeout: 15000, retries: 0, cookieString })
      ]);

      if (targetRes.status === 'fulfilled' && targetRes.value) {
        const parsed = normalizeSubjectList(targetRes.value);
        if (parsed.subjects.length) {
          subjects = parsed.subjects;
          overallPct = parsed.overall;
          classAvg = parsed.classAvg;
          currentSemNo = parsed.semNo || requestedSemNo;
        }
      }

      // If target semester returned subject data, respond IMMEDIATELY!
      if (subjects.length > 0) {
        const totalHeld = subjects.reduce((a, s) => a + s.held, 0);
        const totalAttended = subjects.reduce((a, s) => a + s.attended, 0);
        if (overallPct == null) overallPct = totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0;

        return res.status(200).json({
          success: true,
          data: {
            currentSemNo,
            classAverage: classAvg,
            overall: { percentage: overallPct, held: totalHeld, attended: totalAttended },
            subjects,
            semWise: [{ semester: currentSemNo ? `Semester ${currentSemNo}` : 'Current Semester', subjects }]
          }
        });
      }
    }

    // Standard fallback path: get selector first, then fetch semesters
    const selector = await campxGet(CAMPX_ENDPOINTS.allSemesterAttendance, token, { timeout: 12000, retries: 0, cookieString });
    const sel = normalizeSubjectList(selector);
    currentSemNo = sel.semNo || currentSemNo;
    const semNos = (selector?.semNos || selector?.data?.semNos || [currentSemNo].filter(Boolean));

    if (semNos.length) {
      const results = await Promise.allSettled(
        semNos.map(n => campxGet(
          `${CAMPX_ENDPOINTS.allSemesterAttendance}?semNo=${encodeURIComponent(n)}`,
          token, { timeout: 20000, retries: 0, cookieString }
        ))
      );
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        const parsed = normalizeSubjectList(r.value);
        if (parsed.subjects.length) {
          subjects.push(...parsed.subjects);
          if (parsed.overall != null && parsed.semNo === currentSemNo) overallPct = parsed.overall;
          if (parsed.classAvg != null && parsed.semNo === currentSemNo) classAvg = parsed.classAvg;
        }
      }
    }

    // Secondary fallback: per-classroom attendance if still empty
    if (!subjects.length) {
      let cId = classroomId;
      if (!cId) {
        const prof = await campxGet(CAMPX_ENDPOINTS.myProfile, token, { timeout: 20000, retries: 0, cookieString }).catch(() => null);
        cId = prof?.student?.classroomId ?? prof?.classroomId ?? prof?.data?.student?.classroomId ?? null;
      }
      if (cId && semNos.length) {
        const results = await Promise.allSettled(
          semNos.map(n => campxGet(
            `${CAMPX_ENDPOINTS.secondaryAttendance}?classroomId=${cId}&semNo=${encodeURIComponent(n)}`,
            token, { timeout: 25000, retries: 0, cookieString }
          ))
        );
        for (const r of results) {
          if (r.status !== 'fulfilled') continue;
          subjects.push(...normalizeSubjectList(r.value).subjects);
        }
      }
    }

    const totalHeld = subjects.reduce((a, s) => a + s.held, 0);
    const totalAttended = subjects.reduce((a, s) => a + s.attended, 0);
    if (overallPct == null) overallPct = totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0;

    return res.status(200).json({
      success: true,
      data: {
        currentSemNo,
        classAverage: classAvg,
        overall: { percentage: overallPct, held: totalHeld, attended: totalAttended },
        subjects,
        semWise: subjects.length
          ? [{ semester: currentSemNo ? `Semester ${currentSemNo}` : 'Current Semester', subjects }]
          : []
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
