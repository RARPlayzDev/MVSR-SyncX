import { createClient } from '@supabase/supabase-js';
import { CAMPX_BASE, campxGet } from './_lib/campx.js';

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

// Primary: CampX /student-api/academic-calendars
// Backup / Manual Override: Supabase `almanacs` + `holidays` + `exam_schedules` (for sudden holidays added manually)
export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,x-campx-token,x-campx-cookies');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const token = req.headers['x-campx-token'] || req.query.token || null;
  const cookieString = req.headers['x-campx-cookies'] || null;

  try {
    const since = new Date();
    since.setMonth(since.getMonth() - 2);
    const sinceStr = since.toISOString().slice(0, 10);

    const until = new Date();
    until.setMonth(until.getMonth() + 6);
    const untilStr = until.toISOString().slice(0, 10);

    // 1. Primary: CampX Academic Calendars
    const campxPromise = (async () => {
      if (!token) return [];
      try {
        const calRes = await campxGet(
          `${CAMPX_BASE}/student-api/academic-calendars?fromDate=${sinceStr}&toDate=${untilStr}`,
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

    // 2. Backup / Manual Override: Supabase almanacs + holidays + exam_schedules
    const sbPromise = (async () => {
      if (!supabase) return { alm: [], hol: [], ex: [] };
      const [alm, hol, ex] = await Promise.all([
        supabase.from('almanacs').select('*').in('type', ['Holiday', 'Exam']).gte('start_date', sinceStr),
        supabase.from('holidays').select('*').gte('holiday_date', sinceStr),
        supabase.from('exam_schedules').select('*').gte('date', sinceStr)
      ]);
      return {
        alm: alm.data || [],
        hol: hol.data || [],
        ex: ex.data || []
      };
    })();

    const [campxCal, sbData] = await Promise.all([campxPromise, sbPromise]);

    const holidays = [];
    const examsFromAlmanac = [];
    const seenHol = new Set();
    const seenEx = new Set();

    const addHoliday = (title, start, end, source) => {
      if (!start) return;
      const k = `${start}:${end || start}:${(title || '').trim().toLowerCase()}`;
      if (seenHol.has(k)) return;
      seenHol.add(k);
      holidays.push({ title: title || 'Holiday', start, end: end || null, source });
    };

    const addExam = (name, date, endDate, subject, source) => {
      if (!date) return;
      const k = `${date}:${endDate || date}:${(name || '').trim().toLowerCase()}`;
      if (seenEx.has(k)) return;
      seenEx.add(k);
      examsFromAlmanac.push({
        name: name || 'Exam',
        date,
        endDate: endDate || null,
        subject: subject || name || 'Examination',
        start: '09:45',
        end: '12:45',
        room: 'Campus',
        source
      });
    };

    // Process CampX Primary Events first
    for (const ev of (campxCal || [])) {
      if (!ev || typeof ev !== 'object') continue;
      const start = String(ev.startDate || ev.fromDate || ev.date || ev.eventDate || '').slice(0, 10);
      const end = String(ev.endDate || ev.toDate || start).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) continue;
      const title = ev.title || ev.name || ev.eventName || ev.description || ev.reason || '';
      const typeStr = String(ev.type || ev.eventType || ev.category || '').toLowerCase();
      if (ev.isHoliday || typeStr.includes('holiday') || typeStr.includes('vacation')) {
        addHoliday(title || 'Holiday', start, end !== start ? end : null, 'campx');
      } else if (ev.isExam || typeStr.includes('exam') || typeStr.includes('prep') || typeStr.includes('practical') || typeStr.includes('cie')) {
        addExam(title || 'Examinations', start, end !== start ? end : null, title, 'campx');
      }
    }

    // Merge Supabase Backup / Sudden Manual Holidays & Exams
    for (const a of sbData.alm) {
      const start = String(a.start_date).slice(0, 10);
      const end = a.end_date ? String(a.end_date).slice(0, 10) : null;
      const isExam = String(a.type || '').toLowerCase() === 'exam' || /exam|cie|mid/i.test(a.title || '');
      if (isExam) {
        addExam(a.title || 'Exam', start, end, a.title || 'Examination', 'supabase');
      } else {
        addHoliday(a.title || 'Holiday', start, end, 'supabase');
      }
    }
    for (const h of sbData.hol) {
      addHoliday(h.description || 'Holiday', String(h.holiday_date).slice(0, 10), null, 'supabase');
    }

    const exams = (sbData.ex || []).map(e => ({
      name: e.exam_name || 'Exam',
      date: String(e.date).slice(0, 10),
      subject: e.subject || '',
      start: e.start_time ? String(e.start_time).slice(0, 5) : '',
      end: e.end_time ? String(e.end_time).slice(0, 5) : '',
      room: e.room || ''
    })).filter(x => x.date);

    return res.status(200).json({
      success: true,
      primarySource: campxCal.length ? 'campx' : 'supabase',
      holidays,
      exams: [...examsFromAlmanac, ...exams]
    });
  } catch (error) {
    console.error('[holidays]', error.message);
    return res.status(500).json({ error: 'Failed to load holidays' });
  }
}
