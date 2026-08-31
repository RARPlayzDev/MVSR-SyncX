/* ============================================================
   CampX API Client — shared serverless helper
   ------------------------------------------------------------
   Handles:
   • Adaptive login (tries candidate request payload shapes)
   • Bearer token extraction from many possible response layouts
   • Normalized student profile parsing
   • Workspace / classroom resolution
   • All-semester attendance + secondary (per-classroom) attendance
   • Resilient JSON fetching with proper error mapping
   ============================================================ */
import axios from 'axios';

export const CAMPX_BASE = 'https://api.campx.in';

export const CAMPX_ENDPOINTS = {
  login: `${CAMPX_BASE}/auth-server/auth-v2/login`,
  loginOtp: `${CAMPX_BASE}/auth-server/auth-v2/login-otp`,
  workspaces: `${CAMPX_BASE}/auth-server/auth-v2/workspaces`,
  myProfile: `${CAMPX_BASE}/student-api/students/my-profile`,
  allSemesterAttendance: `${CAMPX_BASE}/student-api/student-attendance/my-all-semester-attendance`,
  secondaryAttendance: `${CAMPX_BASE}/student-api/student-attendance/my-secondary-attendance`,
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
    // Fallbacks in case the DTO changes (kept cheap — only tried on 400)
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
    if (payload.data) return extractToken(payload.data, fallback);
    if (payload.result) return extractToken(payload.result, fallback);
    if (payload.session) return extractToken(payload.session, fallback); // CampX v2: { session: { token } }
  }
  return fallback;
}

// Normalize a raw CampX profile object into a stable { name, roll, section, ... }
export function normalizeProfile(raw, fallbackRoll) {
  if (!raw || typeof raw !== 'object') {
    return { name: 'Student', roll: fallbackRoll || '', section: 'N/A' };
  }

  const name = raw.name || raw.studentName || raw.fullName || raw.displayName || 'Student';
  const roll = raw.rollNumber || raw.rollNo || raw.roll_no || raw.enrollmentNumber || raw.studentCode || fallbackRoll || '';

  // section may be nested
  let section;
  if (raw.section && typeof raw.section === 'object') section = raw.section.name || raw.section.code;
  else section = raw.section || raw.batch || raw.className || raw.classNameValue || 'N/A';

  const branch = raw.branch || raw.department || raw.branchName || '';

  return {
    name,
    roll,
    section: section || 'N/A',
    branch,
    email: raw.email || raw.studentEmail || '',
    phone: raw.mobile || raw.phoneNumber || raw.mobileNo || '',
    fatherName: raw.fatherName || raw.father_name || '',
    address: raw.address || '',
    classRoomId: raw.classroomId || raw.classRoomId || raw.classId || null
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

// Single JSON GET with bearer token + timeout/retry
export async function campxGet(url, token, { timeout = 30000, retries = 1, headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const resp = await axios.get(url, {
          headers: {
            // CampX authenticates via a custom session header (verified from
            // the real web app bundle), NOT an Authorization Bearer header.
            campx_session_key: token,
            Accept: 'application/json, text/plain, */*',
            Origin: 'https://mvsr.campx.in',
            Referer: 'https://mvsr.campx.in/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            ...headers
          },
          signal: controller.signal,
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

// Adaptive login — sends the exact payload the real CampX web app sends
export async function campxLogin(username, password) {
  let lastError = null;
  for (const body of buildLoginPayloads(username, password)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const resp = await axios.post(CAMPX_ENDPOINTS.login, body, {
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/plain, */*',
            Origin: 'https://mvsr.campx.in',
            Referer: 'https://mvsr.campx.in/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          },
          signal: controller.signal,
          validateStatus: (s) => s >= 200 && s < 400
        });
        const token = extractToken(resp.data);
        if (token) return { token, raw: resp.data };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastError = err;
      const status = err?.response?.status;
      const msg = err?.response?.data?.message || '';
      // 400 "Invalid request payload" => DTO rejected this shape; try next
      if (status === 400 && /payload|property/i.test(msg)) continue;
      if (status === 401) throw new Error(/credential/i.test(msg) ? 'Invalid credentials. Check your Roll Number and Password.' : 'Invalid credentials. Check your Roll Number and Password.');
      if (err.code === 'ECONNABORTED' || err.name === 'AbortError') {
        throw new Error('Timeout: CampX server is taking too long to respond.');
      }
      if (status === 403 || status === 404) throw new Error('Could not reach the CampX server. Please try again later.');
    }
  }
  if (lastError) {
    const status = lastError?.response?.status;
    throw new Error(
      status === 401
        ? 'Invalid credentials. Check your Roll Number and Password.'
        : 'Login failed. CampX might be down or unreachable.'
    );
  }
  throw new Error('Login failed: no access token returned.');
}