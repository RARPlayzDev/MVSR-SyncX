import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://wfhljtpgwopbuxaasfzw.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaGxqdHBnd29wYnV4YWFzZnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MDg2MDgsImV4cCI6MjA5MDk4NDYwOH0.I1WatYsjQUvmgZ1WYLxzg4XMfa0tShCvDEb1KIBbLPw';

let supabase = null;
try {
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
} catch (e) {
  console.warn('[supabase] init failed in holidays:', e.message);
}

// Public: merged holiday + exam list for the calendar UI.
// Reads BOTH holiday tables: almanacs (type='Holiday', used by the new backend)
// and the legacy holidays table (used by the old admin page), so holidays
// added from either admin console show up.
export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    if (!supabase) return res.status(200).json({ success: true, count: 0, items: [] });
    const since = new Date();
    since.setMonth(since.getMonth() - 2);
    const sinceStr = since.toISOString().slice(0, 10);

    const [alm, hol, ex] = await Promise.all([
      supabase.from('almanacs').select('*').eq('type', 'Holiday').gte('start_date', sinceStr),
      supabase.from('holidays').select('*').gte('holiday_date', sinceStr),
      supabase.from('exam_schedules').select('*').gte('date', sinceStr)
    ]);

    const holidays = [];
    const examsFromAlmanac = [];
    for (const a of (alm.data || [])) {
      const isExam = String(a.type || '').toLowerCase() === 'exam' || /exam|cie|mid/i.test(a.title || '');
      if (isExam) {
        examsFromAlmanac.push({
          name: a.title || 'Exam',
          date: String(a.start_date).slice(0, 10),
          endDate: a.end_date ? String(a.end_date).slice(0, 10) : null,
          subject: a.title || 'Examination',
          start: '09:45',
          end: '12:45',
          room: 'Campus'
        });
      } else {
        holidays.push({
          title: a.title || 'Holiday',
          start: String(a.start_date).slice(0, 10),
          end: a.end_date ? String(a.end_date).slice(0, 10) : null
        });
      }
    }
    for (const h of (hol.data || [])) {
      holidays.push({
        title: h.description || 'Holiday',
        start: String(h.holiday_date).slice(0, 10),
        end: null
      });
    }

    const exams = (ex.data || []).map(e => ({
      name: e.exam_name || 'Exam',
      date: String(e.date).slice(0, 10),
      subject: e.subject || '',
      start: e.start_time ? String(e.start_time).slice(0, 5) : '',
      end: e.end_time ? String(e.end_time).slice(0, 5) : '',
      room: e.room || ''
    })).filter(x => x.date);

    const mergedExams = [...exams, ...examsFromAlmanac];
    return res.status(200).json({ success: true, holidays, exams: mergedExams });
  } catch (error) {
    console.error('[holidays]', error.message);
    return res.status(500).json({ error: 'Failed to load holidays' });
  }
}
