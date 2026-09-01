import { createClient } from '@supabase/supabase-js';
import { CAMPX_ENDPOINTS, campxGet } from './lib/campx.js';

const SUPABASE_URL = 'https://wfhljtpgwopbuxaasfzw.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaGxqdHBnd29wYnV4YWFzZnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MDg2MDgsImV4cCI6MjA5MDk4NDYwOH0.I1WatYsjQUvmgZ1WYLxzg4XMfa0tShCvDEb1KIBbLPw';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function normKey(s) {
  return (s || '').toString().toLowerCase().replace(/[^a-z0-9]/g, '');
}

// CampX studentAttendance.status: boolean true = ABSENT (verified from real payload)
function statusOf(st) {
  if (st == null) return null;
  if (typeof st === 'boolean') return st ? 'absent' : 'present';
  const v = String(st).trim().toLowerCase();
  if (['absent', 'a', 'false', '0', 'no', 'missed'].includes(v)) return 'absent';
  if (['present', 'p', 'true', '1', 'yes', 'attended'].includes(v)) return 'present';
  return null;
}

// Normalize the CampX classroom-timetables payload.
// Real shape (verified): array of sessions, each = one held class:
//   { sessionDate, fromTime, toTime, subject: {name}, studentAttendance: {status} }
// → { byDate: { 'YYYY-MM-DD': [sorted session items] }, byDay: { Monday: {slot: {...}} } }
function normalizeCampxSessions(raw) {
  const b = raw?.data ?? raw;
  const entries = Array.isArray(b) ? b
    : Array.isArray(b?.sessions) ? b.sessions
    : Array.isArray(b?.data) ? b.data
    : Array.isArray(b?.timetables) ? b.timetables
    : null;
  if (!entries) return null;

  const byDate = {}, byDay = {};
  for (const s of entries) {
    if (!s || typeof s !== 'object') continue;
    const dateStr = String(s.sessionDate || s.date || s.session_date || '').slice(0, 10);
    const start = String(s.fromTime || s.startTime || s.start_time || '').slice(0, 5);
    const end = String(s.toTime || s.endTime || s.end_time || '').slice(0, 5);
    const subject = s.subject?.name || s.subjectName || s.courseName || (typeof s.subject === 'string' ? s.subject : '') || '—';
    const item = {
      slot: (start && end) ? `${start}-${end}` : (s.timeSlot || s.slot || `Period ${s.periodNo ?? '?'}`),
      subject,
      room: s.roomNumber || s.room || s.classRoom || '',
      faculty: s.facultyName || s.faculty?.name || s.teacherName || '',
      status: statusOf(s.studentAttendance?.status ?? s.studentAttendance ?? s.attendanceStatus)
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;

    (byDate[dateStr] = byDate[dateStr] || []).push(item);

    // Weekly grid (merged across dates) for future/unscheduled dates
    const wd = DAYS[new Date(dateStr + 'T00:00:00').getDay()];
    byDay[wd] = byDay[wd] || {};
    if (!byDay[wd][item.slot]) {
      byDay[wd][item.slot] = { subject: item.subject, room: item.room, faculty: item.faculty };
    }
  }

  // Sort each date's sessions by start time
  for (const d of Object.keys(byDate)) {
    byDate[d].sort((a, b2) => a.slot.localeCompare(b2.slot));
  }
  return (Object.keys(byDate).length || Object.keys(byDay).length) ? { byDate, byDay } : null;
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
    let marks = null; // { normSubjectKey: 'present' | 'absent' } for the requested date
    let source = 'supabase';
    const token = req.headers['x-campx-token'] || req.query.token;

    if (token) {
      try {
        // Verified: /classroom-timetables needs NO params — the session identifies
        // the student. classroomId param kept as a fallback attempt only.
        let tt = await campxGet(CAMPX_ENDPOINTS.classroomTimetables, token, { timeout: 25000, retries: 0 }).catch(() => null);
        let campx = tt && normalizeCampxSessions(tt);
        if (!campx) {
          let classroomId = req.query.classroomId || null;
          if (classroomId) {
            tt = await campxGet(
              `${CAMPX_ENDPOINTS.classroomTimetables}?classroomId=${classroomId}`,
              token, { timeout: 20000, retries: 0 }
            ).catch(() => null);
            campx = tt && normalizeCampxSessions(tt);
          }
        }
        if (campx) {
          const daySessions = campx.byDate[dateStr];
          if (daySessions && daySessions.length) {
            // Real held classes for this exact date (with attendance status)
            basePeriods = {};
            marks = {};
            for (const it of daySessions) {
              basePeriods[it.slot] = { subject: it.subject, room: it.room, faculty: it.faculty };
              if (it.status) marks[normKey(it.subject)] = it.status;
            }
            source = 'campx';
          } else if (campx.byDay[dayName] && Object.keys(campx.byDay[dayName]).length) {
            // Future/unscheduled date → weekly grid derived from held sessions
            basePeriods = { ...campx.byDay[dayName] };
            marks = {};
            source = 'campx-week';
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
      marks: marks || {},
      day: dayName,
      source,
      isModified: exceptions && exceptions.length > 0
    });
  } catch (error) {
    console.error('Timetable API Error:', error);
    return res.status(500).json({ error: 'Failed to fetch timetable. Service temporarily unavailable.' });
  }
}