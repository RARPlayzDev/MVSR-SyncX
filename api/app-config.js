import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://wfhljtpgwopbuxaasfzw.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaGxqdHBnd29wYnV4YWFzZnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MDg2MDgsImV4cCI6MjA5MDk4NDYwOH0.I1WatYsjQUvmgZ1WYLxzg4XMfa0tShCvDEb1KIBbLPw';

let supabase = null;
try {
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
} catch (e) {
  console.warn('[supabase] init failed in app-config:', e.message);
}

// Public: global app configuration managed by the Admin console + Native App Access requests
export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-platform');
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (body.action === 'request-access') {
        const roll = String(body.roll_number || body.roll || '').trim().toUpperCase();
        const email = String(body.email || '').trim().toLowerCase();
        const name = String(body.name || '').trim();
        if (!roll || !email || !email.includes('@')) {
          return res.status(400).json({ error: 'Valid Roll Number and College Email ID are required.' });
        }
        if (!supabase) {
          return res.status(503).json({ error: 'Access request service unavailable.' });
        }
        const { error } = await supabase
          .from('app_access_requests')
          .upsert({ roll_number: roll, email, name: name || null, status: 'pending' }, { onConflict: 'roll_number' });
        if (error) {
          // Fallback to users_access if app_access_requests table hasn't been created yet
          await supabase.from('users_access').upsert({ roll_number: roll, email, name: name || null, app_access: false }, { onConflict: 'roll_number' });
        }
        return res.status(200).json({
          success: true,
          message: 'Access request submitted! You will be able to sign in once the admin approves your Roll Number.'
        });
      }
      return res.status(400).json({ error: 'Unknown action' });
    } catch (e) {
      return res.status(500).json({ error: e.message || 'Failed to submit access request' });
    }
  }

  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    if (!supabase) return res.status(200).json({ success: true, settings: {} });
    const { data: s } = await supabase.from('app_settings').select('*').limit(1).single();
    const settings = s ? {
      countdown_enabled: !!s.countdown_enabled,
      countdown_title: s.countdown_title || null,
      countdown_target: s.countdown_target || null,
      final_working_day: s.final_working_day || null,
      maintenance_enabled: !!s.maintenance_enabled,
      maintenance_start: s.maintenance_start || null,
      maintenance_end: s.maintenance_end || null,
      bunk_meter_restricted_to: s.bunk_meter_restricted_to || '',
      maintenance_whitelist: s.maintenance_whitelist || ''
    } : {};
    return res.status(200).json({ success: true, settings });
  } catch (error) {
    console.error('[app-config]', error.message);
    return res.status(200).json({ success: true, settings: {} }); // fail-open
  }
}
