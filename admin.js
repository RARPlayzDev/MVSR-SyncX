/* ============================================================
   MVSR Sync (CampX Edition) — Admin Console
   Generic table-driven CRUD over the Supabase schema.
   ============================================================ */
import { supabase } from './src/lib/supabase.js';

/* ---------- session guard ---------- */
if (!localStorage.getItem('admin_session')) {
  window.location.href = '/admin-login.html';
}

if (!supabase) {
  document.getElementById('admin-content').innerHTML =
    '<div class="card"><div class="card-title">Supabase not configured</div>' +
    '<p class="form-hint">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment.</p></div>';
}

/* ---------- table configuration ---------- */
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const CFG = {
  classes: {
    title: 'Classes / Sections',
    pk: 'id',
    fields: [
      { name: 'id', label: 'Class ID', type: 'text', required: true, help: 'e.g. CSE-3A — used by timetable + exceptions' },
      { name: 'name', label: 'Display Name', type: 'text', required: true },
    ],
  },
  timetables: {
    title: 'Timetable',
    pk: 'id',
    fields: [
      { name: 'class_id', label: 'Class', type: 'class' },
      { name: 'day_of_week', label: 'Day', type: 'select', options: DAYS },
      { name: 'periods', label: 'Periods (JSON)', type: 'json', help: '{"09:30-10:20":{"subject":"DM","room":"B-201"}, "10:20-11:10":{"subject":"OOP","room":"B-202"}}' },
    ],
  },
  schedule_exceptions: {
    title: 'Schedule Overrides',
    pk: 'id',
    fields: [
      { name: 'class_id', label: 'Class', type: 'class' },
      { name: 'specific_date', label: 'Date', type: 'date', required: true },
      { name: 'action', label: 'Action', type: 'select', options: ['CANCEL', 'REPLACE', 'ADD', 'RESCHEDULE'] },
      { name: 'time_slot', label: 'Time Slot', type: 'text', help: 'Must match the timetable slot, e.g. 09:30-10:20' },
      { name: 'subject', label: 'Subject', type: 'text' },
      { name: 'room', label: 'Room', type: 'text' },
    ],
  },
  exam_schedules: {
    title: 'Exam Schedules',
    pk: 'id',
    fields: [
      { name: 'exam_name', label: 'Exam Name', type: 'text', required: true },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'subject', label: 'Subject', type: 'text' },
      { name: 'start_time', label: 'Start Time', type: 'text', help: 'HH:MM (24h)' },
      { name: 'end_time', label: 'End Time', type: 'text' },
      { name: 'room', label: 'Room', type: 'text' },
      { name: 'target_sections', label: 'Target Sections', type: 'list', help: 'Comma separated, e.g. CSE-3A, CSE-3B (blank = all)' },
    ],
  },
  almanacs: {
    title: 'Academic Almanac',
    pk: 'id',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'type', label: 'Type', type: 'select', options: ['Holiday', 'Exam', 'Event', 'Classroom'] },
      { name: 'start_date', label: 'Start Date', type: 'date', required: true },
      { name: 'end_date', label: 'End Date', type: 'date', help: 'Leave blank for single day' },
    ],
  },
  users_access: {
    title: 'User Access Control',
    pk: 'roll_number',
    fields: [
      { name: 'roll_number', label: 'Roll Number', type: 'text', required: true },
      { name: 'name', label: 'Name', type: 'text' },
      { name: 'section', label: 'Section', type: 'text' },
      { name: 'status', label: 'Status', type: 'select', options: ['allowed', 'restricted', 'banned'] },
      { name: 'timeout_until', label: 'Timeout Until', type: 'datetime-local', help: 'Only for restricted users (optional)' },
    ],
  },
  announcements: {
    title: 'Announcements',
    pk: 'id',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'message', label: 'Message', type: 'textarea', required: true },
      { name: 'type', label: 'Type', type: 'select', options: ['info', 'warning', 'alert'] },
      { name: 'expires_at', label: 'Expires At', type: 'datetime-local', help: 'Optional' },
    ],
  },
};

let currentTable = 'classes';
let classOptions = [];

/* ---------- helpers ---------- */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, ok = true) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.borderColor = ok ? 'rgba(52,211,153,.5)' : 'rgba(248,113,113,.5)';
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2600);
}

function fmtCell(val, type) {
  if (val === null || val === undefined || val === '') return '<span style="opacity:.35">—</span>';
  if (type === 'json') {
    const s = JSON.stringify(val);
    return `<code style="font-size:.72rem;opacity:.8">${esc(s.length > 90 ? s.slice(0, 90) + '…' : s)}</code>`;
  }
  if (type === 'list' && Array.isArray(val)) return esc(val.join(', '));
  if (type === 'datetime-local') return esc(new Date(val).toLocaleString());
  if (type === 'date') return esc(String(val).slice(0, 10));
  return esc(val);
}


