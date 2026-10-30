/* ============================================================
   CampX API Client â€” shared serverless helper
   ------------------------------------------------------------
   Handles:
   â€¢ Adaptive login (tries candidate request payload shapes)
   â€¢ Bearer token extraction from many possible response layouts
   â€¢ Normalized student profile parsing
   â€¢ Workspace / classroom resolution
   â€¢ All-semester attendance + secondary (per-classroom) attendance
   â€¢ Resilient JSON fetching with proper error mapping
   ============================================================ */
import axios from 'axios';
import crypto from 'node:crypto';
import https from 'node:https';

const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 50, maxFreeSockets: 10, timeout: 30000 });

export const CAMPX_BASE = 'https://api.campx.in';
export const CAMPX_SITE = 'https://mvsr.campx.in';
export const CAMPX_TENANT = 'mvsr';

// Constants extracted from the official CampX web app bundle
const CLIENT_ID = process.env.CAMPX_CLIENT_ID || 'efa4ddab-3031-4370-ad77-46557d4f0890';
const CLIENT_SECRET = process.env.CAMPX_CLIENT_SECRET || '9KubLTSkNJMStC+Q3MhXUHPCfgbkkEb4ssyib0jfaMs=';

// x-campx-client = base64url({clientId, iat}) . base64url(HMAC-SHA256(part, secret))
function clientHeader() {
  try {
    if (!CLIENT_ID || !CLIENT_SECRET) return null;
    const part = Buffer.from(JSON.stringify({ clientId: CLIENT_ID, iat: Math.floor(Date.now() / 1000) }))
      .toString('base64url');
    const sig = crypto.createHmac('sha256', CLIENT_SECRET).update(part).digest('base64url');
    return `${part}.${sig}`;
  } catch {
    return null;
  }
}

// Exact header set the official web app sends (verified by live probing)
// cookieString: full cookie header from login Set-Cookie (all cookies)
function authHeaders(token, extra = {}, cookieString = null) {
  const h = {
    'x-tenant-id': CAMPX_TENANT,
    'x-institution-code': CAMPX_TENANT,
    'x-platform-id': 'campx',
    Accept: 'application/json, text/plain, */*',
    ...extra
  };
  const ch = clientHeader();
  if (ch) {
    h['x-campx-client'] = ch;
  }
  if (cookieString) {
    h.Cookie = cookieString;
  } else if (token) {
    h.Cookie = `campx_session_key=${token}`;
  }
  return h;
}

export const CAMPX_ENDPOINTS = {
  login: `${CAMPX_BASE}/auth-server/auth-v2/login`,
  loginOtp: `${CAMPX_BASE}/auth-server/auth-v2/login-otp`,
  workspaces: `${CAMPX_BASE}/auth-server/auth-v2/workspaces`,
  myProfile: `${CAMPX_BASE}/student-api/students/my-profile`,
  allSemesterAttendance: `${CAMPX_BASE}/student-api/student-attendance/my-all-semester-attendance`,
  secondaryAttendance: `${CAMPX_BASE}/student-api/student-attendance/my-secondary-attendance`,
  classroomTimetables: `${CAMPX_BASE}/student-api/classroom-timetables`,
};

// Verified against the real CampX web app bundle (mvsr.campx.in):
// body = { ...formValues, ...deviceInformation, loginId, loginType: "USER" }
// deviceInformation fields are required by the auth DTO.
function buildLoginPayloads(username, password) {
  return [
    {
      username,
      password,
      loginId: username,
      loginType: 'USER',
      deviceType: 'browser',
      clientName: 'Chrome',
      os: 'Windows',
      osVersion: '10',
      latitude: null,
      longitude: null,
      tokenType: 'WEB'
    },
    {
      loginId: username,
      password,
      deviceType: 'browser',
      clientName: 'unknown',
      os: 'unknown',
      osVersion: 'unknown',
      latitude: null,
      longitude: null,
      tokenType: 'WEB',
      loginType: 'USER'
    },
    {
      username,
      password,
      loginId: username,
      loginType: 'USER',
      tokenType: 'WEB'
    }
  ];
}

// Token extraction from common response layouts
export function extractToken(payload, fallback) {
  if (!payload) return fallback;
  if (typeof payload === 'string') return payload;
  if (typeof payload === 'object') {
    if (payload.access_token) return payload.access_token;
    if (payload.accessToken) return payload.accessToken;
    if (payload.token) return payload.token;
    if (payload.jwt) return payload.jwt;
    if (payload.authToken) return payload.authToken;
    if (payload.sessionId) return payload.sessionId;
    if (payload.sessionToken) return payload.sessionToken;
    if (payload.data) return extractToken(payload.data, fallback);
    if (payload.result) return extractToken(payload.result, fallback);
    if (payload.session) return extractToken(payload.session, fallback);
  }
  return fallback;
}

