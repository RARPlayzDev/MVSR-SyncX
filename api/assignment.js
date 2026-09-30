import { CAMPX_BASE, campxGet, campxPost, campxPostForm } from './lib/campx.js';

/* ============================================================
   Assignment submission proxy — CampX student API
   ------------------------------------------------------------
   Routes extracted from production chunk 53951 (module 93436):
     GET  /student-api/student-assignments/{id}
     POST /student-api/student-assignments/upload-submission-file
            multipart: file + assignmentId  → JSON { key }
     POST /student-api/student-assignments
            { assignmentId, fileKey, isSubmitted: true }
     POST /student-api/student-assignments/delete-submission
            { assignmentId }

   Upload channel: the browser base64-encodes the file into a JSON
   body; this function rebuilds a FormData in memory and forwards it
   straight to CampX. There is NO fs usage anywhere in this file —
   the file bytes are never persisted on this server.

   Cap: base64 inflates ~33%, and serverless request bodies are
   limited to ~4.5 MB, so files are capped at 3.2 MB.
   ============================================================ */

const MAX_FILE_BYTES = 3.2 * 1024 * 1024;

function sessionExpired(res) {
  return res.status(401).json({ error: 'Session expired', sessionExpired: true });
}

export default async function(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST,DELETE');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  const cookieString = req.headers['x-campx-cookies'] || null;
  const action = String(req.query.action || '');

  try {
    // ---- detail: GET /student-assignments/{id} ----
    if (action === 'detail') {
      if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET for detail' });
      const id = req.query.id;
      if (id == null || id === '') return res.status(400).json({ error: 'id required' });
      const data = await campxGet(`${CAMPX_BASE}/student-api/student-assignments/${encodeURIComponent(id)}`,
        token, { timeout: 20000, retries: 0, cookieString });
      return res.status(200).json({ success: true, data });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const body = req.body || {};

    // ---- upload: multipart forwarded in-memory → returns CampX file key ----
    if (action === 'upload') {
      const { assignmentId, fileName, mime, dataBase64 } = body;
      if (assignmentId == null || assignmentId === '' || !fileName || !dataBase64) {
        return res.status(400).json({ error: 'assignmentId, fileName and dataBase64 are required' });
      }
      let buf;
      try {
        buf = Buffer.from(String(dataBase64), 'base64');
      } catch {
        return res.status(400).json({ error: 'dataBase64 is not valid base64' });
      }
      if (!buf.length) return res.status(400).json({ error: 'File is empty' });
      if (buf.length > MAX_FILE_BYTES) {
        return res.status(413).json({ error: `File too large (${(buf.length / 1048576).toFixed(1)} MB). Max 3.2 MB.` });
      }

      const form = new FormData();
      form.append('file', new Blob([buf], { type: mime || 'application/octet-stream' }), String(fileName));
      form.append('assignmentId', String(assignmentId)); // FormData always sends strings (matches the web app)

      const data = await campxPostForm(
        `${CAMPX_BASE}/student-api/student-assignments/upload-submission-file`,
        form, token, { cookieString, timeout: 60000 }
      );
      const key = (data && typeof data === 'object' && (data.key ?? data?.data?.key)) || null;
      if (!key) {
        return res.status(502).json({ error: 'CampX accepted the upload but returned no file key' });
      }
      return res.status(200).json({ success: true, key, data });
    }

    // ---- submit: POST /student-assignments {assignmentId, fileKey, isSubmitted:true} ----
    if (action === 'submit') {
      const { assignmentId, fileKey } = body;
      if (assignmentId == null || assignmentId === '' || !fileKey) {
        return res.status(400).json({ error: 'assignmentId and fileKey are required' });
      }
      const data = await campxPost(`${CAMPX_BASE}/student-api/student-assignments`,
        { assignmentId: String(assignmentId), fileKey, isSubmitted: true },
        token, { cookieString, timeout: 20000 });
      return res.status(200).json({ success: true, data });
    }

    // ---- delete: POST /student-assignments/delete-submission {assignmentId} ----
    if (action === 'delete') {
      const { assignmentId } = body;
      if (assignmentId == null || assignmentId === '') {
        return res.status(400).json({ error: 'assignmentId is required' });
      }
      const data = await campxPost(`${CAMPX_BASE}/student-api/student-assignments/delete-submission`,
        { assignmentId: String(assignmentId) },
        token, { cookieString, timeout: 20000 });
      return res.status(200).json({ success: true, data });
    }

    return res.status(400).json({ error: 'Unknown action. Use ?action=detail|upload|submit|delete' });
  } catch (error) {
    if (error.code === 'SESSION_EXPIRED') return sessionExpired(res);
    const status = error?.cause?.response?.status ?? null;
    console.error('[assignment]', error.message);
    if (status) {
      return res.status(502).json({ error: `CampX rejected the request (${status}). Try again.` });
    }
    return res.status(502).json({ error: 'Could not reach CampX. Try again.' });
  }
}
