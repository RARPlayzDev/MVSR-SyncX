import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://wfhljtpgwopbuxaasfzw.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaGxqdHBnd29wYnV4YWFzZnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MDg2MDgsImV4cCI6MjA5MDk4NDYwOH0.I1WatYsjQUvmgZ1WYLxzg4XMfa0tShCvDEb1KIBbLPw';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const { section, date } = req.query;
  if (!section) return res.status(400).json({ error: 'Section required' });

  try {
    const targetDate = date ? new Date(date) : new Date();
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    const dayName = date ? days[targetDate.getUTCDay()] : days[targetDate.getDay()];
    const dateStr = date || targetDate.toISOString().split('T')[0];

    // 1. Check for Holidays (almanacs table: type 'Holiday', single or date-range)
    const { data: holidays } = await supabase
      .from('almanacs')
      .select('*')
      .eq('type', 'Holiday')
      .lte('start_date', dateStr)
      .or(`end_date.is.null,end_date.gte.${dateStr}`);

    const holiday = (holidays || [])[0];

    if (holiday) {
      return res.status(200).json({
        success: true,
        isHoliday: true,
        description: holiday.title,
        periods: {}
      });
    }

    // 2. Fetch Schedule Exceptions
    const { data: exceptions } = await supabase
      .from('schedule_exceptions')
      .select('*')
      .eq('specific_date', dateStr)
      .eq('class_id', section);

    // 3. Fetch Standard Timetable
    const { data: timetable, error } = await supabase
      .from('timetables')
      .select('periods')
      .eq('class_id', section)
      .eq('day_of_week', dayName)
      .maybeSingle();

    if (error) throw error;

    let finalPeriods = { ...(timetable?.periods || {}) };

    // 4. Apply Exceptions
    if (exceptions && exceptions.length > 0) {
      exceptions.forEach(ex => {
        const norm = (s) => (s || '').replace(/\s/g, '').replace(/[–—]/g, '-');
        const targetNorm = norm(ex.time_slot);
        const matchingKey = Object.keys(finalPeriods).find(k => norm(k) === targetNorm);

        if (ex.action === 'CANCEL') {
          if (matchingKey) delete finalPeriods[matchingKey];
        } else if (ex.action === 'ADD' || ex.action === 'RESCHEDULE' || ex.action === 'REPLACE') {
          const keyToUse = matchingKey || ex.time_slot;
          finalPeriods[keyToUse] = {
            subject: ex.subject,
            room: ex.room || '',
            isModified: true
          };
        }
      });
    }

    return res.status(200).json({
      success: true,
      periods: finalPeriods,
      day: dayName,
      isModified: exceptions && exceptions.length > 0
    });
  } catch (error) {
    console.error('Timetable API Error:', error);
    return res.status(500).json({ error: 'Failed to fetch timetable. Service temporarily unavailable.' });
  }
}