// Normalize a raw CampX profile object into a stable { name, roll, section, ... }
// CampX v2 shape: { student: { fullName, rollNo, classroom: { name }, classroomId }, admission: {...} }
export function normalizeProfile(raw, fallbackRoll) {
  if (!raw || typeof raw !== 'object') {
    return { name: 'Student', roll: fallbackRoll || '', section: 'N/A' };
  }
  if (raw.student) {
    raw = { ...raw.student, admission: raw.admission, photoUrl: raw.student.photo };
  }

  const name = raw.fullName || raw.name || raw.studentName || raw.displayName || 'Student';
  const roll = raw.rollNo || raw.rollNumber || raw.roll_no || raw.enrollmentNumber || raw.studentCode || fallbackRoll || '';

  // section may be nested (CampX: classroom: { name: "CSE-A" })
  let section;
  if (raw.classroom && typeof raw.classroom === 'object') section = raw.classroom.name || raw.classroom.section;
  else if (raw.section && typeof raw.section === 'object') section = raw.section.name || raw.section.code;
  else section = raw.section || raw.batch || raw.className || 'N/A';

  const admission = raw.admission || {};
  const branch = raw.branchName || raw.branch || raw.department || admission.program?.branchName || '';

  return {
    name,
    roll,
    section: section || 'N/A',
    branch,
    semNo: raw.semNo ?? admission.semNo ?? null,
    year: admission.year ?? null,
    email: raw.email || admission.email || raw.studentEmail || '',
    phone: raw.mobile || admission.mobile || raw.phoneNumber || raw.mobileNo || '',
    dob: admission.personalDetails?.dob || null,
    fatherName: admission.guardianDetails?.fatherName || raw.fatherName || raw.father_name || '',
    photo: (() => {
      const rawPhoto = raw.photoUrl || raw.photo || raw.profilePic || raw.avatar || raw.profilePhoto ||
        raw.student?.photo || raw.student?.photoUrl || raw.student?.avatar ||
        admission.photo || admission.photoUrl || admission.profilePhoto ||
        admission.personalDetails?.photo || admission.personalDetails?.photoUrl ||
        admission.personalDetails?.profilePhoto || admission.studentDetails?.photo ||
        admission.studentDetails?.photoUrl || raw.personalDetails?.photo || '';
      let pt = typeof rawPhoto === 'string' ? rawPhoto.trim() : '';
      if (pt && !pt.startsWith('http') && !pt.startsWith('data:')) {
        pt = `${CAMPX_BASE}${pt.startsWith('/') ? '' : '/'}${pt}`;
      }
      return pt;
    })(),
    address: admission.personalDetails?.permanentAddress?.line1 || raw.address || '',
    classRoomId: raw.classroomId ?? raw.classRoomId ?? raw.classId ?? null
  };
}

// Find the first classroom object in any nested "workspaces/classrooms/classes" structure
export function extractClassroom(data) {
  if (!data) return null;
  const arrCandidates = [
    data.workspaces, data.classrooms, data.classes, data.classroomList,
    data.data && data.data.workspaces, data.data,
    Array.isArray(data) ? data : null
  ];

  for (const cand of arrCandidates) {
    if (!cand) continue;
    const arr = Array.isArray(cand) ? cand : [cand];
    for (const item of arr) {
      if (item && typeof item === 'object') {
        const id = item.classroomId || item.classRoomId || item.classId || item.id;
        if (id != null) return item;
      }
    }
  }
  return null;
}

// Deep-safe "first non-null" reader
export function pick(obj, keys, fallback) {
  if (!obj) return fallback;
  if (typeof obj === 'string') return obj;
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  if (fallback !== undefined) return fallback;
  return null;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Single JSON GET with cookie auth + timeout/retry
export async function campxGet(url, token, { timeout = 30000, retries = 1, headers = {}, cookieString } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const resp = await axios.get(url, {
          headers: authHeaders(token, headers, cookieString),
          signal: controller.signal,
          httpsAgent,
          validateStatus: (s) => s >= 200 && s < 400
        });
        return resp.data;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(1500);
    }
  }
  const status = lastErr?.response?.status;
  if (status === 401) {
    const e = new Error('Session expired. Please login again.');
    e.code = 'SESSION_EXPIRED';
    throw e;
  }
  const e = new Error(lastErr?.message || 'CampX request failed');
  e.cause = lastErr;
  throw e;
}

