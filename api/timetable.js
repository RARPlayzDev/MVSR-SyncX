import { createClient } from '@supabase/supabase-js';
import { CAMPX_ENDPOINTS, campxGet } from './lib/campx.js';

const SUPABASE_URL = 'https://wfhljtpgwopbuxaasfzw.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaGxqdHBnd29wYnV4YWFzZnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MDg2MDgsImV4cCI6MjA5MDk4NDYwOH0.I1WatYsjQUvmgZ1WYLxzg4XMfa0tShCvDEb1KIBbLPw';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Normalize the CampX classroom-timetables payload into { dayName: { slot: {subject, room, faculty} } }
function normalizeCampxTimetable(raw) {
  const b = raw?.data ?? raw;
  let entries = null;
  if (Array.isArray(b)) entries = b;
  else if (Array.isArray(b?.timetables)) entries = b.timetables;
  else if (Array.isArray(b?.timetable)) entries = b.timetable;
  else if (Array.isArray(b?.periods)) entries = b.periods;
  else if (Array.isArray(b?.rows)) entries = b.rows;
  if (!entries) return null;

  const out = {};
  for (const e of entries) {
    if (!e || typeof e !== 'object') continue;
    const dayRaw = e.day ?? e.dayOfWeek ?? e.weekDay ?? e.day_name ?? e.dayName;
    let dayIdx = null;
    if (typeof dayRaw === 'number') dayIdx = dayRaw % 7;
    else if (typeof dayRaw === 'string') {
      const clean = dayRaw.trim().toLowerCase();
      dayIdx = DAYS.findIndex(x => x.toLowerCase() === clean);
      if (dayIdx < 0) dayIdx = DAYS.findIndex(x => x.toLowerCase().startsWith(clean.slice(0, 3)));
    }
    if (dayIdx == null || dayIdx < 0) continue;

    const start = String(e.startTime ?? e.fromTime ?? e.start_time ?? '').slice(0, 5);
    const end = String(e.endTime ?? e.toTime ?? e.end_time ?? '').slice(0, 5);
    const slot = (start && end) ? `${start}-${end}` : (e.timeSlot || e.slot || `Period ${e.periodNo ?? '?'}`);

    const dayName = DAYS[dayIdx];
    out[dayName] = out[dayName] || {};
    out[dayName][slot] = {
      subject: e.subjectName || e.subject?.name || e.courseName || e.course?.name || e.subject || '—',
      room: e.roomNumber || e.room || e.classRoom || e.roomNo || '',
      faculty: e.facultyName || e.faculty?.name || e.teacherName || ''
    };
  }
  return Object.keys(out).length ? out : null;
}

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Credentials', true);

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

    // 3. Source the base day: CampX native first, Supabase fallback
    let basePeriods = null;
    let source = 'supabase';
    const token = req.headers['x-campx-token'] || req.query.token;

    if (token) {
      try {
        let classroomId = req.query.classroomId || null;
        if (!classroomId) {
          const prof = await campxGet(CAMPX_ENDPOINTS.myProfile, token, { timeout: 20000, retries: 0 }).catch(() => null);
          classroomId = prof?.student?.classroomId ?? prof?.classroomId ?? prof?.data?.student?.classroomId ?? null;
        }
        if (classroomId) {
          const tt = await campxGet(
            `${CAMPX_ENDPOINTS.classroomTimetables}?classroomId=${classroomId}`,
            token, { timeout: 30000, retries: 1 }
          ).catch(() => null);
          const week = tt && normalizeCampxTimetable(tt);
          if (week && week[dayName]) {
            basePeriods = { ...week[dayName] };
            source = 'campx';
          }
        }
      } catch { /* fall through to Supabase */ }
    }

    if (!basePeriods) {
      const { data: timetable, error } = await supabase
        .from('timetables')
        .select('periods')
        .eq('class_id', section)
        .eq('day_of_week', dayName)
        .maybeSingle();
      if (error) throw error;
      basePeriods = { ...(timetable?.periods || {}) };
    }

    // 4. Apply Exceptions
    if (exceptions && exceptions.length > 0) {
      exceptions.forEach(ex => {
        const norm = (s) => (s || '').replace(/\s/g, '').replace(/[–—]/g, '-');
        const targetNorm = norm(ex.time_slot);
        const matchingKey = Object.keys(basePeriods).find(k => norm(k) === targetNorm);

        if (ex.action === 'CANCEL') {
          if (matchingKey) delete basePeriods[matchingKey];
        } else if (ex.action === 'ADD' || ex.action === 'RESCHEDULE' || ex.action === 'REPLACE') {
          const keyToUse = matchingKey || ex.time_slot;
          basePeriods[keyToUse] = {
            subject: ex.subject,
            room: ex.room || '',
            isModified: true
          };
        }
      });
    }

    return res.status(200).json({
      success: true,
      periods: basePeriods,
      day: dayName,
      source,
      isModified: exceptions && exceptions.length > 0
    });
  } catch (error) {
    console.error('Timetable API Error:', error);
    return res.status(500).json({ error: 'Failed to fetch timetable. Service temporarily unavailable.' });
  }
}