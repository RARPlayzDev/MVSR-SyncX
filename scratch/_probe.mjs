/* TEMP anonymous endpoint discovery: calibrate 401 (exists) vs 404 (missing) */
import axios from 'axios';
import crypto from 'node:crypto';

const API = 'https://api.campx.in';
const CLIENT_ID = 'efa4ddab-3031-4370-ad77-46557d4f0890';
const CLIENT_SECRET = '9KubLTSkNJMStC+Q3MhXUHPCfgbkkEb4ssyib0jfaMs=';
const TENANT = 'mvsr';

function clientHeader() {
  const part = Buffer.from(JSON.stringify({ clientId: CLIENT_ID, iat: Math.floor(Date.now() / 1000) })).toString('base64url');
  const sig = crypto.createHmac('sha256', CLIENT_SECRET).update(part).digest('base64url');
  return `${part}.${sig}`;
}
const headers = {
  'x-tenant-id': TENANT,
  'x-institution-code': TENANT,
  'x-platform-id': 'campx',
  'x-campx-client': clientHeader(),
  Accept: 'application/json, text/plain, */*'
};

const paths = process.argv.slice(2);
for (const p of paths) {
  try {
    const r = await axios.get(`${API}${p}`, { headers, validateStatus: () => true, timeout: 20000 });
    const body = typeof r.data === 'string' ? r.data.slice(0, 120) : JSON.stringify(r.data).slice(0, 200);
    console.log(String(r.status).padEnd(4), p, '|', body);
  } catch (e) {
    console.log('ERR ', p, e.message);
  }
}
