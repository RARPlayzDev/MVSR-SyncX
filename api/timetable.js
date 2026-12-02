import { createClient } from '@supabase/supabase-js';
import { CAMPX_BASE, CAMPX_ENDPOINTS, campxGet } from './_lib/campx.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://wfhljtpgwopbuxaasfzw.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmaGxqdHBnd29wYnV4YWFzZnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MDg2MDgsImV4cCI6MjA5MDk4NDYwOH0.I1WatYsjQUvmgZ1WYLxzg4XMfa0tShCvDEb1KIBbLPw';

let supabase = null;
try {
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
} catch (e) {
  console.warn('[supabase] init failed in timetable:', e.message);
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// In-memory CampX timetable cache (per session token) â€” survives warm invocations,
// so switching months/dates usually skips the CampX roundtrip entirely.
const TT_CACHE_TTL = 5 * 60 * 1000;
let ttCache = { key: null, campx: null, at: 0 };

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
// â†’ { byDate: { 'YYYY-MM-DD': [sorted session items] }, byDay: { Monday: {slot: {...}} } }
function normalizeCampxSessions(raw) {
  const b = raw?.data ?? raw;
  const entries = Array.isArray(b) ? b
    : Array.isArray(b?.sessions) ? b.sessions
      : Array.isArray(b?.data) ? b.data
        : Array.isArray(b?.timetables) ? b.timetables
          : null;
  if (!entries) return null;

  const byDate = {}, byDay = {}, bySubject = {};
  for (const s of entries) {
    if (!s || typeof s !== 'object') continue;
    const dateStr = String(s.sessionDate || s.date || s.session_date || '').slice(0, 10);
    const start = String(s.fromTime || s.startTime || s.start_time || '').slice(0, 5);
    const end = String(s.toTime || s.endTime || s.end_time || '').slice(0, 5);
    const subject = s.subject?.name || s.subjectName || s.courseName || (typeof s.subject === 'string' ? s.subject : '') || '—';
    const rawSt = s.studentAttendance?.status ?? s.studentAttendance ?? s.attendanceStatus;
    const todayStr = new Date().toISOString().slice(0, 10);
    // Never mark future dates as attended/conducted!
    const isFuture = dateStr > todayStr;
    const status = isFuture ? null : statusOf(rawSt);
    const item = {
      slot: (start && end) ? `${start}-${end}` : (s.timeSlot || s.slot || `Period ${s.periodNo ?? '?'}`),
      subject,
      room: s.roomNumber || s.room || s.classRoom || '',
      faculty: s.facultyName || s.faculty?.name || s.teacherName || '',
      status
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;

    (byDate[dateStr] = byDate[dateStr] || []).push(item);

    // Only record in subject attendance history if attendance was ACTUALLY marked by faculty!
    if (subject && subject !== '—' && (status === 'present' || status === 'absent')) {
      const k = normKey(subject);
      (bySubject[k] = bySubject[k] || []).push({
        date: dateStr,
        time: item.slot,
        room: item.room,
        faculty: item.faculty,
        status: status === 'present' ? 'P' : 'A'
      });
    }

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
  // Sort each subject history by date descending
  for (const k of Object.keys(bySubject)) {
    bySubject[k].sort((a, b2) => b2.date.localeCompare(a.date));
  }
  return (Object.keys(byDate).length || Object.keys(byDay).length) ? { byDate, byDay, bySubject } : null;
}

export default async function (req, res) {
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

    const monthStart = dateStr.slice(0, 8) + '01';
    const [y, m] = dateStr.split('-').map(Number);
    const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

    const token = req.headers['x-campx-token'] || req.query.token;
    const cookieString = req.headers['x-campx-cookies'] || null;

    // Parallel execution: CampX timetable + CampX academic-calendars + Supabase metadata
    const cacheKey = `${token}:${monthStart}`;
    const campxPromise = (async () => {
      if (!token) return null;
      try {
        if (ttCache.campx && ttCache.key === cacheKey && (Date.now() - ttCache.at) < TT_CACHE_TTL) {
          return ttCache.campx;
        }
        let tt = await campxGet(
          `${CAMPX_ENDPOINTS.classroomTimetables}?fromDate=${monthStart}&toDate=${monthEnd}`,
          token, { timeout: 15000, retries: 0, cookieString }
        ).catch(() => null);
        let parsed = tt && normalizeCampxSessions(tt);
        if (!parsed) {
          tt = await campxGet(CAMPX_ENDPOINTS.classroomTimetables, token, { timeout: 15000, retries: 0, cookieString }).catch(() => null);
          parsed = tt && normalizeCampxSessions(tt);
        }
        if (!parsed && req.query.classroomId) {
          tt = await campxGet(
            `${CAMPX_ENDPOINTS.classroomTimetables}?classroomId=${req.query.classroomId}&fromDate=${monthStart}&toDate=${monthEnd}`,
            token, { timeout: 12000, retries: 0, cookieString }
          ).catch(() => null);
          parsed = tt && normalizeCampxSessions(tt);
        }
        if (parsed) ttCache = { key: cacheKey, campx: parsed, at: Date.now() };
        return parsed;
      } catch (e) {
        console.warn('[campx] timetable fetch failed:', e.message);
        return null;
      }
    })();

    const campxCalPromise = (async () => {
      if (!token) return [];
      try {
        const calRes = await campxGet(
          `${CAMPX_BASE}/student-api/academic-calendars?fromDate=${monthStart}&toDate=${monthEnd}`,
          token, { timeout: 10000, retries: 0, cookieString }
        ).catch(() => null);
        const body = calRes?.data ?? calRes;
        if (Array.isArray(body)) return body;
        if (Array.isArray(body?.events)) return body.events;
        if (Array.isArray(body?.calendars)) return body.calendars;
        if (Array.isArray(body?.data)) return body.data;
        return [];
      } catch (_) {
        return [];
      }
    })();

    const sbPromise = (async () => {
      if (!supabase) return { monthHolidays: [], almanacExams: [], legacyHolidays: [], monthExams: [], exceptions: [] };
      try {
        // Universal college-wide calendar queries — ensures holidays & exams apply to all students & batches
        const [almRes, legRes, examRes, excRes] = await Promise.allSettled([
          supabase.from('almanacs').select('*')
            .in('type', ['Holiday', 'Exam'])
            .lte('start_date', monthEnd)
            .or(`end_date.is.null,end_date.gte.${monthStart}`),
          supabase.from('holidays').select('*')
            .gte('holiday_date', monthStart)
            .lte('holiday_date', monthEnd),
          supabase.from('exam_schedules').select('*')
            .gte('date', monthStart)
            .lte('date', monthEnd),
          supabase.from('schedule_exceptions').select('*')
            .eq('specific_date', dateStr)
            .eq('class_id', section)
        ]);

        const rawAlmanacs = almRes.status === 'fulfilled' ? almRes.value?.data || [] : [];
        return {
          monthHolidays: rawAlmanacs.filter(a => a.type === 'Holiday'),
          almanacExams: rawAlmanacs.filter(a => a.type === 'Exam'),
          legacyHolidays: legRes.status === 'fulfilled' ? legRes.value?.data || [] : [],
          monthExams: examRes.status === 'fulfilled' ? examRes.value?.data || [] : [],
          exceptions: excRes.status === 'fulfilled' ? excRes.value?.data || [] : []
        };
      } catch (e) {
        console.warn('[supabase] metadata fetch failed:', e.message);
        return { monthHolidays: [], almanacExams: [], legacyHolidays: [], monthExams: [], exceptions: [] };
      }
    })();

    const [campx, campxCal, sbData] = await Promise.all([campxPromise, campxCalPromise, sbPromise]);

    const monthHolidays = [];
    const almanacExams = [];
    const legacyHolidays = sbData.legacyHolidays;
    const monthExams = sbData.monthExams;
    const exceptions = sbData.exceptions;

    // 1. Primary: Official CampX academic-calendars events
    for (const ev of (campxCal || [])) {
      if (!ev || typeof ev !== 'object') continue;
      const start = String(ev.startDate || ev.fromDate || ev.date || ev.eventDate || '').slice(0, 10);
      const end = String(ev.endDate || ev.toDate || start).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) continue;
      const title = ev.title || ev.name || ev.eventName || ev.description || ev.reason || '';
      const typeStr = String(ev.type || ev.eventType || ev.category || '').toLowerCase();
      if (ev.isHoliday || typeStr.includes('holiday') || typeStr.includes('vacation')) {
        monthHolidays.push({ start_date: start, end_date: end, title: title || 'Holiday' });
      } else if (ev.isExam || typeStr.includes('exam') || typeStr.includes('prep') || typeStr.includes('practical') || typeStr.includes('cie')) {
        almanacExams.push({ start_date: start, end_date: end, title: title || 'Examinations' });
      }
    }

    // 2. Backup / Manual Override: Supabase almanacs (for sudden holidays added manually)
    monthHolidays.push(...(sbData.monthHolidays || []));
    almanacExams.push(...(sbData.almanacExams || []));

    const holidayFor = (ds) => {
      const a = (monthHolidays || []).find(h =>
        ds >= String(h.start_date).slice(0, 10) && (!h.end_date || ds <= String(h.end_date).slice(0, 10))
      );
      if (a) return { title: a.title || 'Holiday' };
      const l = (legacyHolidays || []).find(h => String(h.holiday_date).slice(0, 10) === ds);
      if (l) return { title: l.description || 'Holiday' };
      return null;
    };

    const examSpanFor = (ds) => {
      const span = (almanacExams || []).find(e =>
        ds >= String(e.start_date).slice(0, 10) && (!e.end_date || ds <= String(e.end_date).slice(0, 10))
      );
      if (!span) return null;
      const start = new Date(String(span.start_date).slice(0, 10) + 'T00:00:00');
      const end = span.end_date ? new Date(String(span.end_date).slice(0, 10) + 'T00:00:00') : start;
      const cur = new Date(ds + 'T00:00:00');
      const dayNum = Math.max(1, Math.floor((cur - start) / (24 * 3600 * 1000)) + 1);
      const totalDays = Math.max(1, Math.floor((end - start) / (24 * 3600 * 1000)) + 1);
      return {
        title: span.title || 'Examinations',
        dayNum,
        totalDays,
        description: `${span.title || 'Examinations'} · Day ${dayNum} of ${totalDays} · no regular classes. Your department shares which paper is on which day.`
      };
    };

    const holiday = holidayFor(dateStr);
    if (holiday) {
      return res.status(200).json({
        subjectHistories: campx?.bySubject || {},
        success: true,
        isHoliday: true,
        description: holiday.title,
        periods: {}
      });
    }

    const examToday = examSpanFor(dateStr);

    const examsMap = {};
    const examsFor = (ds) => (monthExams || [])
      .filter(e => String(e.date).slice(0, 10) === ds)
      .map(e => ({
        name: e.exam_name || 'Exam',
        subject: e.subject || '',
        start: e.start_time ? String(e.start_time).slice(0, 5) : '',
        end: e.end_time ? String(e.end_time).slice(0, 5) : '',
        room: e.room || ''
      }));
    for (let d = 1; d <= 31; d++) {
      const ds = new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
      if (ds.slice(0, 7) !== dateStr.slice(0, 7)) break;
      const ex = examsFor(ds);
      if (ex.length) examsMap[ds] = ex;
    }

    let basePeriods = null;
    let marks = null; // { normSubjectKey: 'present' | 'absent' } for the requested date
    let source = campx ? 'campx' : 'supabase';

    // Build the WHOLE MONTH map in one shot so the client never re-fetches
    // within the same month (instant date switching).
    const monthMap = {};
    if (campx || (monthHolidays && monthHolidays.length) || (almanacExams && almanacExams.length) || Object.keys(examsMap).length) {
      for (let d = 1; d <= 31; d++) {
        const ds = new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
        if (ds.slice(0, 7) !== dateStr.slice(0, 7)) break;
        const hol = holidayFor(ds);
        if (hol) {
          monthMap[ds] = { isHoliday: true, description: hol.title, periods: {}, marks: {} };
          continue;
        }
        const exSpan = examSpanFor(ds);
        if (exSpan) {
          monthMap[ds] = {
            isExam: true,
            title: exSpan.title,
            description: exSpan.description,
            periods: {},
            marks: {}
          };
          if (ds === dateStr) {
            basePeriods = {};
            marks = {};
            source = 'almanac-exam';
          }
          continue;
        }
        if (campx) {
          const daySessions = campx.byDate[ds];
          let periods = {}, mk = {};
          if (daySessions && daySessions.length) {
            for (const it of daySessions) {
              periods[it.slot] = { subject: it.subject, room: it.room, faculty: it.faculty, status: it.status };
              if (it.status === 'present' || it.status === 'absent') mk[normKey(it.subject)] = it.status;
            }
            if (ds === dateStr) { basePeriods = periods; marks = mk; source = 'campx'; }
          } else if (ds === dateStr) {
            // No sessions scheduled in CampX for this date -> empty schedule (never fabricate merged weekday classes!)
            basePeriods = {};
            marks = {};
            source = 'campx';
          }
          if (Object.keys(periods).length > 0) monthMap[ds] = { periods, marks: mk };
        }
        // Exam day: classwork is suspended â€” REPLACE periods with the exam schedule
        const exList = examsMap[ds];
        if (exList && exList.length) {
          const examPeriods = {};
          for (const ex of exList) {
            const slot = (ex.start && ex.end) ? `${ex.start}-${ex.end}` : (ex.start || 'EXAM');
            examPeriods[slot] = { subject: ex.subject || ex.name, room: ex.room, examName: ex.name };
          }
          monthMap[ds] = { periods: examPeriods, marks: {}, isExam: true };
        }
      }
    }

    if (examToday) {
      basePeriods = {};
      marks = {};
      source = 'almanac-exam';
    } else if (!basePeriods) {
      const { data: timetable, error } = await supabase
        .from('timetables')
        .select('periods')
        .eq('class_id', section)
        .eq('day_of_week', dayName)
        .maybeSingle();
      if (error) throw error;
      basePeriods = { ...(timetable?.periods || {}) };
    }

    // Exam day: classwork suspended — show ONLY the exam schedule, never classes
    const dateExams = examsMap[dateStr];
    if (dateExams && dateExams.length) {
      const examPeriods = {};
      for (const ex of dateExams) {
        const slot = (ex.start && ex.end) ? `${ex.start}-${ex.end}` : (ex.start || 'EXAM');
        examPeriods[slot] = { subject: ex.subject || ex.name, room: ex.room, examName: ex.name };
      }
      basePeriods = examPeriods;
      marks = {};
      source = 'exams';
    }

    // 4. Apply Exceptions — only when classes actually exist to modify
    //    (never fabricate classes on off days, never on exam days)
    if (exceptions && exceptions.length > 0 && !examToday && !(dateExams && dateExams.length) && Object.keys(basePeriods).length > 0) {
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

    // Keep the month map in sync with the overridden requested date
    if (monthMap[dateStr] && !monthMap[dateStr].isHoliday) {
      if (examToday) {
        monthMap[dateStr].isExam = true;
        monthMap[dateStr].title = examToday.title;
        monthMap[dateStr].description = examToday.description;
        monthMap[dateStr].periods = {};
        monthMap[dateStr].marks = {};
      } else {
        monthMap[dateStr].periods = basePeriods;
        monthMap[dateStr].marks = marks || {};
        if (dateExams && dateExams.length) monthMap[dateStr].isExam = true;
      }
    }

    const isExamDayToday = !!((dateExams && dateExams.length) || examToday);

    return res.status(200).json({
      success: true,
      periods: basePeriods || {},
      marks: marks || {},
      day: dayName,
      source: examToday ? 'almanac-exam' : source,
      month: monthMap,
      byDay: campx?.byDay || {},
      subjectHistories: campx?.bySubject || {},
      exams: examsMap,
      title: examToday ? examToday.title : (dateExams?.[0]?.name || 'Examinations'),
      description: examToday ? examToday.description : undefined,
      isExam: isExamDayToday,
      isModified: exceptions && exceptions.length > 0 && !isExamDayToday && Object.keys(basePeriods || {}).length > 0
    });
  } catch (error) {
    console.error('Timetable API Error:', error);
    return res.status(500).json({ error: 'Failed to fetch timetable. Service temporarily unavailable.' });
  }
}