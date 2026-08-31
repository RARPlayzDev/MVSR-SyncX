import { CAMPX_ENDPOINTS, campxGet, pick } from './lib/campx.js';

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  try {
    const raw = await campxGet(CAMPX_ENDPOINTS.allSemesterAttendance, token, {
      timeout: 40000,
      retries: 2
    });

    // Normalize nested payload into a flat per-semester list
    const body = raw?.data && !Array.isArray(raw) ? raw.data : raw;

    let semesters = [];
    if (Array.isArray(body)) {
      semesters = body;
    } else if (body && Array.isArray(body.semesters)) {
      semesters = body.semesters;
    } else if (body && Array.isArray(body.attendance)) {
      semesters = body.attendance;
    }

    const subjects = [];
    const semWise = [];
    let totalHeld = 0;
    let totalAttended = 0;

    for (const sem of semesters) {
      const semName = pick(sem, ['semesterName', 'semester', 'semNo', 'semesterNo'], '');
      const semSubjects = (Array.isArray(sem.subjects) ? sem.subjects : [])
        .map(rawSub => {
          const held = parseFloat(pick(rawSub, ['held', 'totalClasses', 'classesConducted', 'totalHeld'], 0)) || 0;
          const attended = parseFloat(pick(rawSub, ['attended', 'classesAttended', 'totalAttended', 'present'], 0)) || 0;
          const subject = {
            code: pick(rawSub, ['subjectCode', 'subject_code', 'code'], ''),
            subject: pick(rawSub, ['subjectName', 'subject', 'name'], 'Unknown Subject'),
            held,
            attended,
            percentage: held > 0 ? (attended / held) * 100 : 0,
            history: Array.isArray(rawSub.history) ? rawSub.history : []
          };
          totalHeld += held;
          totalAttended += attended;
          return subject;
        });
      subjects.push(...semSubjects);
      semWise.push({ semester: semName, subjects: semSubjects });
    }

    // Optionally accept overall fields if server provides them directly
    const overallPct = pick(raw, ['overallPercentage', 'percentage'], null);

    return res.status(200).json({
      success: true,
      data: {
        overall: {
          percentage: overallPct != null ? parseFloat(overallPct) :
            (totalHeld > 0 ? (totalAttended / totalHeld) * 100 : 0),
          held: totalHeld,
          attended: totalAttended
        },
        subjects,
        semWise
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