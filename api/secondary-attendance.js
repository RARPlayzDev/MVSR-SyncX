import { CAMPX_ENDPOINTS, campxGet, pick } from './_lib/campx.js';

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  const cookieString = req.headers['x-campx-cookies'] || null;
  const classroomId = req.query.classroomId;
  const semNo = req.query.semNo;

  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });
  if (!classroomId || !semNo) return res.status(400).json({ error: 'classroomId and semNo query params are required' });

  try {
    const url = `${CAMPX_ENDPOINTS.secondaryAttendance}?classroomId=${encodeURIComponent(classroomId)}&semNo=${encodeURIComponent(semNo)}`;
    const raw = await campxGet(url, token, { timeout: 40000, retries: 2, cookieString });

    // Normalize nested payload into a flat subject list with optional history
    let body = raw;
    if (raw && raw.data && typeof raw.data === 'object') {
      body = raw.data;
    }
    const subjects = (Array.isArray(body) ? body : Array.isArray(body?.subjects) ? body.subjects : Array.isArray(body?.data) ? body.data : Array.isArray(body?.attendance) ? body.attendance : Array.isArray(body?.records) ? body.records : [])
      .map(rawSub => {
        const held = parseFloat(pick(rawSub, ['held', 'totalClasses', 'classesConducted', 'totalHeld'], 0)) || 0;
        const attended = parseFloat(pick(rawSub, ['attended', 'classesAttended', 'totalAttended', 'present'], 0)) || 0;
        return {
          code: pick(rawSub, ['subjectCode', 'subject_code', 'code'], ''),
          subject: pick(rawSub, ['subjectName', 'subject', 'name'], 'Unknown Subject'),
          held,
          attended,
          percentage: held > 0 ? (attended / held) * 100 : 0,
          history: Array.isArray(rawSub.history) ? rawSub.history : []
        };
      });

    const totalHeld = subjects.reduce((sum, s) => sum + s.held, 0);
    const totalAttended = subjects.reduce((sum, s) => sum + s.attended, 0);

    return res.status(200).json({
      success: true,
      classroomId,
      semNo,
      data: {
        overall: {
          percentage: totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0,
          held: totalHeld,
          attended: totalAttended
        },
        subjects
      }
    });
  } catch (error) {
    if (error.code === 'SESSION_EXPIRED') {
      return res.status(401).json({ error: 'Session expired', sessionExpired: true });
    }
    console.error('[secondary-attendance]', error.message);
    return res.status(500).json({ error: 'Failed to fetch secondary attendance from CampX.' });
  }
}