/* ---------- rendering ---------- */
async function loadClasses() {
  if (!supabase) return;
  const { data } = await supabase.from('classes').select('id').order('id');
  classOptions = (data || []).map((c) => c.id);
}

function renderNav() {
  document.querySelectorAll('.admin-link[data-table]').forEach((a) => {
    a.classList.toggle('active', a.dataset.table === currentTable);
    a.onclick = () => { currentTable = a.dataset.table; render(); };
  });
}

async function render() {
  if (!supabase) return;
  const cfg = CFG[currentTable] || { title: currentTable, pk: 'id', fields: [] };
  $('#admin-table-title').textContent = cfg.title;
  $('#admin-actions').innerHTML = currentTable === 'app_settings'
    ? ''
    : `<button class="btn btn-primary" onclick="openEditModal('${currentTable}')"><i class="fa-solid fa-plus"></i> Add New</button>`;
  $('#admin-content').innerHTML = '<div class="empty"><i class="fa-solid fa-circle-notch fa-spin"></i></div>';

  if (currentTable === 'app_settings') return renderSettings();

  const { data, error } = await supabase.from(currentTable).select('*').limit(500);
  if (error) {
    $('#admin-content').innerHTML = `<div class="empty"><i class="fa-solid fa-triangle-exclamation"></i><br>${esc(error.message)}</div>`;
    return;
  }
  if (!data || data.length === 0) {
    $('#admin-content').innerHTML = `<div class="empty"><i class="fa-solid fa-inbox"></i><br>Nothing here yet — add the first record.</div>`;
    return;
  }

  const cols = cfg.fields;
  const rows = data.map((row) => {
    const tds = cols.map((f) => `<td>${fmtCell(row[f.name], f.type)}</td>`).join('');
    const pkVal = esc(row[cfg.pk]);
    const rowData = JSON.stringify(row).replace(/'/g, '&#39;');
    return `<tr>${tds}
      <td><div class="row-actions">
        <button class="icon-btn-s" title="Edit" onclick='openEditModal("${currentTable}", ${rowData})'><i class="fa-solid fa-pen"></i></button>
        <button class="icon-btn-s danger" title="Delete" onclick="deleteRow('${currentTable}', '${pkVal}')"><i class="fa-solid fa-trash"></i></button>
      </div></td></tr>`;
  }).join('');

  $('#admin-content').innerHTML = `
    <div class="card">
      <table class="data">
        <thead><tr>${cols.map((f) => `<th>${esc(f.label)}</th>`).join('')}<th style="text-align:right">Actions</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

/* ---------- app settings (single row form) ---------- */
async function renderSettings() {
  const { data } = await supabase.from('app_settings').select('*').eq('id', 'global').maybeSingle();
  const s = data || {};
  const toggles = [
    ['whitelist_enabled', 'Whitelist Mode (only allowed rolls can log in)'],
    ['countdown_enabled', 'Show Event Countdown'],
    ['maintenance_enabled', 'Maintenance Mode'],
  ];
  const dt = (v) => (v ? new Date(v).toISOString().slice(0, 16) : '');
  $('#admin-content').innerHTML = `
    <div class="card"><div class="card-title">Global Settings</div>
      ${toggles.map(([k, label]) => `
        <div class="toggle-row"><span>${label}</span><input type="checkbox" id="set-${k}" ${s[k] ? 'checked' : ''}></div>`).join('')}
      <div class="form-grid" style="margin-top:14px">
        <div class="form-field"><label>Countdown Title</label><input id="set-countdown_title" value="${esc(s.countdown_title || '')}"></div>
        <div class="form-field"><label>Countdown Target</label><input id="set-countdown_target" type="datetime-local" value="${dt(s.countdown_target)}"></div>
        <div class="form-field"><label>Final Working Day</label><input id="set-final_working_day" type="date" value="${esc((s.final_working_day || '').slice(0, 10))}"></div>
        <div class="form-field"><label>Maintenance Start</label><input id="set-maintenance_start" type="datetime-local" value="${dt(s.maintenance_start)}"></div>
        <div class="form-field"><label>Maintenance End</label><input id="set-maintenance_end" type="datetime-local" value="${dt(s.maintenance_end)}"></div>
      </div>
      <div style="margin-top:16px"><button class="btn btn-primary" onclick="saveSettings()"><i class="fa-solid fa-floppy-disk"></i> Save Settings</button></div>
    </div>`;
}

window.saveSettings = async function () {
  const g = (id) => document.getElementById(id);
  const payload = {
    id: 'global',
    whitelist_enabled: g('set-whitelist_enabled').checked,
    countdown_enabled: g('set-countdown_enabled').checked,
    maintenance_enabled: g('set-maintenance_enabled').checked,
    countdown_title: g('set-countdown_title').value || null,
    countdown_target: g('set-countdown_target').value || null,
    final_working_day: g('set-final_working_day').value || null,
    maintenance_start: g('set-maintenance_start').value || null,
    maintenance_end: g('set-maintenance_end').value || null,
  };
  const { error } = await supabase.from('app_settings').upsert(payload);
  error ? toast(error.message, false) : toast('Settings saved');
};


/* ---------- edit modal ---------- */
window.openEditModal = function (table, row = null) {
  const cfg = CFG[table];
  if (!cfg) return;
  const editing = !!row;
  const title = editing ? `Edit ${cfg.title.replace(/s$/, '')}` : `Add to ${cfg.title}`;

  const inputs = cfg.fields.map((f) => {
    const val = row?.[f.name] ?? '';
    let input;
    if (f.type === 'class') {
      const opts = ['<option value="">— none —</option>', ...classOptions.map((c) => `<option ${c === val ? 'selected' : ''}>${esc(c)}</option>`)].join('');
      input = `<select id="mf-${f.name}">${opts}</select>`;
    } else if (f.type === 'select') {
      const opts = f.options.map((o) => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('');
      input = `<select id="mf-${f.name}">${opts}</select>`;
    } else if (f.type === 'json') {
      input = `<textarea id="mf-${f.name}" placeholder='${esc(f.help || '')}'>${esc(typeof val === 'object' ? JSON.stringify(val, null, 2) : val)}</textarea>`;
    } else if (f.type === 'textarea') {
      input = `<textarea id="mf-${f.name}" style="min-height:110px;font-family:inherit">${esc(val)}</textarea>`;
    } else if (f.type === 'list') {
      input = `<input id="mf-${f.name}" value="${esc(Array.isArray(val) ? val.join(', ') : val)}" placeholder="${esc(f.help || '')}">`;
    } else if (f.type === 'datetime-local') {
      const v = val ? new Date(val).toISOString().slice(0, 16) : '';
      input = `<input id="mf-${f.name}" type="datetime-local" value="${v}">`;
    } else if (f.type === 'date') {
      input = `<input id="mf-${f.name}" type="date" value="${esc(String(val).slice(0, 10))}">`;
    } else {
      input = `<input id="mf-${f.name}" value="${esc(val)}" ${f.required ? 'required' : ''}>`;
    }
    return `<div class="form-field"><label>${esc(f.label)}</label>${input}${f.help && f.type !== 'json' && f.type !== 'list' ? `<span class="form-hint" style="margin-top:4px">${esc(f.help)}</span>` : ''}</div>`;
  }).join('');

  $('#edit-form-wrap').innerHTML = `
    <div class="card-title" style="padding:18px 18px 0">${title}</div>
    <form id="edit-form" class="form-grid" style="padding:16px 18px 18px">${inputs}
      <div style="display:flex;gap:10px;margin-top:6px">
        <button type="submit" class="btn btn-primary" style="flex:1"><i class="fa-solid fa-check"></i> ${editing ? 'Save Changes' : 'Create'}</button>
        <button type="button" class="btn btn-ghost" onclick="closeEditModal()">Cancel</button>
      </div>
    </form>`;
  $('#edit-modal').style.display = 'flex';

  $('#edit-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {};
    for (const f of cfg.fields) {
      const raw = document.getElementById(`mf-${f.name}`).value;
      if (f.type === 'json') {
        if (raw.trim() === '') continue;
        try { payload[f.name] = JSON.parse(raw); }
        catch { return toast('Must be valid JSON', false); }
      } else if (f.type === 'list') {
        payload[f.name] = raw.split(',').map((s) => s.trim()).filter(Boolean);
      } else if (f.type === 'class' || f.type === 'select') {
        payload[f.name] = raw || null;
      } else if (f.type === 'datetime-local') {
        payload[f.name] = raw ? new Date(raw).toISOString() : null;
      } else {
        payload[f.name] = raw || null;
      }
    }
    let err;
    if (editing) {
      ({ error: err } = await supabase.from(table).update(payload).eq(cfg.pk, row[cfg.pk]));
    } else {
      ({ error: err } = await supabase.from(table).insert(payload));
    }
    if (err) return toast(err.message, false);
    closeEditModal();
    toast(editing ? 'Record updated' : 'Record created');
    render();
  };
};

window.closeEditModal = function () {
  $('#edit-modal').style.display = 'none';
  $('#edit-form-wrap').innerHTML = '';
};

window.deleteRow = async function (table, pkVal) {
  if (!confirm('Delete this record permanently?')) return;
  const { error } = await supabase.from(table).delete().eq(CFG[table].pk, pkVal);
  error ? toast(error.message, false) : toast('Deleted');
  render();
};

/* ---------- boot ---------- */
$('#admin-logout').onclick = () => {
  localStorage.removeItem('admin_session');
  window.location.href = '/admin-login.html';
};

(async function boot() {
  renderNav();
  await loadClasses();
  render();
})();
