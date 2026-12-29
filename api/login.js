import { createClient } from '@supabase/supabase-js';
import { campxLogin, normalizeProfile, extractClassroom, CAMPX_ENDPOINTS, campxGet } from './_lib/campx.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://wfhljtpgwopbuxaasfzw.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaGxqdHBnd29wYnV4YWFzZnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MDg2MDgsImV4cCI6MjA5MDk4NDYwOH0.I1WatYsjQUvmgZ1WYLxzg4XMfa0tShCvDEb1KIBbLPw';

let supabase = null;
try {
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
} catch (e) {
  console.warn('[supabase] init failed in login.js:', e.message);
}

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch {}
  }
  const { username, password } = body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  // 0. START PARALLEL DATABASE CHECKS IMMEDIATELY (if supabase available)
  let dbCheckPromise = null;
  if (supabase) {
    dbCheckPromise = Promise.all([
      supabase.from('app_settings').select('whitelist_enabled').eq('id', 'global').single(),
      supabase.from('users_access').select('*').eq('roll_number', username).single()
    ]).catch(err => {
      console.warn('DB check initial error:', err.message);
      return [null, null];
    });
  }

  try {
    // 1. CampX JSON Login
    const { token, raw, cookieString } = await campxLogin(username, password);

    // 2 & 3. Fetch workspace context & my-profile in parallel (fast, non-fatal)
    let workspaceInfo = null;
    let classRoomId = null;
    let profileRaw = null;
    const [wsRes, profRes] = await Promise.allSettled([
      campxGet(CAMPX_ENDPOINTS.workspaces, token, { timeout: 8000, cookieString }),
      campxGet(CAMPX_ENDPOINTS.myProfile, token, { timeout: 8000, cookieString })
    ]);
    if (wsRes.status === 'fulfilled') {
      workspaceInfo = wsRes.value;
      const classroom = extractClassroom(workspaceInfo);
      if (classroom) classRoomId = classroom.classroomId || classroom.classRoomId || classroom.classId || classroom.id;
    } else {
      console.warn('[campx] Could not fetch workspaces:', wsRes.reason?.message);
    }
    if (profRes.status === 'fulfilled') {
      profileRaw = profRes.value?.data || profRes.value;
    } else {
      console.warn('[campx] Could not fetch profile:', profRes.reason?.message);
    }
    const profile = normalizeProfile(profileRaw, username);
    if (!profile.classRoomId && classRoomId) profile.classRoomId = classRoomId;

    // 4. Access control (parallel supabase checks)
    const succeeded = profile.name && profile.roll;
    if (succeeded && dbCheckPromise && supabase) {
      try {
        const [settingsRes, userAccessRes] = await dbCheckPromise;
        const settings = settingsRes?.data;
        let userAccess = userAccessRes?.data;
        const rollKey = (profile.roll || username).trim();
        if (!userAccess && rollKey) {
          try {
            const byRoll = await supabase
              .from('users_access')
              .select('*')
              .ilike('roll_number', rollKey)
              .maybeSingle();
            if (byRoll?.data) userAccess = byRoll.data;
          } catch (_) {}
        }

        if (userAccess?.status === 'banned') {
          return res.status(403).json({
            error: 'BAN HAMMER SERVED 🔨',
            tip: 'You have been served with the ban hammer! Contact the admin to remove your ban.'
          });
        }

        if (userAccess?.timeout_until && new Date(userAccess.timeout_until) > new Date()) {
          return res.status(403).json({
            error: 'TIMED OUT ⏱️',
            tip: 'You have been timed-out for 24 hours. See you after 24hr or contact admin if this is a mistake.'
          });
        }

        const isNativeApp = String(req.headers['x-app-platform'] || '').toLowerCase() === 'android-native';
        if (isNativeApp) {
          const rollKey = (profile.roll || username).trim();
          let appReq = null;
          try {
            const reqLookup = await supabase
              .from('app_access_requests')
              .select('status')
              .ilike('roll_number', rollKey)
              .maybeSingle();
            appReq = reqLookup?.data || null;
          } catch (_) {}
          const inGlobalWhitelist = !settings?.whitelist_enabled || (userAccess && userAccess.status === 'allowed');
          const hasNativeAccess = Boolean((userAccess?.app_access === true || appReq?.status === 'allowed') && inGlobalWhitelist);
          if (!hasNativeAccess) {
            return res.status(403).json({
              error: 'NO_APP_ACCESS',
              code: 'NO_APP_ACCESS',
              message: 'You do not have invite access to MVSR Sync Native yet. Submit your Roll Number and College Email ID to request access.'
            });
          }
        } else if (settings?.whitelist_enabled && (!userAccess || userAccess.status !== 'allowed')) {
          return res.status(403).json({
            error: 'RANGE RESTRICTED 🛡️',
            tip: 'You are currently not in the active range pool or you are restricted. Contact the admin to allow your roll number.'
          });
        }

        // Auto-register/update user info (no passwords stored)
        try {
          await supabase.from('users_access').upsert({
            roll_number: profile.roll || username,
            name: profile.name,
            section: profile.section,
            last_login: new Date().toISOString()
          }, { onConflict: 'roll_number' });
        } catch (_) {}
      } catch (dbErr) {
        // Non-fatal: don't lock everyone out if Supabase is briefly unavailable
        console.error('DB Access Control Error:', dbErr.message);
      }
    }

    // 5. Return in the same shape the frontend expects
    return res.status(200).json({
      success: true,
      token,
      profile,
      workspaceInfo,
      classRoomId,
      cookieString: cookieString || null
    });
  } catch (error) {
    console.error('Login Proxy Error:', error.message);
    if (error.message && /timeout/i.test(error.message)) {
      return res.status(504).json({ error: 'Timeout: CampX server is taking too long to respond.' });
    }
    return res.status(401).json({
      error: error.message || 'Login failed',
      tip: 'Ensure your Roll Number and Password are correct or check if CampX is down.'
    });
  }
}
