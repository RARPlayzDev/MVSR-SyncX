import { CAMPX_ENDPOINTS, campxGet, extractClassroom } from './_lib/campx.js';

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  const cookieString = req.headers['x-campx-cookies'] || null;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  try {
    const data = await campxGet(CAMPX_ENDPOINTS.workspaces, token, { timeout: 30000, cookieString });
    const classroom = extractClassroom(data);

    return res.status(200).json({
      success: true,
      data,
      classRoomId: classroom?.classroomId || classroom?.classRoomId || classroom?.classId || classroom?.id || null,
      className: classroom?.name || classroom?.className || classroom?.displayName || null
    });
  } catch (error) {
    if (error.code === 'SESSION_EXPIRED') {
      return res.status(401).json({ error: 'Session expired', sessionExpired: true });
    }
    console.error('[workspace]', error.message);
    return res.status(500).json({ error: 'Failed to fetch workspaces from CampX.' });
  }
}