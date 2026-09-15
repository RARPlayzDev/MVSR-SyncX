import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY;

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Public: global app configuration managed by the Admin console
// (maintenance window, event countdown, final working day, bunk-meter gate)
export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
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
