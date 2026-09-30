/* TEMP: one-shot real login + LMS endpoint discovery */
import axios from 'axios';
import crypto from 'node:crypto';

const API = 'https://api.campx.in';
const CLIENT_ID = 'efa4ddab-3031-4370-ad77-46557d4f0890';
const CLIENT_SECRET = '9KubLTSkNJMStC+Q3MhXUHPCfgbkkEb4ssyib0jfaMs=';
const TENANT = 'mvsr';
const USER = process.argv[2];
const PASS = process.argv[3];

function clientHeader() {
  const part = Buffer.from(JSON.stringify({ clientId: CLIENT_ID, iat: Math.floor(Date.now() / 1000) })).toString('base64url');
  const sig = crypto.createHmac('sha256', CLIENT_SECRET).update(part).digest('base64url');
  return `${part}.${sig}`;
}
function headers(token, cookie) {
  const h = {
    'x-tenant-id': TENANT,
    'x-institution-code': TENANT,
    'x-platform-id': 'campx',
    'x-campx-client': clientHeader(),
    Accept: 'application/json, text/plain, */*'
  };
  if (cookie) h.Cookie = cookie;
  else if (token) h.Cookie = `campx_session_key=${token}`;
  return h;
}

const login = await axios.post(`${API}/auth-server/auth-v2/login`, {
  username: USER, password: PASS, loginId: USER, loginType: 'USER',
  deviceType: 'browser', clientName: 'Chrome', os: 'Windows', osVersion: '10', latitude: null, longitude: null, tokenType: 'WEB'
}, { headers: headers(null, null), validateStatus: () => true });

console.log('LOGIN status', login.status);
const token = login.data?.session?.token || login.data?.token || login.data?.access_token;
if (!token) { console.log('no token', JSON.stringify(login.data).slice(0, 400)); process.exit(1); }
let cookie = null;
const sc = login.headers?.['set-cookie'] || [];
const map = new Map();
for (const c of (Array.isArray(sc) ? sc : [sc])) {
  if (!c) continue;
  const pair = c.split(';')[0];
  const i = pair.indexOf('=');
  if (i > 0) map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
}
if (map.size) cookie = [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
console.log('token ok, cookies:', cookie ? cookie.slice(0, 60) + '...' : 'none');

const paths = process.argv.slice(4);
for (const p of paths) {
  const url = p.startsWith('http') ? p : `${API}${p}`;
  try {
    const r = await axios.get(url, { headers: headers(token, cookie), validateStatus: () => true, timeout: 25000 });
    const body = typeof r.data === 'string' ? r.data.slice(0, 150) : JSON.stringify(r.data).slice(0, 300);
    console.log(String(r.status).padEnd(4), p, '|', body);
  } catch (e) { console.log('ERR ', p, e.message); }
}
