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

function extractSemNos(selector, fallbackSem) {
  const raw = selector?.semNos || selector?.data?.semNos || [];
  const set = new Set();
  if (Array.isArray(raw)) {
    for (const n of raw) {
      const num = parseInt(n, 10);
      if (Number.isFinite(num) && num > 0) set.add(num);
    }
  }
  if (fallbackSem && Number.isFinite(Number(fallbackSem)) && Number(fallbackSem) > 0) {
    set.add(Number(fallbackSem));
  }
  return [...set].sort((a, b) => a - b);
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
  const explicitSem = req.query.explicit === '1' || req.query.explicit === 'true';
  const classroomId = req.query.classroomId || null;

  try {
    let subjects = [];
    let overallPct = null;
    let classAvg = null;
    let currentSemNo = requestedSemNo;
    let activeSemNo = requestedSemNo;
    let semNos = [];

    // 1. Fetch selector + target semester in parallel when semNo is supplied
    const [selectorRes, targetRes] = await Promise.allSettled([
      campxGet(CAMPX_ENDPOINTS.allSemesterAttendance, token, { timeout: 12000, retries: 0, cookieString }),
      requestedSemNo
        ? campxGet(`${CAMPX_ENDPOINTS.allSemesterAttendance}?semNo=${encodeURIComponent(requestedSemNo)}`, token, { timeout: 15000, retries: 0, cookieString })
        : Promise.resolve(null)
    ]);

    const selector = selectorRes.status === 'fulfilled' ? selectorRes.value : null;
    const sel = normalizeSubjectList(selector);
    currentSemNo = sel.semNo || currentSemNo;
    semNos = extractSemNos(selector, currentSemNo || requestedSemNo);

    if (requestedSemNo && targetRes.status === 'fulfilled' && targetRes.value) {
      const parsed = normalizeSubjectList(targetRes.value);
      subjects = parsed.subjects;
      overallPct = parsed.overall;
      classAvg = parsed.classAvg;
      activeSemNo = parsed.semNo || requestedSemNo;
    }

    // If user explicitly picked a semester (e.g. Semester 4), return ONLY that semester's data (even if empty)
    if (requestedSemNo && explicitSem) {
      const totalHeld = subjects.reduce((a, s) => a + s.held, 0);
      const totalAttended = subjects.reduce((a, s) => a + s.attended, 0);
      if (overallPct == null) overallPct = totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0;

      return res.status(200).json({
        success: true,
        data: {
          currentSemNo: currentSemNo || requestedSemNo,
          activeSemNo: requestedSemNo,
          semNos: semNos.length ? semNos : [requestedSemNo],
          classAverage: classAvg,
          overall: { percentage: overallPct, held: totalHeld, attended: totalAttended },
          subjects,
          semWise: [{ semester: `Semester ${requestedSemNo}`, semNo: requestedSemNo, subjects }]
        }
      });
    }

    // 2. Initial / auto load: if target semester wasn't fetched or is empty (e.g. newly promoted to Sem 4),
    //    try currentSemNo first, then walk backwards through semNos to find the latest non-empty semester
    //    WITHOUT ever merging multiple semesters together.
    if (!subjects.length) {
      const candidates = [...new Set([
        ...(currentSemNo ? [currentSemNo] : []),
        ...[...semNos].reverse()
      ])].filter(n => n !== requestedSemNo);

      for (const n of candidates) {
        const r = await campxGet(
          `${CAMPX_ENDPOINTS.allSemesterAttendance}?semNo=${encodeURIComponent(n)}`,
          token, { timeout: 15000, retries: 0, cookieString }
        ).catch(() => null);
        if (!r) continue;
        const parsed = normalizeSubjectList(r);
        if (parsed.subjects.length) {
          subjects = parsed.subjects;
          overallPct = parsed.overall;
          classAvg = parsed.classAvg;
          activeSemNo = parsed.semNo || n;
          break;
        }
      }
    }

    // 3. Secondary fallback: per-classroom attendance ONLY for activeSemNo if still empty
    if (!subjects.length) {
      let cId = classroomId;
      if (!cId) {
        const prof = await campxGet(CAMPX_ENDPOINTS.myProfile, token, { timeout: 15000, retries: 0, cookieString }).catch(() => null);
        cId = prof?.student?.classroomId ?? prof?.classroomId ?? prof?.data?.student?.classroomId ?? null;
      }
      const fallbackSem = activeSemNo || currentSemNo || semNos[semNos.length - 1];
      if (cId && fallbackSem) {
        const r = await campxGet(
          `${CAMPX_ENDPOINTS.secondaryAttendance}?classroomId=${cId}&semNo=${encodeURIComponent(fallbackSem)}`,
          token, { timeout: 20000, retries: 0, cookieString }
        ).catch(() => null);
        if (r) {
          const parsed = normalizeSubjectList(r);
          if (parsed.subjects.length) {
            subjects = parsed.subjects;
            activeSemNo = parsed.semNo || fallbackSem;
          }
        }
      }
    }

    const totalHeld = subjects.reduce((a, s) => a + s.held, 0);
    const totalAttended = subjects.reduce((a, s) => a + s.attended, 0);
    if (overallPct == null) overallPct = totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0;
    const resolvedSem = activeSemNo || currentSemNo || (semNos.length ? semNos[semNos.length - 1] : null);

    return res.status(200).json({
      success: true,
      data: {
        currentSemNo: currentSemNo || resolvedSem,
        activeSemNo: resolvedSem,
        semNos: semNos.length ? semNos : (resolvedSem ? [resolvedSem] : []),
        classAverage: classAvg,
        overall: { percentage: overallPct, held: totalHeld, attended: totalAttended },
        subjects,
        semWise: resolvedSem
          ? [{ semester: `Semester ${resolvedSem}`, semNo: resolvedSem, subjects }]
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
