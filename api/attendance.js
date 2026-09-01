import { CAMPX_ENDPOINTS, campxGet } from './lib/campx.js';

/**
 * Attendance endpoint — mirrors the working fetch-attendance.js approach:
 * 1. GET my-all-semester-attendance (no semNo) → get semNos list
 * 2. GET my-all-semester-attendance?semNo=N for each semester → get subjects
 *
 * CampX response format:
 * { semNo, overallAttendance, classAverage, subjects: [{ subjectName, present, numberOfClasses, percentage }] }
 */
export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  const cookieString = req.headers['x-campx-cookies'] || null;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  const campxOpts = { cookieString };

  try {
    // Step 1: Get semester list (no semNo param → returns { currentSemNo, semNos })
    const selector = await campxGet(CAMPX_ENDPOINTS.allSemesterAttendance, token, { timeout: 15000, retries: 0, ...campxOpts });
    const currentSemNo = selector?.currentSemNo ?? selector?.data?.currentSemNo ?? null;
    const semNos = selector?.semNos || selector?.data?.semNos || [currentSemNo].filter(Boolean);

    // Step 2: Fetch each semester's subjects via ?semNo=N
    const semWise = [];
    const allSubjects = [];
    let totalHeld = 0, totalAttended = 0;
    let classAverage = 0;

    if (semNos.length) {
      const results = await Promise.allSettled(
        semNos.map(semNo => campxGet(
          `${CAMPX_ENDPOINTS.allSemesterAttendance}?semNo=${semNo}`,
          token, { timeout: 25000, retries: 1, ...campxOpts }
        ))
      );

      results.forEach((r, i) => {
        const semNo = semNos[i];
        if (r.status !== 'fulfilled') {
          console.error(`[attendance] semNo=${semNo} failed:`, r.reason?.message);
          return;
        }

        // Unwrap { data: ... } if present
        const raw = r.value;
        const body = (raw && raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) ? raw.data : raw;
        if (!body || typeof body !== 'object') return;

        const rawSubjects = Array.isArray(body.subjects) ? body.subjects : [];
        const subjects = rawSubjects.map(s => ({
          code: s.subjectCode || s.code || '',
          subject: s.subjectName || s.subject || s.name || 'Unknown Subject',
          held: parseFloat(s.numberOfClasses) || 0,
          attended: parseFloat(s.present) || 0,
          percentage: parseFloat(s.percentage) || 0,
          history: []
        }));

        const semHeld = subjects.reduce((sum, s) => sum + s.held, 0);
        const semAttended = subjects.reduce((sum, s) => sum + s.attended, 0);
        totalHeld += semHeld;
        totalAttended += semAttended;
        allSubjects.push(...subjects);
        semWise.push({ semester: semNo, subjects });

        if (body.classAverage) classAverage = parseFloat(body.classAverage) || 0;
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        currentSemNo,
        overall: {
          percentage: totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0,
          held: totalHeld,
          attended: totalAttended,
          classAverage
        },
        subjects: allSubjects,
        semWise
      }
    });
  } catch (error) {
    if (error.code === 'SESSION_EXPIRED') {
      return res.status(401).json({ error: 'Session expired', sessionExpired: true });
    }
    console.error('[attendance]', error.message);
    return res.status(500).json({ error: 'Failed to fetch attendance from CampX.' });
  }
}
