import { CAMPX_ENDPOINTS, campxGet, normalizeProfile } from './_lib/campx.js';

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  const cookieString = req.headers['x-campx-cookies'] || null;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  try {
    const raw = await campxGet(CAMPX_ENDPOINTS.myProfile, token, { timeout: 30000, cookieString });
    const profileStore = raw?.data || raw;
    const profile = normalizeProfile(profileStore);

    return res.status(200).json({
      success: true,
      data: profile
    });
  } catch (error) {
    if (error.code === 'SESSION_EXPIRED') {
      return res.status(401).json({ error: 'Session expired', sessionExpired: true });
    }
    console.error('[profile]', error.message);
    return res.status(500).json({ error: 'Failed to fetch profile from CampX. Service temporarily unavailable.' });
  }
}