// Single JSON POST — same auth contract as campxGet (401 → SESSION_EXPIRED)
export async function campxPost(url, body, token, { timeout = 30000, retries = 0, headers = {}, cookieString } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const resp = await axios.post(url, body, {
          headers: authHeaders(token, { 'Content-Type': 'application/json', ...headers }, cookieString),
          signal: controller.signal,
          httpsAgent,
          validateStatus: (s) => s >= 200 && s < 400
        });
        return resp.data;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(1500);
    }
  }
  if (lastErr?.response?.status === 401) {
    const e = new Error('Session expired. Please login again.');
    e.code = 'SESSION_EXPIRED';
    throw e;
  }
  const e = new Error(lastErr?.message || 'CampX POST failed');
  e.cause = lastErr;
  throw e;
}

// Multipart POST — forwards a FormData purely in-memory via fetch.
// The file bytes are never written to disk anywhere in this codebase.
export async function campxPostForm(url, formData, token, { timeout = 60000, cookieString } = {}) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let resp;
    try {
      // No Content-Type header here — fetch sets the multipart boundary itself.
      resp = await fetch(url, {
        method: 'POST',
        headers: authHeaders(token, {}, cookieString),
        body: formData,
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await resp.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (resp.status === 401) {
      const e = new Error('Session expired. Please login again.');
      e.code = 'SESSION_EXPIRED';
      throw e;
    }
    if (!resp.ok) {
      const e = new Error((data && typeof data === 'object' && data.message) || `CampX upload failed (${resp.status})`);
      e.cause = { response: { status: resp.status, data } };
      throw e;
    }
    return data;
  } catch (err) {
    if (err?.code === 'SESSION_EXPIRED') throw err;
    if (err?.cause?.response) throw err;
    const e = new Error(err?.message || 'CampX upload failed');
    e.cause = err;
    throw e;
  }
}

// Adaptive login â€” sends the exact payload the real CampX web app sends
export async function campxLogin(username, password) {
  let lastError = null;
  for (const body of buildLoginPayloads(username, password)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const resp = await axios.post(CAMPX_ENDPOINTS.login, body, {
          headers: authHeaders(null, { 'Content-Type': 'application/json' }),
          signal: controller.signal,
          httpsAgent,
          validateStatus: (s) => s >= 200 && s < 400
        });
        let cookieString = null;
        let sessionKeyFromCookie = null;
        try {
          const setCookies = resp.headers?.['set-cookie'] || [];
          const cookieMap = new Map();
          for (const sc of (Array.isArray(setCookies) ? setCookies : [setCookies])) {
            if (!sc) continue;
            const [pair] = sc.split(';');
            const idx = pair.indexOf('=');
            if (idx > 0) {
              const k = pair.slice(0, idx).trim();
              const v = pair.slice(idx + 1).trim();
              cookieMap.set(k, v);
              if (k === 'campx_session_key') sessionKeyFromCookie = v;
            }
          }
          if (cookieMap.size > 0) {
            cookieString = Array.from(cookieMap.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
          }
        } catch { /* ignore */ }
        const token = extractToken(resp.data) || sessionKeyFromCookie || resp.data?.session?.token || (typeof resp.data?.session === 'string' ? resp.data.session : null);
        if (token) return { token, raw: resp.data, cookieString };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastError = err;
      const status = err?.response?.status;
      const msg = err?.response?.data?.message || '';
      // 400 "Invalid request payload" => DTO rejected this shape; try next
      if (status === 400 && /payload|property/i.test(msg)) continue;
      if (status === 401) {
        throw new Error(/credential/i.test(msg) ? 'Invalid credentials. Check your Roll Number and Password.' : (msg || 'Invalid credentials. Check your Roll Number and Password.'));
      }
      if (status === 400 && /user.*not.*active|user.*not.*found|deactivated/i.test(msg)) {
        throw new Error('User is not active or incorrect Roll Number.');
      }
      if (err.code === 'ECONNABORTED' || err.name === 'AbortError') {
        throw new Error('Timeout: CampX server is taking too long to respond.');
      }
      if (status === 403 || status === 404) {
        throw new Error('Could not reach the CampX server. Please try again later.');
      }
      if (msg && typeof msg === 'string') {
        throw new Error(msg);
      }
    }
  }
  if (lastError) {
    const status = lastError?.response?.status;
    const msg = lastError?.response?.data?.message || lastError?.response?.data?.error;
    if (msg && typeof msg === 'string') throw new Error(msg);
    throw new Error(
      status === 401
        ? 'Invalid credentials. Check your Roll Number and Password.'
        : 'Login failed. CampX might be down or unreachable.'
    );
  }
  throw new Error('Login failed: no access token returned.');
}