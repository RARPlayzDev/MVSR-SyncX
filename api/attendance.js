import { CAMPX_ENDPOINTS, campxGet, pick } from './lib/campx.js';

// Verified real shape of my-all-semester-attendance (from live probing):
// {
//   semNo: 3,
//   overallAttendance: 87.5,        // number, percent
//   classAverage: 81.2,             // number, percent
//   subjects: [ { subjectName, present, numberOfClasses, percentage } ]
// }
// Supports optional ?semNo=N. Single call — no secondary-attendance chain needed.
export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  try {
    const semQ = req.query.semNo ? `?semNo=${encodeURIComponent(req.query.semNo)}` : '';
    const raw = await campxGet(
      `${CAMPX_ENDPOINTS.allSemesterAttendance}${semQ}`,
      token, { timeout: 20000, retries: 0 }
    );

    const body = raw && raw.data && !Array.isArray(raw.data) && typeof raw.data === 'object' ? raw.data : raw;

    const currentSemNo = body?.semNo ?? body?.currentSemNo ?? null;
    const list = Array.isArray(body?.subjects) ? body.subjects : [];

    const subjects = [];
    let totalHeld = 0, totalAttended = 0;
    for (const s of list) {
      if (!s || typeof s !== 'object') continue;
      const held = parseFloat(pick(s, ['numberOfClasses', 'totalClasses', 'held', 'totalHeld', 'total'], 0)) || 0;
      const attended = parseFloat(pick(s, ['present', 'attended', 'classesAttended', 'totalAttended'], 0)) || 0;
      totalHeld += held;
      totalAttended += attended;
      subjects.push({
        code: pick(s, ['subjectCode', 'code', 'courseCode'], ''),
        subject: pick(s, ['subjectName', 'subject', 'name', 'courseName'], 'Unknown Subject'),
        held,
        attended,
        percentage: s.percentage != null ? parseFloat(s.percentage) : (held > 0 ? (attended / held) * 100 : 0),
        history: [] // per-date marks come from classroom-timetables instead
      });
    }

    // Trust CampX's own overall number when present, else compute from sums
    const overallPct = body?.overallAttendance != null
      ? parseFloat(body.overallAttendance)
      : (totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0);

    return res.status(200).json({
      success: true,
      data: {
        currentSemNo,
        classAverage: body?.classAverage != null ? parseFloat(body.classAverage) : null,
        overall: {
          percentage: overallPct,
          held: totalHeld,
          attended: totalAttended
        },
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
