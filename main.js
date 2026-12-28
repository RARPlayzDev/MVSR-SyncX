/* ============================================================
   MVSR Sync — CampX Edition · main app logic
   ============================================================ */

const $ = (id) => document.getElementById(id);

const state = {
  token: localStorage.getItem('campx_token'),
  cookieString: localStorage.getItem('campx_cookie') || '',
  profile: JSON.parse(localStorage.getItem('campx_profile') || 'null'),
  remember: localStorage.getItem('campx_remember') !== 'false',
  attendance: null,
  timetableCache: new Map(),
  ttMarks: {}, // dateKey → { normSubject: 'present'|'absent' } from CampX sessions
  selectedDate: new Date(),
  currentTheme: localStorage.getItem('campx_theme') || 'dark',
  lastResults: null,
  lastView: null,
  config: null, // admin-managed app settings
  learning: null, // Learning Management payload (courses/assessments/content)
};

// Immediate live prefetch on Frame 0: start fetching live attendance & timetable right as script loads
let _fastAttendancePromise = null;
let _fastTimetablePromise = null;
if (state.token) {
  const cr = state.profile?.classRoomId ?? state.profile?.classroomId;
  const sem = state.profile?.semNo;
  const sec = state.profile?.section;
  const q = [];
  if (cr) q.push('classroomId=' + encodeURIComponent(cr));
  if (sem) q.push('semNo=' + encodeURIComponent(sem));
  // Fire immediately to eliminate waterfall
  setTimeout(() => {
    if (state.token) {
      if (!_fastAttendancePromise) {
        _fastAttendancePromise = api('/api/attendance' + (q.length ? '?' + q.join('&') : '')).catch(() => null);
      }
      if (!_fastTimetablePromise && sec) {
        const todayKey = fmtDateKey(new Date());
        _fastTimetablePromise = fetchTimetableJson(todayKey).catch(() => null);
      }
    }
  }, 0);
}
// ---------- Saved credentials (Remember me) ----------
// CampX session tokens expire after a few hours, so "remember me" stores the
// login credentials (encoded) and silently re-logs-in when a session dies.
const CREDS_KEY = 'campx_saved_creds';
function saveCreds(username, password) {
  try {
    localStorage.setItem(CREDS_KEY, JSON.stringify({ u: username, p: btoa(encodeURIComponent(password)) }));
  } catch { /* storage unavailable */ }
}
function loadCreds() {
  try {
    const raw = localStorage.getItem(CREDS_KEY);
    if (!raw) return null;
    const { u, p } = JSON.parse(raw);
    return { username: u, password: decodeURIComponent(atob(p)) };
  } catch { return null; }
}
function clearCreds() { localStorage.removeItem(CREDS_KEY); }

// ---------- Shared Supabase client (module cached — imported once) ----------
let _sbClientPromise = null;
function supabaseClient() {
  if (!_sbClientPromise) {
    _sbClientPromise = import('https://esm.sh/@supabase/supabase-js@2')
      .then(mod => mod.createClient(
        import.meta.env.VITE_SUPABASE_URL,
        import.meta.env.VITE_SUPABASE_ANON_KEY
      ))
      .catch(err => { _sbClientPromise = null; throw err; });
  }
  return _sbClientPromise;
}

// ---------- App config (admin-managed: maintenance, countdown, final day, gates) ----------
async function loadAppConfig(force = false) {
  if (state._configLoaded && !force) {
    applyMaintenance();
    applyBunkGate();
    return;
  }
  state._configLoaded = true;
  try {
    const json = await fetch('/api/app-config').then(r => r.json());
    state.config = json.success ? (json.settings || {}) : {};
  } catch { state.config = {}; }
  applyMaintenance();
  startCountdown();
  applyBunkGate();
  if (!window._maintPoll) window._maintPoll = setInterval(applyMaintenance, 60000);
}

function maintenanceActive() {
  const c = state.config;
  if (!c?.maintenance_enabled) return false;
  const now = Date.now();
  if (c.maintenance_start && now < Date.parse(c.maintenance_start)) return false;
  if (c.maintenance_end && now > Date.parse(c.maintenance_end)) return false;
  return true;
}

function inList(list) {
  const roll = (state.profile?.roll || state.profile?.rollNo || state.profile?.roll_number || state.profile?.username || '').trim();
  if (!roll) return false;
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const targetNorm = norm(roll);
  const items = String(list || '').split(',').map(s => s.trim()).filter(Boolean);
  return items.some(it => it.toLowerCase() === roll.toLowerCase() || (targetNorm && norm(it) === targetNorm));
}

function applyMaintenance() {
  const ov = $('maintenance-overlay');
  if (!ov) return;
  const active = maintenanceActive() && !inList(state.config?.maintenance_whitelist);
  ov.style.display = active ? 'flex' : 'none';
  const t = $('maint-timer');
  if (!t) return;
  if (t._timer) { clearInterval(t._timer); t._timer = null; }
  if (!active) return;
  const end = state.config?.maintenance_end ? Date.parse(state.config.maintenance_end) : null;
  if (!end) { t.textContent = "We'll be back shortly."; return; }
  const tick = () => {
    const diff = end - Date.now();
    if (diff <= 0) { t.textContent = 'Back online'; clearInterval(t._timer); t._timer = null; applyMaintenance(); return; }
    t.textContent = `Back in ${Math.floor(diff / 3.6e6)}h ${Math.floor(diff % 3.6e6 / 6e4)}m ${Math.floor(diff % 6e4 / 1e3)}s`;
  };
  tick();
  t._timer = setInterval(tick, 1000);
}

function toggleCountdownCard(forceState = null) {
  const card = $('countdown-card');
  const pill = $('countdown-pill');
  if (!card) return;
  const open = forceState != null ? forceState : (card.style.display === 'none');
  card.style.display = open ? 'block' : 'none';
  if (pill) {
    const icon = pill.querySelector('i');
    if (icon) icon.className = open ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-up';
  }
}
window.toggleCountdownCard = toggleCountdownCard;

function startCountdown() {
  const box = $('countdown-panel');
  if (!box) return;
  const c = state.config;
  if (!c?.countdown_enabled || !c.countdown_target || Date.now() >= Date.parse(c.countdown_target)) {
    box.style.display = 'none';
    if (box._timer) clearInterval(box._timer);
    return;
  }
  box.style.display = 'flex';
  const label = c.countdown_title || 'Upcoming Event';
  const title = $('countdown-title');
  const pillTitle = $('countdown-pill-title');
  if (title) title.textContent = label;
  if (pillTitle) pillTitle.textContent = label;

  const target = Date.parse(c.countdown_target);
  if (box._timer) clearInterval(box._timer);
  const pad2 = (n) => String(Math.max(0, n)).padStart(2, '0');
  const tick = () => {
    const diff = target - Date.now();
    if (diff <= 0) {
      box.style.display = 'none';
      clearInterval(box._timer);
      box._timer = null;
      return;
    }
    const d = Math.floor(diff / 864e5);
    const h = Math.floor(diff % 864e5 / 3.6e6);
    const m = Math.floor(diff % 3.6e6 / 6e4);
    const s = Math.floor(diff % 6e4 / 1e3);
    const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    set('cd-d', pad2(d));
    set('cd-h', pad2(h));
    set('cd-m', pad2(m));
    set('cd-s', pad2(s));
    const pillTime = $('countdown-pill-time');
    if (pillTime) {
      pillTime.textContent = d > 0 ? `${d}d ${pad2(h)}h ${pad2(m)}m` : `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
    }
  };
  tick();
  box._timer = setInterval(tick, 1000);
  try { updateFestiveSeason(); } catch (_) {}
}

let _snowRaf = null;
function isFestiveSeasonWindow() {
  const now = new Date();
  const m = now.getMonth();
  const d = now.getDate();
  if ((m === 11 && d >= 20) || (m === 0 && d <= 5)) return true;
  const title = (state.config?.countdown_title || '').toLowerCase();
  return Boolean(state.config?.countdown_enabled && /(new\s*year|winter|xmas|christmas|festive|2027)/.test(title));
}

function updateFestiveSeason() {
  const canvas = $('festive-snow-canvas');
  if (!canvas) return;
  const active = isFestiveSeasonWindow();
  document.body.classList.toggle('festive-season', active);
  canvas.classList.toggle('active', active);
  if (!active) {
    if (_snowRaf) { cancelAnimationFrame(_snowRaf); _snowRaf = null; }
    return;
  }
  if (_snowRaf) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let w = 0, h = 0;
  const resize = () => {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener('resize', resize, { passive: true });

  const isMobile = window.innerWidth <= 640;
  const flakeCount = isMobile ? 42 : 76;
  const makeFlake = (randomY = false) => {
    const fg = Math.random() < 0.68;
    return {
      x: Math.random() * (w || 400),
      y: randomY ? Math.random() * (h || 700) : -8 - Math.random() * 40,
      r: fg ? (1.4 + Math.random() * 2.0) : (0.9 + Math.random() * 1.4),
      vy: fg ? (0.55 + Math.random() * 0.75) : (0.3 + Math.random() * 0.45),
      vx: (Math.random() - 0.5) * 0.35,
      a: fg ? (0.45 + Math.random() * 0.45) : (0.15 + Math.random() * 0.25),
      fg,
      gold: fg && Math.random() < 0.1
    };
  };
  const flakes = Array.from({ length: flakeCount }, () => makeFlake(true));
  const sliders = []; // snow tufts slipping off heavy boxes

  const boxMap = new WeakMap();
  let visibleBoxes = [];
  let lastScan = 0;
  const BIN_W = 10;
  const MAX_PILE = 11;

  const scanBoxes = () => {
    const els = document.querySelectorAll(
      '.screen.active .panel, .screen.active .login-card-cool, .screen.active .tool-card, .screen.active .subject-card, .screen.active .lm-card, #countdown-pill, #countdown-card'
    );
    const next = [];
    for (const el of els) {
      if (el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 50 || r.height < 26 || r.top < 14 || r.top > h - 18) continue;
      const binsCount = Math.max(4, Math.floor((r.width - 16) / BIN_W));
      let rec = boxMap.get(el);
      if (!rec || rec.bins.length !== binsCount) {
        rec = { bins: new Float32Array(binsCount), el };
        boxMap.set(el, rec);
      }
      next.push({ el, left: r.left + 8, right: r.right - 8, top: r.top, bins: rec.bins });
    }
    visibleBoxes = next;
  };
  window.addEventListener('scroll', () => { lastScan = 0; }, { passive: true });
  scanBoxes();

  let frame = 0;
  const step = (now) => {
    if (!canvas.classList.contains('active')) { _snowRaf = null; return; }
    if (!document.hidden) {
      frame++;
      if (now - lastScan > 280) {
        scanBoxes();
        lastScan = now;
      }

      ctx.clearRect(0, 0, w, h);

      // 1. Update & draw cozy accumulated snow caps on top of boxes
      for (const b of visibleBoxes) {
        const bins = b.bins;
        const len = bins.length;

        // Smooth snow drift & trigger slow slipping when pile gets heavy
        if (frame % 3 === 0) {
          for (let i = 1; i < len - 1; i++) {
            const avg = (bins[i - 1] + bins[i] * 2 + bins[i + 1]) * 0.25;
            bins[i] = avg;
            // Heavy snow slowly slips off toward nearest edge
            if (bins[i] > 7.4 && Math.random() < 0.045 && sliders.length < 36) {
              const dir = i < len * 0.5 ? -1 : 1;
              const dropAmt = 2.4 + Math.random() * 1.6;
              bins[i] = Math.max(1.5, bins[i] - dropAmt);
              if (bins[i - 1] > 1) bins[i - 1] -= 0.7;
              if (bins[i + 1] > 1) bins[i + 1] -= 0.7;
              sliders.push({
                x: b.left + i * BIN_W + BIN_W * 0.5,
                y: b.top - bins[i] * 0.5,
                vx: dir * (0.45 + Math.random() * 0.55),
                vy: 0.15,
                r: 2.0 + Math.random() * 1.8,
                edgeX: dir < 0 ? b.left - 4 : b.right + 4,
                sliding: true,
                a: 0.85
              });
            }
          }
          // Taper corners cleanly
          bins[0] *= 0.75;
          bins[len - 1] *= 0.75;
        }

        // Draw smooth snow cap curve along top of box
        let hasSnow = false;
        for (let i = 0; i < len; i++) { if (bins[i] > 0.35) { hasSnow = true; break; } }
        if (hasSnow) {
          ctx.beginPath();
          ctx.moveTo(b.left, b.top + 1);
          for (let i = 0; i < len; i++) {
            const cx = b.left + i * BIN_W + BIN_W * 0.5;
            const cy = b.top - bins[i];
            ctx.lineTo(cx, cy);
          }
          ctx.lineTo(b.right, b.top + 1);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, b.top - MAX_PILE, 0, b.top + 2);
          grad.addColorStop(0, 'rgba(248, 250, 252, 0.88)');
          grad.addColorStop(1, 'rgba(203, 213, 225, 0.42)');
          ctx.fillStyle = grad;
          ctx.fill();
        }
      }

      // 2. Update & draw slipping snow tufts
      for (let i = sliders.length - 1; i >= 0; i--) {
        const s = sliders[i];
        if (s.sliding) {
          s.x += s.vx;
          s.y += 0.08;
          if ((s.vx < 0 && s.x <= s.edgeX) || (s.vx > 0 && s.x >= s.edgeX)) {
            s.sliding = false;
            s.vy = 0.7;
          }
        } else {
          s.vy = Math.min(2.6, s.vy + 0.06);
          s.y += s.vy;
          s.x += s.vx * 0.35;
          s.a -= 0.008;
        }
        if (s.y > h + 10 || s.a <= 0.05) {
          sliders.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(248, 250, 252, ${s.a})`;
        ctx.fill();
      }

      // 3. Update & draw falling snowflakes + box landing collisions
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const prevY = f.y;
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.y * 0.016 + i) * 0.25;
        if (f.x > w + 6) f.x = -6;
        if (f.x < -6) f.x = w + 6;

        let landed = false;
        if (f.fg && visibleBoxes.length) {
          for (const b of visibleBoxes) {
            if (f.x >= b.left && f.x <= b.right && prevY <= b.top + 3 && f.y >= b.top - 3) {
              const idx = Math.min(b.bins.length - 1, Math.max(0, Math.floor((f.x - b.left) / BIN_W)));
              b.bins[idx] = Math.min(MAX_PILE, b.bins[idx] + 0.95);
              if (idx > 0) b.bins[idx - 1] = Math.min(MAX_PILE, b.bins[idx - 1] + 0.45);
              if (idx < b.bins.length - 1) b.bins[idx + 1] = Math.min(MAX_PILE, b.bins[idx + 1] + 0.45);
              landed = true;
              break;
            }
          }
        }

        if (landed || f.y > h + 8) {
          flakes[i] = makeFlake(false);
          continue;
        }

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = f.gold ? `rgba(251, 191, 36, ${f.a})` : `rgba(248, 250, 252, ${f.a})`;
        ctx.fill();
      }
    }
    _snowRaf = requestAnimationFrame(step);
  };
  _snowRaf = requestAnimationFrame(step);
}

function applyBunkGate() {
  const bunkCard = $('tool-bunkmeter');
  if (bunkCard) bunkCard.style.display = '';
  const holCard = $('tool-holiday');
  if (!holCard) return;
  const restriction = (state.config?.bunk_meter_restricted_to || '').trim();
  const allowed = !restriction || inList(restriction);
  holCard.style.display = allowed ? '' : 'none';
  if (!allowed && state.lastView === 'view-holidayplanner') switchView('view-more');
}
window.applyBunkGate = applyBunkGate;

function concludedCard() {
  return `<div class="panel glass period-card holiday" style="text-align:center;flex-direction:column;gap:10px">
    <i class="fa-solid fa-flag-checkered" style="font-size:1.8rem;color:var(--warn)"></i>
    <strong style="font-size:1.05rem">Classes Concluded</strong>
    <span class="sub">The semester has wrapped up. Exams and holidays still show.</span>
  </div>`;
}

// ---------- Helpers ----------
function toast(msg, isErr = false) {
  const t = $('toast');
  t.innerHTML = `<i class="fa-solid ${isErr ? 'fa-circle-exclamation' : 'fa-circle-check'}"></i>${msg}`;
  t.classList.toggle('error', isErr);
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 3200);
}

function fmtPct(v) {
  const n = parseFloat(v) || 0;
  return n.toFixed(1);
}

function initials(name) {
  return (name || 'MS').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
}

function applyTheme(theme) {
  state.currentTheme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('campx_theme', theme);
  const btn = $('theme-toggle');
  if (btn) btn.innerHTML = `<i class="fa-solid fa-${theme === 'dark' ? 'moon' : 'sun'}"></i>`;
}

// ---------- Screen / view switching ----------
function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(screenId)?.classList.add('active');
}

function switchView(targetId) {
  if (targetId === state.lastView && targetId !== 'view-home') {
    if (document.querySelector('.view.active')?.id === targetId) { closeNav(); return; }
  }
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  const view = $(targetId);
  if (!view) return;
  view.classList.add('active');
  document.querySelectorAll('.nav-item').forEach(n =>
    n.classList.toggle('active', n.getAttribute('data-view') === targetId));
  state.lastView = targetId;
  closeNav();
  window.scrollTo({ top: 0 });

  // Lazy loads
  if (targetId === 'view-attendance' && state.attendance) switchAttendanceSeg('overall');
  if (targetId === 'view-more') applyBunkGate();
  if (targetId === 'view-gpacalculator') initGPA();
  if (targetId === 'view-results') {
    if (state.lastResults) renderSemesterResults(state.lastResults);
    else fetchSemesterResults();
  }
  if (targetId === 'view-timetable') ensureHolidays().then(() => { try { buildDateSlider(); } catch (_) {} });
  if (targetId === 'view-profile') renderProfile();
  if (targetId === 'view-holidayplanner') {
    const restriction = (state.config?.bunk_meter_restricted_to || '').trim();
    if (restriction && !inList(restriction)) { switchView('view-more'); return; }
    loadHolidayPlanner();
  }
  if (targetId === 'view-halltickets') loadHallTickets();
  if (targetId === 'view-feeledger') loadFeeLedger();
  if (targetId === 'view-learning') loadLearning();
  if (targetId === 'view-assignments') {
    if (state.learning) renderAssignmentsView();
    else loadLearning().then(() => renderAssignmentsView());
  }
}
window.switchView = switchView;

function openNav() { document.body.classList.add('nav-open'); }
function closeNav() { document.body.classList.remove('nav-open'); }
window.closeNav = closeNav;
window.openNav = openNav;

// ---------- Nav / topbar wiring ----------
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => switchView(item.getAttribute('data-view')));
});
$('menu-btn')?.addEventListener('click', () => document.body.classList.contains('nav-open') ? closeNav() : openNav());
$('profile-btn')?.addEventListener('click', () => switchView('view-profile'));
$('nav-scrim')?.addEventListener('click', closeNav);
$('theme-toggle')?.addEventListener('click', () => applyTheme(state.currentTheme === 'dark' ? 'light' : 'dark'));
$('toggle-password')?.addEventListener('click', () => {
  const p = $('password');
  const show = p.type === 'password';
  p.type = show ? 'text' : 'password';
  $('toggle-password').innerHTML = `<i class="fa-solid fa-eye${show ? '-slash' : ''}"></i>`;
});
// ---------- Login ----------
async function doLogin(username, password, remember) {
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || 'Login failed. Try again.');
  }
  state.token = json.token;
  state.cookieString = json.cookieString || null;
  state.profile = json.profile || {};
  if (!state.profile.roll && username) state.profile.roll = username;
  applyBunkGate();
  applyMaintenance();
  localStorage.removeItem('campx_signed_out'); // they signed in again — allow auto-restore
  if (remember) {
    saveCreds(username, password);
    localStorage.setItem('campx_token', state.token);
    localStorage.setItem('campx_cookie', state.cookieString || '');
    localStorage.setItem('campx_profile', JSON.stringify(state.profile));
    localStorage.setItem('campx_remember', 'true');
  } else {
    clearCreds();
    sessionStorage.setItem('campx_token', state.token);
    sessionStorage.setItem('campx_cookie', state.cookieString || '');
    sessionStorage.setItem('campx_profile', JSON.stringify(state.profile));
    localStorage.setItem('campx_remember', 'false');
  }
  await bootDashboard();
}

$('login-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = $('username').value.trim();
  const password = $('password').value;
  const remember = $('remember-me')?.checked ?? true;
  const btn = $('login-btn');
  btn.disabled = true;
  btn.innerHTML = '<span>Syncing...</span><i class="fa-solid fa-circle-notch fa-spin"></i>';

  try {
    await doLogin(username, password, remember);
  } catch (err) {
    toast(err.message || 'Login failed', true);
    btn.disabled = false;
    btn.innerHTML = '<span>Sync In</span><i class="fa-solid fa-arrow-right-to-bracket"></i>';
  }
});

// Prefill saved credentials on the login screen
(function prefillLogin() {
  const c = loadCreds();
  if (c && $('username')) {
    $('username').value = c.username;
    if ($('password')) $('password').value = c.password;
    const rm = $('remember-me');
    if (rm) rm.checked = true;
  }
})();

function logout(manual = true) {
  // Manual logout: clear the SESSION (token, profile, cookies, caches) but KEEP
  // the saved Remember-me credentials so they're prefilled next time you log in.
  // A flag prevents silent auto-relogin until you sign in again.
  try {
    localStorage.removeItem('campx_token');
    localStorage.removeItem('campx_profile');
    localStorage.removeItem('campx_cookie');
    localStorage.removeItem('campx_cache_att');
    localStorage.removeItem('campx_cache_tt');
    sessionStorage.removeItem('campx_token');
    sessionStorage.removeItem('campx_profile');
    sessionStorage.removeItem('campx_cookie');
    if (manual) localStorage.setItem('campx_signed_out', '1');
    else localStorage.removeItem('campx_signed_out');
  } catch { /* storage unavailable */ }
  state.token = null;
  state.profile = null;
  state.cookieString = null;
  state.attendance = null;
  state.timetableCache.clear();
  state.ttMarks = {};
  state._attIdx = null;
  state._holidays = null;
  state._exams = null;
  state._lastTimetableKey = null;
  state.lastView = null;
  reloginPromise = null;
  const d = $('dashboard-screen');
  if (d) d.classList.remove('active'); // force the login screen to actually show
  showScreen('login-screen');
  // Reset the login button — it may have been left in "Syncing..." state
  const lb = $('login-btn');
  if (lb) {
    lb.disabled = false;
    lb.innerHTML = '<span>Sync In</span><i class="fa-solid fa-arrow-right-to-bracket"></i>';
  }
  // Reset nav highlight to Home for the next session
  document.querySelectorAll('.nav-item').forEach(n =>
    n.classList.toggle('active', n.getAttribute('data-view') === 'view-home'));
  // Force-refresh a few seconds after logout so everything comes back brand-new
  if (manual) {
    setTimeout(() => {
      if (!state.token) location.reload(); // skipped if they signed back in during the wait
    }, 3000);
  }
}
window.logout = logout;

// ---------- Profile render ----------
function renderProfile() {
  const p = state.profile || {};
  const set = (el, v) => { if ($(el)) $(el).textContent = v || '—'; };
  set('profile-name', p.name);
  set('profile-section', p.section);
  set('profile-roll', p.roll);
  set('side-name', p.name);
  set('side-roll', p.roll);
  set('side-roll-sub', p.roll ? (p.roll + ' · ' + (p.section || '')) : '');
  set('dash-greeting-name', p.name ? p.name.split(' ').pop() : 'Student');
  set('profile-name-big', p.name);
  set('profile-section-big', p.section);
  set('profile-section-big2', p.section);
  set('profile-roll-big', p.roll);
  set('profile-branch', p.branch);
  set('profile-email', p.email);
  const av = document.querySelectorAll('.side-avatar, .profile-avatar, #top-avatar');
  av.forEach(a => {
    if (p.photo && typeof p.photo === 'string' && (p.photo.startsWith('http') || p.photo.startsWith('data:'))) {
      a.innerHTML = `<img src="${p.photo}" alt="${escapeHtml(p.name || 'Student')}" onerror="this.parentElement.textContent='${initials(p.name)}'"/>`;
    } else {
      a.textContent = initials(p.name);
    }
  });
}
// ---------- Boot ----------
async function bootDashboard() {
  showScreen('dashboard-screen');
  renderProfile();
  applyTheme(state.currentTheme);
  state.selectedDate = new Date();
  buildDateSlider();
  applyBunkGate();
  applyMaintenance();

  // Instant 0ms UI hydration from last known snapshot while live data fetches
  try {
    const cachedAtt = JSON.parse(localStorage.getItem('campx_cache_att') || 'null');
    if (cachedAtt && !state.attendance) {
      state.attendance = cachedAtt;
      try { renderAttendanceHome(); } catch (_) {}
      try { renderSubjectList(); } catch (_) {}
      try { buildSemesterSelect(); } catch (_) {}
      try { initBunkMeter(); } catch (_) {}
    }
    const todayKey = fmtDateKey(new Date());
    const cachedTt = JSON.parse(localStorage.getItem('campx_cache_tt') || 'null');
    if (cachedTt && cachedTt.date === todayKey && cachedTt.data?.success) {
      state.ttMarks[todayKey] = cachedTt.data.marks || {};
      state.timetableCache.set(todayKey, { data: cachedTt.data });
      try { renderHomeTimetable(cachedTt.data); } catch (_) {}
      try { renderTimetable(cachedTt.data); } catch (_) {}
    }
  } catch (_) {}

  loadAppConfig(true); // force reload config to verify whitelist for logged-in profile
  await Promise.allSettled([loadAttendance(), loadHomeTimetable(), loadTimetable(), loadAnnouncements(), loadLearning(), fetchSemesterResults()]);
  applyBunkGate();
}

// Silent re-login using saved credentials (shared promise to avoid stampede)
let reloginPromise = null;
function silentRelogin() {
  const c = loadCreds();
  if (!c) return Promise.resolve(false);
  if (localStorage.getItem('campx_signed_out') === '1') return Promise.resolve(false);
  if (!reloginPromise) {
    reloginPromise = (async () => {
      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: c.username, password: c.password })
        });
        const json = await res.json();
        if (res.ok && json.success) {
          state.token = json.token;
          state.cookieString = json.cookieString || state.cookieString;
          state.profile = json.profile || state.profile || {};
          if (!state.profile.roll && c.username) state.profile.roll = c.username;
          applyBunkGate();
          applyMaintenance();
          localStorage.setItem('campx_token', state.token);
          localStorage.setItem('campx_cookie', state.cookieString || '');
          localStorage.setItem('campx_profile', JSON.stringify(state.profile));
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        setTimeout(() => { reloginPromise = null; }, 0);
      }
    })();
  }
  return reloginPromise;
}

async function api(path, opts = {}, _retried = false, _netRetried = false) {
  const headers = { ...(opts.headers || {}) };
  if (state.token && !['/api/login', '/api/sem-results'].includes(path)) {
    headers['x-campx-token'] = state.token;
    if (state.cookieString) headers['x-campx-cookies'] = state.cookieString;
  }
  const method = (opts.method || 'GET').toUpperCase();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 35000);
  let res;
  try {
    res = await fetch(path, { ...opts, headers, signal: ctrl.signal });
  } catch (err) {
    clearTimeout(timer);
    if (method === 'GET' && !_netRetried && err?.name !== 'AbortError') {
      await new Promise(r => setTimeout(r, 400));
      return api(path, opts, _retried, true);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 && !_retried && loadCreds()) {
    const ok = await silentRelogin();
    if (ok) return api(path, opts, true, _netRetried);   // retry once with the fresh session
  }
  if (res.status === 401) {
    sessionExpired();
    throw new Error('Session expired');
  }
  if (method === 'GET' && res.status >= 502 && res.status <= 504 && !_netRetried) {
    await new Promise(r => setTimeout(r, 400));
    return api(path, opts, _retried, true);
  }
  return res.json();
}

function sessionExpired() {
  // Non-manual: clears the dead session but keeps saved creds + no signed-out
  // flag, so the next page load can auto-recover with Remember me.
  logout(false);
  toast('Session expired. Please login again.', true);
}

// ---------- Attendance ----------
async function loadAttendance(force = false) {
  if (!state.token) return;
  let json = null;
  try {
    if (_fastAttendancePromise && !force) {
      json = await _fastAttendancePromise;
      _fastAttendancePromise = null;
    }
    if (!json || !json.success) {
      const cr = state.profile?.classRoomId ?? state.profile?.classroomId;
      const sem = state.profile?.semNo;
      const q = [];
      if (cr) q.push(`classroomId=${encodeURIComponent(cr)}`);
      if (sem) q.push(`semNo=${encodeURIComponent(sem)}`);
      json = await api(`/api/attendance${q.length ? `?${q.join('&')}` : ''}`);
    }
    if (!json.success) throw new Error(json.error || 'Failed');
  } catch (err) {
    // Only FETCH failures should toast — never render errors
    if (err.message !== 'Session expired') toast('Could not load attendance', true);
    return;
  }
  state.attendance = json.data;
  try { localStorage.setItem('campx_cache_att', JSON.stringify(json.data)); } catch (_) {}
  // Isolate every render surface: one broken element must never fake a load error
  try { renderAttendanceHome(); } catch (e) { console.error('renderAttendanceHome', e); }
  try { renderSubjectList(); } catch (e) { console.error('renderSubjectList', e); }
  try { buildSemesterSelect(); } catch (e) { console.error('buildSemesterSelect', e); }
  try { initBunkMeter(); } catch (e) { console.error('initBunkMeter', e); }
  // Re-render timetable so present/absent marks appear once attendance data is in
  state._attIdx = null;
  rerenderTimetables();
  if (typeof attachSubjectHistories === 'function') attachSubjectHistories();
  try { updateNextClassHero(); } catch (e) { }
}

function setRing(el, pct) {
  if (!el) return;
  const r = el.getAttribute('r') || '52';
  const C = 2 * Math.PI * parseFloat(r);
  const val = Math.max(0, Math.min(100, parseFloat(pct) || 0));
  el.style.strokeDasharray = `${C}`;
  el.style.strokeDashoffset = `${C * (1 - val / 100)}`;
}

function renderAttendanceHome() {
  const d = state.attendance;
  if (!d || !d.overall) return;
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  const pctStr = fmtPct(d.overall.percentage) + '%';
  set('overall-percentage', pctStr);
  set('overall-attended', d.overall.attended);
  set('overall-held', d.overall.held);
  set('overall-attended-str', `${d.overall.attended} of ${d.overall.held}`);
  set('attendance-big', pctStr);

  // User requested: Conducted, Attended, Missed
  set('att-conducted', d.overall.held);
  set('att-attended', d.overall.attended);
  const missed = Math.max(0, d.overall.held - d.overall.attended);
  set('att-missed', missed);

  if ($('overall-ring')) {
    setRing($('overall-ring'), d.overall.percentage);
    $('overall-ring').style.stroke = '#f59e0b';
  }
  if ($('attendance-big-ring')) {
    setRing($('attendance-big-ring'), d.overall.percentage);
    $('attendance-big-ring').style.stroke = `var(--${attColor(d.overall.percentage)})`;
  }

  // Class average comparison pill
  const avg = d.classAverage;
  const avgEl = $('class-avg-diff');
  if (avgEl) {
    if (avg != null) {
      const diff = +(d.overall.percentage - avg).toFixed(1);
      const sign = diff >= 0 ? `${diff} points above` : `${Math.abs(diff)} points below`;
      avgEl.textContent = `${sign} the class average of ${fmtPct(avg)}%`;
      avgEl.style.color = diff >= 0 ? '#38bdf8' : '#f87171';
    } else {
      avgEl.textContent = 'Class average pending';
    }
  }

  set('system-held', d.overall.held);
  set('system-attended', d.overall.attended);
  set('system-missed', missed);
  set('class-avg', d.classAverage != null ? fmtPct(d.classAverage) + '%' : '—');
  renderPredictions(d.overall);
  updateBooster();
  try { syncDataToAndroidWidget(); } catch (_) { }
}

// ---------- Attendance Booster (overall tab) ----------
function updateBooster() {
  const o = state.attendance?.overall;
  if (!o) return;
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  const cls = parseInt($('booster-classes')?.value) || 0;
  const days = parseInt($('booster-days')?.value) || 0;
  const extra = Math.max(0, cls) + Math.max(0, days) * 6; // â‰ˆ6 classes per working day
  const newHeld = o.held + extra;
  const after = newHeld > 0 ? ((o.attended + extra) / newHeld) * 100 : 0;
  set('booster-now', fmtPct(o.percentage) + '%');
  set('booster-after', fmtPct(after) + '%');
  const delta = after - o.percentage;
  const chip = $('booster-delta');
  if (chip) {
    if (extra === 0) { chip.textContent = '—'; chip.className = 'bm-chip good'; }
    else {
      chip.textContent = (delta >= 0 ? '+' : '') + fmtPct(delta) + '%';
      chip.className = 'bm-chip ' + (delta > 0 ? 'good' : 'warn');
    }
  }
  updateBoosterTarget();
}

function updateBoosterTarget() {
  const o = state.attendance?.overall;
  const out = $('booster-target-out');
  if (!out) return;
  if (!o || !o.held) {
    out.innerHTML = '<span>Attendance data not loaded yet.</span>';
    return;
  }
  const raw = parseFloat($('booster-target')?.value);
  document.querySelectorAll('.booster-preset').forEach(b => {
    b.classList.toggle('active', parseFloat(b.textContent) === raw);
  });
  if (!Number.isFinite(raw) || raw <= 0 || raw > 100) {
    out.innerHTML = '<span>Enter a valid target between <strong>1%</strong> and <strong>100%</strong>.</span>';
    return;
  }
  const T = raw / 100;
  const A = o.attended;
  const H = o.held;
  const curPct = (A / H) * 100;

  if (raw === 100) {
    if (A === H) {
      out.innerHTML = `<span>You are already at <strong>100%</strong>!</span><span class="bm-chip good">On target</span>`;
    } else {
      out.innerHTML = `<span><strong>100%</strong> is unreachable after missing ${H - A} class(es).</span><span class="bm-chip warn">Max &lt; 100%</span>`;
    }
    return;
  }

  if (curPct >= raw) {
    const canSkip = Math.max(0, Math.floor((A - T * H) / T));
    out.innerHTML = `<span>Already at <strong>${fmtPct(curPct)}%</strong> (≥ ${raw}%)</span><span class="bm-chip good">Can skip ${canSkip} class(es)</span>`;
    return;
  }

  const need = Math.max(1, Math.ceil((T * H - A) / (1 - T)));
  const approxDays = Math.ceil(need / 6);
  out.innerHTML = `<span>Attend <strong>${need}</strong> consecutive class(es) <small style="color:var(--text-faint)">(≈${approxDays} day${approxDays > 1 ? 's' : ''})</small></span><span class="bm-chip warn">To reach ${raw}%</span>`;
}

function setBoosterTarget(pct) {
  const inp = $('booster-target');
  if (inp) inp.value = pct;
  updateBoosterTarget();
}
window.setBoosterTarget = setBoosterTarget;

function renderPredictions(overall) {
  const box = $('prediction-boxes');
  if (!box) return;
  const held = overall.held, attended = overall.attended;
  const need75 = Math.max(0, Math.ceil(3 * held - 4 * attended));
  const need85 = Math.max(0, Math.ceil((17 * held - 20 * attended) / 3));
  const canSkip75 = Math.max(0, Math.floor((attended - 0.75 * held) / 0.75));
  const cards = [
    { label: 'To reach 75%', val: need75, cls: need75 === 0 ? 'good' : 'warn', icon: need75 > 0 ? 'fa-triangle-exclamation' : 'fa-circle-check', col: need75 === 0 ? 'success' : 'warn' },
    { label: 'To reach 85%', val: need85, cls: need85 === 0 ? 'good' : 'warn', icon: need85 > 0 ? 'fa-triangle-exclamation' : 'fa-circle-check', col: need85 === 0 ? 'success' : 'warn' },
    { label: 'Can skip (75%)', val: canSkip75, cls: canSkip75 > 0 ? 'good' : 'bad', icon: canSkip75 > 0 ? 'fa-circle-check' : 'fa-circle-xmark', col: canSkip75 > 0 ? 'success' : 'danger' },
  ];
  box.innerHTML = cards.map(c => `
    <div class="pred-card ${c.cls}">
      <div><small>${c.label}</small><strong>${c.val} class(es)</strong></div>
      <i class="fa-solid ${c.icon}" style="color:var(--${c.col})"></i>
    </div>`).join('');
}

function attColor(pct) {
  if (pct >= 75) return 'success';
  if (pct >= 68) return 'warn';
  return 'danger';
}

function subjectCard(s, clickable) {
  const pct = s.percentage || 0;
  const cls = attColor(pct);
  const click = clickable ? ` onclick="openSubjectHistory(${s._i})" style="cursor:pointer"` : '';
  const need75 = Math.max(0, Math.ceil(3 * s.held - 4 * s.attended));
  const need85 = Math.max(0, Math.ceil((17 * s.held - 20 * s.attended) / 3));
  let goalTag = '';
  if (pct >= 85) {
    goalTag = `<span class="att-tag att-ok"><i class="fa-solid fa-check"></i> Above 85%</span>`;
  } else if (pct >= 75) {
    goalTag = `<span class="att-tag att-ok"><i class="fa-solid fa-arrow-trend-up"></i> ${need85} more for 85%</span>`;
  } else {
    goalTag = `<span class="att-tag att-danger"><i class="fa-solid fa-arrow-trend-up"></i> ${need75} more for 75%</span>`;
  }
  return `
  <div class="subject-card glass att-${cls}"${click}>
    <div class="subject-info">
      <div class="subject-top">
        <strong>${escapeHtml(s.subject || 'Unknown')}</strong>
      </div>
      <small>${escapeHtml(s.code || '')} · ${s.held} held</small>
      <div class="subject-bar" style="position:relative">
        <div class="subject-bar-fill bar-${cls}" style="width:${Math.min(100, pct)}%"></div>
        <span class="subject-bar-cutoff" title="75% Attendance Cutoff"></span>
      </div>
      <div class="subject-bottom">
        <span class="att-attended"><i class="fa-solid fa-user-check"></i> ${s.attended}/${s.held}</span>
        ${goalTag}
      </div>
    </div>
    <div class="subject-stats"><strong style="color:var(--${cls})">${fmtPct(pct)}%</strong></div>
  </div>`;
}

function renderSubjectList() {
  const list = $('subject-list');
  if (!list) return;
  const subs = (state.attendance?.subjects || []);
  if (!subs.length) { list.innerHTML = '<div class="empty-state"><i class="fa-regular fa-folder-open"></i>No subject data yet</div>'; return; }
  state.attendance.subjects = subs.map((s, i) => ({ _i: i, ...s }));
  list.innerHTML = state.attendance.subjects.map(s => subjectCard(s, true)).join('');
}

function buildSemesterSelect() {
  const sel = $('semester-select');
  if (!sel) return;
  const semWise = state.attendance?.semWise || [];
  sel.innerHTML = semWise.map((s, i) => `<option value="${i}">${escapeHtml(s.semester || ('Semester ' + (i + 1)))}</option>`).join('') || '<option>No semester data</option>';
  sel.onchange = () => renderSemesterAttendance(parseInt(sel.value));
  if (semWise.length) renderSemesterAttendance(0);
  const att = state.attendance || {};
  const activeSem = att.activeSemNo || att.currentSemNo || (att.semWise?.[0]?.semNo) || null;
  const semNos = Array.isArray(att.semNos) && att.semNos.length
    ? [...new Set(att.semNos.map(n => Number(n)).filter(n => n > 0))].sort((a, b) => a - b)
    : (activeSem ? [Number(activeSem)] : []);

  if (!state.semAttendanceCache) state.semAttendanceCache = {};
  if (activeSem && att.subjects) {
    state.semAttendanceCache[activeSem] = {
      semNo: activeSem,
      overall: att.overall || null,
      subjects: att.subjects || []
    };
  }

  if (!semNos.length) {
    sel.innerHTML = '<option>No semester data</option>';
    renderSemesterAttendance(null);
    return;
  }

  sel.innerHTML = semNos
    .map(n => `<option value="${n}" ${Number(n) === Number(activeSem) ? 'selected' : ''}>Semester ${n}</option>`)
    .join('');
  sel.onchange = () => renderSemesterAttendance(parseInt(sel.value, 10));
  renderSemesterAttendance(Number(sel.value) || semNos[semNos.length - 1]);
}

async function renderSemesterAttendance(semNo) {
  const wrap = $('semester-attendance-container');
  if (!wrap) return;
  if (!semNo) { wrap.innerHTML = '<div class="empty-state">No semester data</div>'; return; }

      if (!state.semAttendanceCache) state.semAttendanceCache = {};
      let semData = state.semAttendanceCache[semNo];

      if (!semData) {
        wrap.innerHTML = '<div class="empty-state"><i class="fa-solid fa-circle-notch fa-spin" style="color:var(--accent);margin-right:8px"></i> Loading Semester ' + escapeHtml(String(semNo)) + ' attendance...</div>';
        try {
          const cr = state.profile?.classRoomId ?? state.profile?.classroomId;
          const q = [`semNo=${encodeURIComponent(semNo)}`, 'explicit=1'];
          if (cr) q.push(`classroomId=${encodeURIComponent(cr)}`);
          const res = await api(`/api/attendance?${q.join('&')}`);
          if (!res?.success) throw new Error(res?.error || 'Failed');
          semData = {
            semNo,
            overall: res.data?.overall || null,
            subjects: res.data?.subjects || []
          };
          state.semAttendanceCache[semNo] = semData;
        } catch (e) {
          wrap.innerHTML = `<div class="empty-state">Could not load Semester ${escapeHtml(String(semNo))} attendance</div>`;
          return;
        }
      }

      const subs = semData.subjects || [];
      if (!subs.length) {
        wrap.innerHTML = `<div class="empty-state"><i class="fa-regular fa-calendar-xmark" style="font-size:1.5rem;color:var(--accent);margin-bottom:8px"></i><div>No classes recorded for Semester ${escapeHtml(String(semNo))} yet</div></div>`;
        return;
      }

      const ov = semData.overall;
      const headerHtml = ov && ov.held > 0
        ? `<div class="glass" style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;margin-bottom:12px;border-radius:12px;border:1px solid rgba(255,255,255,0.06)">
         <span style="font-size:0.82rem;color:var(--text-dim)">Semester ${escapeHtml(String(semNo))} Overall</span>
         <strong style="font-size:0.95rem;color:var(--${attColor(ov.percentage)})">${fmtPct(ov.percentage)}% <span style="font-weight:500;color:var(--text-faint);font-size:0.78rem">(${ov.attended}/${ov.held})</span></strong>
       </div>`
        : '';

      wrap.innerHTML = headerHtml + subs.map((s) => {
        const flatIdx = (state.attendance?.subjects || []).findIndex(x => x.subject === s.subject || x.code === s.code);
        return subjectCard({ _i: flatIdx >= 0 ? flatIdx : -1, ...s }, flatIdx >= 0);
      }).join('');
    }

function switchAttendanceSeg(seg) {
        document.querySelectorAll('#attendance-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.seg === seg));
        document.querySelectorAll('.attendance-sec').forEach(s => s.classList.remove('active'));
        const map = { overall: 'attendance-overall', subjects: 'attendance-subjects', semester: 'attendance-semester' };
        const el = $(map[seg]);
        if (el) el.classList.add('active');
        if (seg === 'overall' && state.attendance) renderAttendanceHome();
      }
window.switchAttendanceSeg = switchAttendanceSeg;
    // ---------- Timetable ----------
    const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    function fmtDateKey(d) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function jumpToToday() {
      state.selectedDate = new Date();
      buildDateSlider();
      loadTimetable();
    }
    window.jumpToToday = jumpToToday;

    function buildDateSlider() {
      const slider = $('date-slider');
      if (!slider) return;
      try { updateTimetableIndicator(); } catch (_) { }
      const today = new Date();
      const todayKey = fmtDateKey(today);
      const selKey = fmtDateKey(state.selectedDate || today);
      slider.innerHTML = '';

      // Determine date slider window:
      // If selectedDate is far from today (selected from calendar), center around selectedDate
      const selTime = (state.selectedDate || today).getTime();
      const todayTime = today.getTime();
      const dayDiff = Math.round((selTime - todayTime) / 86400000);

      let startOffset = -3;
      let endOffset = 6;
      if (dayDiff < -3 || dayDiff > 6) {
        startOffset = dayDiff - 3;
        endOffset = dayDiff + 3;
      }

      for (let i = startOffset; i <= endOffset; i++) {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        const chipKey = fmtDateKey(d);
        const isToday = chipKey === todayKey;
        const isSelected = chipKey === selKey;
        const holTitle = (state._holidays || {})[chipKey];
        const examArr = (state._exams || {})[chipKey];
        const isExam = Array.isArray(examArr) ? examArr.length > 0 : Boolean(examArr);
        const isHol = Boolean(holTitle) && !isExam;

        const chip = document.createElement('div');
        chip.className = 'date-chip'
          + (isSelected ? ' active' : '')
          + (isToday ? ' is-today' : '')
          + (isExam ? ' is-exam' : '')
          + (isHol ? ' is-holiday' : '');
        if (isExam) chip.title = 'Exam: ' + (Array.isArray(examArr) ? examArr.join(', ') : String(examArr));
        else if (isHol) chip.title = String(holTitle);
        chip.innerHTML = `
      <small>${isToday ? 'Today' : DAY_SHORT[d.getDay()]}</small>
      <strong>${d.getDate()}</strong>
      <span>${MONTH_SHORT[d.getMonth()]}</span>`;
        chip.onclick = () => {
          state.selectedDate = d;
          buildDateSlider();
          loadTimetable();
        };
        slider.appendChild(chip);
        if (isSelected) {
          setTimeout(() => {
            try { chip.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } catch (_) { }
          }, 50);
        }
      }
    }

    // Shared timetable fetch with in-flight dedupe (home + view may request the same date)
    function fetchTimetableJson(dateKey, force = false) {
      if (!force && state._ttInflight && state._ttInflight.key === dateKey) return state._ttInflight.promise;
      const section = state.profile?.section;
      const cr = state.profile?.classRoomId ?? state.profile?.classroomId;
      const promise = api(`/api/timetable?section=${encodeURIComponent(section)}&date=${dateKey}${cr ? `&classroomId=${encodeURIComponent(cr)}` : ''}`)
        .then(json => {
          if (json.success) {
            state.ttMarks[dateKey] = json.marks || {};
            state.timetableCache.set(dateKey, { data: json });
            if (json.byDay && typeof json.byDay === 'object') {
              state.byDay = { ...(state.byDay || {}), ...json.byDay };
            }
            if (json.subjectHistories && typeof json.subjectHistories === 'object') {
              state.subjectHistories = { ...(state.subjectHistories || {}), ...json.subjectHistories };
              if (typeof attachSubjectHistories === 'function') attachSubjectHistories();
            }
            if (dateKey === fmtDateKey(new Date())) {
              try { localStorage.setItem('campx_cache_tt', JSON.stringify({ date: dateKey, data: json })); } catch (_) {}
            }
            // Whole-month payload → pre-cache every date so switching is instant
            if (json.month && typeof json.month === 'object') {
              for (const [ds, day] of Object.entries(json.month)) {
                const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(ds + 'T00:00:00').getUTCDay()];
                state.timetableCache.set(ds, { data: { success: true, ...day, day: wd, source: json.source } });
                state.ttMarks[ds] = day.marks || {};
              }
            }
          }
          return json;
        })
        .finally(() => { if (state._ttInflight && state._ttInflight.key === dateKey) state._ttInflight = null; });
      state._ttInflight = { key: dateKey, promise };
      return promise;
    }

    // Timetable VIEW — renders the selected date only
    async function loadTimetable(force = false) {
      const section = state.profile?.section;
      const cont = $('timetable-container');
      if (!section) { if (cont) cont.innerHTML = '<div class="empty-state">Section unknown — timetable unavailable</div>'; return; }
      const dateKey = fmtDateKey(state.selectedDate);
      const cached = state.timetableCache.get(dateKey);
      if (cached && !force) {
        state._lastTimetableKey = dateKey;
        renderTimetable(cached.data || cached);
        return;
      }
      const placeholders = '<div class="skeleton"></div><div class="skeleton"></div>';
      if (cont) cont.innerHTML = placeholders;
      try {
        const json = await fetchTimetableJson(dateKey);
        if (json.success) {
          state._lastTimetableKey = dateKey;
          renderTimetable(json);
        } else {
          throw new Error(json.error || 'Failed');
        }
      } catch (err) {
        if (err.message !== 'Session expired' && cont) {
          cont.innerHTML = `<div class="empty-state">Could not load schedule (${escapeHtml(err.message)})</div>`;
        }
      }
    }

    // HOME — always TODAY, independent of the timetable view's selected date
    async function loadHomeTimetable() {
      const home = $('home-timetable');
      if (!home) return;
      const todayKey = fmtDateKey(new Date());
      const cached = state.timetableCache.get(todayKey);
      if (cached) { renderHomeTimetable(cached.data || cached); return; }
      try {
        let json = null;
        if (_fastTimetablePromise) {
          json = await _fastTimetablePromise;
          _fastTimetablePromise = null;
        }
        if (!json || !json.success) {
          json = await fetchTimetableJson(todayKey);
        }
        if (json && json.success) {
          renderHomeTimetable(json);
        } else {
          renderHomeTimetable({ periods: {} });
        }
      } catch (err) {
        if (err.message !== 'Session expired' && home) {
          home.innerHTML = '<div class="clean-empty-row"><i class="fa-solid fa-calendar-xmark"></i> Could not load timetable</div>';
        }
      }
    }

    // Re-render both surfaces from cache (used when attendance marks arrive)
    function rerenderTimetables() {
      try { syncDataToAndroidWidget(); } catch (_) { }
      if (state._lastTimetableKey && state.timetableCache.has(state._lastTimetableKey)) {
        const c = state.timetableCache.get(state._lastTimetableKey);
        renderTimetable(c.data || c);
      }
      const todayKey = fmtDateKey(new Date());
      if (state.timetableCache.has(todayKey)) {
        const c = state.timetableCache.get(todayKey);
        renderHomeTimetable(c.data || c);
      }
    }
    // ---------- Attendance day-marks (âœ“ present / âœ— absent / — no class) ----------
    // Builds: { 'YYYY-MM-DD': { normalizedSubjectName: 'present' | 'absent' } }
    function normSub(s) {
      return (s || '').toString().toLowerCase().replace(/[^a-z0-9]/g, '');
    }
    function normKey(s) {
      return normSub(s);
    }
    function normStatus(raw) {
      if (raw == null) return null;
      if (typeof raw === 'boolean') return raw ? 'present' : 'absent';
      const v = String(raw).trim().toLowerCase();
      if (['present', 'p', 'true', '1', 'yes', 'attended'].includes(v)) return 'present';
      if (['absent', 'a', 'false', '0', 'no', 'missed'].includes(v)) return 'absent';
      return null;
    }
    function buildAttendanceIndex() {
      const idx = {};
      const subs = state.attendance?.subjects || [];
      for (const s of subs) {
        const sName = normSub(s.subject || s.code);
        for (const h of (s.history || [])) {
          const dateStr = (h.date || h.attendanceDate || h.attendDate || h.dateOfAttendance || h.day || '').toString().slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
          const st = normStatus(
            h.status ?? h.isPresent ?? h.present ?? h.attended ?? h.attendanceStatus ?? h.mark
          );
          if (!st) continue;
          const name = normSub(h.subjectName || h.subject || h.name || h.courseName) || sName;
          if (!name) continue;
          idx[dateStr] = idx[dateStr] || {};
          idx[dateStr][name] = st;
        }
      }
      return idx;
    }
    function isSlotNotEndedYet(dateKey, slot) {
      const todayKey = fmtDateKey(new Date());
      if (dateKey > todayKey) return true;
      if (dateKey !== todayKey || !slot) return false;
      const m = String(slot).match(/(\d{1,2}):(\d{2})\s*(?:-|to)\s*(\d{1,2}):(\d{2})/);
      if (!m) return false;
      const now = new Date();
      const curMin = now.getHours() * 60 + now.getMinutes();
      const endMin = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);
      return curMin < endMin;
    }

    function attendanceBadge(dateKey, subjectName, slot, periodStatus = null) {
      const todayKey = fmtDateKey(new Date());
      if (dateKey > todayKey) {
        return '<span class="att-mark" title="Upcoming class"><i class="fa-solid fa-minus"></i></span>';
      }
      // Prefer explicit per-slot status from CampX session when available
      if (periodStatus === 'present') return '<span class="att-mark att-present" title="Present"><i class="fa-solid fa-circle-check"></i></span>';
      if (periodStatus === 'absent') return '<span class="att-mark att-absent" title="Absent"><i class="fa-solid fa-circle-xmark"></i></span>';

      // If viewing today and this specific slot hasn't ended yet, don't bleed an earlier slot's mark
      if (isSlotNotEndedYet(dateKey, slot)) {
        return '<span class="att-mark" title="Scheduled / Class not conducted yet"><i class="fa-regular fa-clock" style="color:var(--text-faint);font-size:0.8rem"></i></span>';
      }

      // Look up confirmed marks from CampX
      const fromTT = (state.ttMarks?.[dateKey] || {})[normSub(subjectName)];
      const st = fromTT || (buildAttendanceIndex()[dateKey] || {})[normSub(subjectName)];
      if (st === 'present') return '<span class="att-mark att-present" title="Present"><i class="fa-solid fa-circle-check"></i></span>';
      if (st === 'absent') return '<span class="att-mark att-absent" title="Absent"><i class="fa-solid fa-circle-xmark"></i></span>';
      return '<span class="att-mark" title="No class held / no attendance taken"><i class="fa-solid fa-minus"></i></span>';
    }

    // ---------- Holiday calendar modal ----------
    async function ensureHolidays() {
      if (state._holidays) return state._holidays;
      try {
        const hdrs = {};
        if (state.token) hdrs['x-campx-token'] = state.token;
        if (state.cookieString) hdrs['x-campx-cookies'] = state.cookieString;
        const json = await fetch('/api/holidays', { headers: hdrs }).then(r => r.json());
        const map = {};
        const exMap = {};
        if (json.success) {
          for (const h of (json.holidays || [])) {
            if (!h.start) continue;
            const start = new Date(h.start + 'T00:00:00');
            const end = h.end ? new Date(h.end + 'T00:00:00') : start;
            for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
              map[fmtDateKey(new Date(d))] = h.title || 'Holiday';
            }
          }
          for (const x of (json.exams || [])) {
            if (!x.date) continue;
            (exMap[x.date] = exMap[x.date] || []).push(x.name + (x.subject ? ` · ${x.subject}` : ''));
          }
        }
        state._holidays = map;
        state._exams = exMap;
        state._rawHolidays = (json && json.holidays) || [];
      } catch { state._holidays = {}; state._exams = {}; state._rawHolidays = []; }
      return state._holidays;
    }

    let _calCursor = null;

    window.openCalModal = async function () {
      _calCursor = new Date(state.selectedDate.getFullYear(), state.selectedDate.getMonth(), 1);
      if (!$('cal-modal-overlay')) {
        document.body.insertAdjacentHTML('beforeend',
          '<div class="cal-modal-overlay" id="cal-modal-overlay" onclick="if(event.target===this)closeCalModal()"><div class="cal-modal glass" id="cal-modal"></div></div>');
      }
      $('cal-modal-overlay').style.display = 'flex';
      await renderCalModal();
    };

    window.closeCalModal = function () {
      const ov = $('cal-modal-overlay');
      if (ov) ov.style.display = 'none';
    };

    window.calNav = async function (dir) {
      _calCursor = new Date(_calCursor.getFullYear(), _calCursor.getMonth() + dir, 1);
      await renderCalModal();
    };

    window.calSelect = async function (dateKey) {
      closeCalModal();
      state.selectedDate = new Date(dateKey + 'T00:00:00');
      buildDateSlider();
      await loadTimetable();
    };

    async function renderCalModal() {
      const hol = await ensureHolidays();
      const modal = $('cal-modal');
      if (!modal) return;
      const y = _calCursor.getFullYear(), m = _calCursor.getMonth();
      const first = new Date(y, m, 1);
      const startDow = first.getDay();
      const daysIn = new Date(y, m + 1, 0).getDate();
      const todayKey = fmtDateKey(new Date());
      const selKey = fmtDateKey(state.selectedDate);

      let cells = '';
      for (let i = 0; i < startDow; i++) cells += '<div class="cal-day other"></div>';
      for (let d = 1; d <= daysIn; d++) {
        const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const isHol = hol[key];
        const isExam = (state._exams || {})[key];
        const tip = [isHol, isExam ? 'Exam: ' + isExam.join(', ') : ''].filter(Boolean).join(' · ');
        const cls = 'cal-day' + (isHol ? ' holiday' : '') + (isExam ? ' exam' : '') + (key === todayKey ? ' today' : '') + (key === selKey ? ' selected' : '');
        let dots = '';
        if (isHol) dots += '<span class="cal-dot"></span>';
        if (isExam) dots += '<span class="cal-dot exam-dot"></span>';
        cells += `<div class="${cls}" onclick="calSelect('${key}')" title="${escapeHtml(tip)}">${d}${dots}</div>`;
      }

      modal.innerHTML = `
    <div class="cal-head">
      <button class="icon-btn" onclick="calNav(-1)"><i class="fa-solid fa-chevron-left"></i></button>
      <strong>${first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong>
      <button class="icon-btn" onclick="calNav(1)"><i class="fa-solid fa-chevron-right"></i></button>
    </div>
    <div class="cal-week">
      ${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => `<span>${d}</span>`).join('')}
    </div>
    <div class="cal-grid">${cells}</div>
    <div class="cal-legend"><span class="cal-dot"></span> Holiday &nbsp;<span class="cal-dot exam-dot"></span> Exam &nbsp;·&nbsp; <span class="cal-day today today-legend">Today</span></div>`;
    }

    function buildExamDayHTML(periods) {
      const keys = Object.keys(periods).sort();
      const count = keys.length;
      return `
  <div class="exam-day glass">
    <div class="exam-day-head">
      <span class="exam-day-ico"><i class="fa-solid fa-file-pen"></i></span>
      <div>
        <strong>Examinations scheduled</strong>
        <small>${count > 1 ? count + ' exams today' : '1 exam today'} · Regular classes are suspended</small>
      </div>
    </div>
    ${keys.map(k => {
        const p = periods[k];
        const kind = (p.examName || '').trim();
        return `
      <div class="exam-row">
        <div class="exam-time">${escapeHtml(k)}</div>
        <div class="exam-info">
          <strong>${escapeHtml(p.subject || p.examName || 'Exam')}</strong>
          <small>${p.room ? 'ðŸ“ Room ' + escapeHtml(p.room) : 'ðŸ“ Venue as per hall ticket'}</small>
        </div>
        ${kind ? '<span class="exam-kind">' + escapeHtml(kind) + '</span>' : ''}
      </div>`;
      }).join('')}
  </div>`;
    }

    function isExamDay(data, periods) {
      if (data.isExam) return true;
      const keys = Object.keys(periods);
      return keys.length > 0 && keys.every(k => periods[k] && periods[k].examName);
    }

    function renderTimetable(data) {
      const cont = $('timetable-container');
      if (!cont || !data) return;
      if (data.isHoliday || data.isExam || data.isConcluded) {
        const icon = data.isExam ? 'fa-graduation-cap' : data.isHoliday ? 'fa-umbrella-beach' : 'fa-flag-checkered';
        const title = data.isExam ? 'Examination' : data.isHoliday ? 'Holiday' : 'Classes Concluded';
        const desc = data.description || (data.examNames ? data.examNames.join(', ') : 'Enjoy!');
        cont.innerHTML = `
      <div class="panel glass period-card holiday" style="text-align:center;flex-direction:column;gap:10px">
        <i class="fa-solid ${icon}" style="font-size:1.8rem;color:var(--warn)"></i>
        <strong style="font-size:1.05rem">${escapeHtml(title)}</strong>
        <span class="sub">${escapeHtml(desc)}</span>
      </div>`;
        return;
      }
      const periods = data.periods || {};
      const keys = Object.keys(periods);
      // Admin-set final working day: regular classes paused, exams/holidays still show
      const fwd = state.config?.final_working_day;
      const dk = state._lastTimetableKey || fmtDateKey(state.selectedDate);
      if (fwd && dk > fwd && !data.isHoliday && !data.isExam) {
        cont.innerHTML = concludedCard();
        return;
      }
      if (!keys.length) {
        cont.innerHTML = '<div class="empty-state"><i class="fa-solid fa-umbrella-beach"></i>No classes scheduled — enjoy your day off</div>';
        return;
      }
      if (isExamDay(data, periods)) {
        cont.innerHTML = buildExamDayHTML(periods);
        return;
      }
      const dateKey = state._lastTimetableKey || fmtDateKey(state.selectedDate);
      cont.innerHTML = keys.map(k => {
        const p = periods[k];
        if (!p) return '';
        const mark = attendanceBadge(dateKey, p.subject, k, p.status || null);
        return `
    <div class="period-card glass${p.examName ? ' exam' : ''}">
      <div class="period-time">${escapeHtml(k)}</div>
      <div class="period-info">
        <strong>${escapeHtml(p.subject || '—')}</strong>
        <small>${p.examName ? 'Exam · ' : ''}${escapeHtml(p.room || '')}</small>
      </div>
      ${mark}
      ${p.examName ? '<span class="period-tag" style="background:rgba(251,191,36,0.15);color:var(--warn)">EXAM</span>' : (p.isModified ? '<span class="period-tag" style="background:rgba(56,189,248,0.15);color:var(--icon-blue)">UPDATED</span>' : '')}
    </div>`;
      }).join('');
    }

    function renderHomeTimetable(data) {
      const home = $('home-timetable');
      const cntEl = $('dash-classes-sub');
      const now = new Date();
      const dayStr = now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });

      if (!data) return;
      const periods = data.periods || {};
      const keys = Object.keys(periods);

      // Subtitle header: "Friday, 30 October · you have 5 classes today"
      if (cntEl) {
        if (data.isHoliday) {
          cntEl.textContent = `${dayStr} · Holiday (${data.description || 'No classes'})`;
        } else if (data.isExam) {
          cntEl.textContent = `${dayStr} · ${data.title || 'Examinations'} (No regular classes)`;
        } else if (keys.length === 0) {
          cntEl.textContent = `${dayStr} · No classes scheduled today`;
        } else {
          cntEl.textContent = `${dayStr} · you have ${keys.length} ${keys.length === 1 ? 'class' : 'classes'} today`;
        }
      }

      // Today's classes list
      if (home) {
        if (data.isHoliday) {
          home.innerHTML = `<div class="clean-empty-row"><i class="fa-solid fa-umbrella-beach"></i> ${escapeHtml(data.description || 'Holiday — No classes today')}</div>`;
        } else if (data.isExam) {
          home.innerHTML = `
        <div class="panel glass period-card holiday" style="text-align:center;flex-direction:column;gap:10px;padding:24px 16px;width:100%">
          <i class="fa-solid fa-graduation-cap" style="font-size:2rem;color:var(--warn)"></i>
          <strong style="font-size:1.05rem;color:#f3f4f6">${escapeHtml(data.title || 'Preparation & Practical Examinations')}</strong>
          <span class="sub" style="font-size:0.82rem;color:var(--muted);max-width:340px;line-height:1.4">${escapeHtml(data.description || 'no regular classes. Your department shares which paper is on which day.')}</span>
        </div>`;
        } else if (!keys.length) {
          home.innerHTML = '<div class="clean-empty-row"><i class="fa-solid fa-calendar-check" style="color: #10b981; margin-right: 8px;"></i>No classes scheduled today</div>';
        } else {
          const todayKey = fmtDateKey(new Date());
          home.innerHTML = keys.map(k => {
            const p = periods[k];
            const markKey = normSub(p.subject);
            let status = p.status || null;
            if (!status && !isSlotNotEndedYet(todayKey, k)) {
              status = state.ttMarks[todayKey]?.[markKey] || (buildAttendanceIndex()[todayKey] || {})[markKey] || null;
            }
            let statusHtml = '<span class="clean-class-status scheduled">Scheduled</span>';
            if (status === 'absent') {
              statusHtml = '<span class="clean-class-status absent">Absent</span>';
            } else if (status === 'present') {
              statusHtml = '<span class="clean-class-status present">Present</span>';
            }

            return `
          <div class="clean-class-row">
            <span class="clean-class-time">${escapeHtml(k)}</span>
            <span class="clean-class-subject">${escapeHtml(p.subject || '—')}</span>
            ${statusHtml}
          </div>
        `;
          }).join('');
        }
      }

      updateNextClassHero(periods, keys, data);
    }

    function resolveNextClass(data) {
      const now = new Date();
      const currentMinutes = now.getHours() * 60 + now.getMinutes();
      const todayKey = fmtDateKey(now);

      // If today is marked as an exam/preparation day:
      if (data?.isExam) {
        return {
          tag: 'Today · Examinations',
          title: data.title || 'Preparation & Practical Examinations',
          details: 'No regular classes scheduled today · Department exam notice applies',
          footer: data.description || 'no regular classes. Your department shares which paper is on which day.'
        };
      }

      // 1. Check if today has an upcoming or currently running class
      const todayPeriods = data?.periods || state.timetableCache.get(todayKey)?.data?.periods || {};
      const todayKeys = Object.keys(todayPeriods);

      let upcomingToday = [];
      for (const slot of todayKeys) {
        const p = todayPeriods[slot];
        const m = slot.match(/(\d{1,2}):(\d{2})\s*(?:-|to)\s*(\d{1,2}):(\d{2})/);
        if (m) {
          const startMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
          const endMin = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);
          if (endMin > currentMinutes) {
            upcomingToday.push({
              startMin,
              endMin,
              slot,
              period: p,
              isNow: currentMinutes >= startMin && currentMinutes < endMin
            });
          }
        } else {
          const mSingle = slot.match(/(\d{1,2}):(\d{2})/);
          if (mSingle) {
            const startMin = parseInt(mSingle[1], 10) * 60 + parseInt(mSingle[2], 10);
            if (startMin >= currentMinutes) {
              upcomingToday.push({ startMin, endMin: startMin + 60, slot, period: p, isNow: false });
            }
          }
        }
      }

      upcomingToday.sort((a, b) => a.startMin - b.startMin);

      // If a class is scheduled today and has not ended yet:
      if (upcomingToday.length > 0) {
        const next = upcomingToday[0];
        const sub = next.period.subject || 'Class';
        const fac = next.period.faculty ? `Theory with ${next.period.faculty}` : (next.period.room ? `Room ${next.period.room}` : 'Theory');
        const startTimeStr = next.slot.split('-')[0].trim();

        return {
          tag: next.isNow ? `Happening now · ${startTimeStr}` : `Next class · Today, ${startTimeStr}`,
          title: sub,
          details: fac,
          footer: next.isNow
            ? `In progress (${upcomingToday.length - 1} more today)`
            : `${upcomingToday.length} ${upcomingToday.length === 1 ? 'class' : 'classes'} remaining today`
        };
      }

      // 2. Today's classes have all ended (or today is a holiday / weekend / exam)
      // Search upcoming days in month map or cache (up to 7 days ahead)
      for (let offset = 1; offset <= 7; offset++) {
        const candidateDate = new Date(now);
        candidateDate.setDate(now.getDate() + offset);
        const candidateKey = fmtDateKey(candidateDate);

        let dayData = data?.month?.[candidateKey] || state.timetableCache.get(candidateKey)?.data || state.timetableCache.get(candidateKey);

        if (dayData && !dayData.isHoliday && !dayData.isExam && dayData.periods && Object.keys(dayData.periods).length > 0) {
          const daySlots = Object.keys(dayData.periods).sort((a, b) => {
            const ma = a.match(/(\d{1,2}):(\d{2})/);
            const mb = b.match(/(\d{1,2}):(\d{2})/);
            const va = ma ? parseInt(ma[1], 10) * 60 + parseInt(ma[2], 10) : 0;
            const vb = mb ? parseInt(mb[1], 10) * 60 + parseInt(mb[2], 10) : 0;
            return va - vb;
          });

          const firstSlot = daySlots[0];
          const firstClass = dayData.periods[firstSlot];
          const startStr = firstSlot.split('-')[0].trim();
          const dayName = offset === 1 ? 'Tomorrow' : candidateDate.toLocaleDateString('en-US', { weekday: 'long' });
          const sub = firstClass.subject || 'Class';
          const fac = firstClass.faculty ? `Theory with ${firstClass.faculty}` : (firstClass.room ? `Room ${firstClass.room}` : 'Theory');

          return {
            tag: `Next class · ${dayName}, ${startStr}`,
            title: sub,
            details: fac,
            footer: `${daySlots.length} ${daySlots.length === 1 ? 'class' : 'classes'} ${offset === 1 ? 'tomorrow' : 'on ' + dayName}`
          };
        }
      }

      // 3. If no future scheduled classes found in CampX month/cache, return clean empty state
      // (never fabricate merged multi-day weekday classes via byDay!)
      return {
        tag: 'Next class',
        title: 'No upcoming classes',
        details: 'Schedule clear for now',
        footer: 'Check timetable for updates'
      };
    }

    function updateNextClassHero(periods, keys, data) {
      const tagEl = $('next-class-tag');
      const titleEl = $('next-class');
      const detailsEl = $('next-class-details');
      const footerEl = $('next-class-footer');
      const attEl = $('next-class-att');

      if (!titleEl) return;

      const nextInfo = resolveNextClass(data);
      if (tagEl) tagEl.textContent = nextInfo.tag;
      titleEl.textContent = nextInfo.title;
      if (detailsEl) detailsEl.textContent = nextInfo.details;
      if (footerEl) footerEl.textContent = nextInfo.footer;

      if (attEl) {
        const subName = nextInfo.title || '';
        if (subName === 'No upcoming classes' || subName === '—') {
          attEl.style.display = 'none';
          return;
        }
        const subs = state.attendance?.subjects || [];
        const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const targetNorm = norm(subName);

        const matched = subs.find(s => {
          const sn = norm(s.subject);
          const sc = norm(s.code);
          return sn === targetNorm || (targetNorm && (sn.includes(targetNorm) || targetNorm.includes(sn))) || (sc && targetNorm.includes(sc));
        });

        if (matched && matched.held > 0) {
          const pct = matched.percentage != null ? matched.percentage : ((matched.attended / matched.held) * 100);
          const need75 = Math.max(0, Math.ceil(3 * matched.held - 4 * matched.attended));
          if (pct >= 75) {
            attEl.className = 'hero-class-att good';
            attEl.innerHTML = `<i class="fa-solid fa-chart-simple"></i> <span>${fmtPct(pct)}% · Above 75%</span>`;
          } else {
            attEl.className = 'hero-class-att danger';
            attEl.innerHTML = `<i class="fa-solid fa-chart-simple"></i> <span>${fmtPct(pct)}% · ${need75} ${need75 === 1 ? 'class' : 'classes'} needed for 75%</span>`;
          }
          attEl.style.display = 'inline-flex';
        } else {
          attEl.style.display = 'none';
        }
      }
    }
    function updateTodayStats(count, label) {
      const c = $('today-count'), s = $('today-sub');
      if (c) c.textContent = count;
      if (s) s.textContent = label;
    }
    // ---------- Utilities ----------
    function escapeHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[c]));
    }

    // ---------- Subject history modal ----------
    function attachSubjectHistories() {
      if (!state.attendance?.subjects) return;
      const histMap = state.subjectHistories || {};
      for (const s of state.attendance.subjects) {
        if (s.history && s.history.length > 0) continue;
        const k = normKey(s.subject);
        let matched = histMap[k];
        if (!matched) {
          const foundKey = Object.keys(histMap).find(hk => hk && (k.includes(hk) || hk.includes(k)));
          if (foundKey) matched = histMap[foundKey];
        }
        if (matched && matched.length) {
          s.history = matched;
        }
      }
    }

    async function openSubjectHistory(idx) {
      const subs = state.attendance?.subjects || [];
      const s = subs[idx];
      if (!s) return;
      $('subject-history-modal').style.display = 'flex';
      $('history-subject-name').textContent = s.subject || 'Subject';
      $('history-subject-stats').textContent = `${s.attended}/${s.held} · ${fmtPct(s.percentage)}%`;

      let hist = s.history || [];

      if (!hist.length && state.subjectHistories) {
        const k = normKey(s.subject);
        hist = state.subjectHistories[k] || Object.entries(state.subjectHistories).find(([hk]) => k.includes(hk) || hk.includes(k))?.[1] || [];
      }

      // Derive from timetableCache if needed
      if (!hist.length && state.timetableCache?.size) {
        const derived = [];
        const k = normKey(s.subject);
        for (const [dKey, dayEntry] of state.timetableCache.entries()) {
          const p = dayEntry?.data?.periods || dayEntry?.periods;
          const mk = dayEntry?.data?.marks || dayEntry?.marks || {};
          if (p) {
            for (const [slot, item] of Object.entries(p)) {
              const itemKey = normKey(item.subject);
              if (itemKey === k || itemKey.includes(k) || k.includes(itemKey)) {
                const st = item.status || mk[itemKey] || (mk[k] ? mk[k] : null);
                if (st) {
                  derived.push({
                    date: dKey,
                    time: slot,
                    status: st === 'present' ? 'P' : st === 'absent' ? 'A' : st
                  });
                }
              }
            }
          }
        }
        if (derived.length) {
          derived.sort((a, b) => b.date.localeCompare(a.date));
          hist = derived;
          s.history = hist;
        }
      }

      const list = $('history-list');
      if (!hist.length) {
        list.innerHTML = `
      <div class="empty-state" style="padding:24px 16px">
        <i class="fa-regular fa-clock" style="font-size:1.6rem;margin-bottom:8px"></i>
        <p style="font-weight:600">No daily logs recorded in timetable yet</p>
        <small style="color:var(--text-faint)">Session history automatically records as faculty marks attendance in CampX</small>
      </div>`;
      } else {
        const need75 = Math.max(0, Math.ceil(3 * s.held - 4 * s.attended));
        const isSafe = s.percentage >= 75;
        const banner = `
      <div style="display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,0.03);padding:10px 14px;border-radius:10px;margin-bottom:10px;border:1px solid var(--border)">
        <div>
          <small style="color:var(--text-faint);display:block;font-size:0.7rem">Attendance Standing</small>
          <strong style="font-size:0.95rem;color:var(--text-main)">${s.attended} of ${s.held} attended</strong>
        </div>
        <span class="bm-chip ${isSafe ? 'good' : 'bad'}" style="font-size:0.75rem;padding:3px 8px">
          <i class="fa-solid fa-chart-simple" style="margin-right:3px"></i> ${isSafe ? 'Above 75%' : `${need75} needed`}
        </span>
      </div>`;

        const items = hist.map(h => {
          const rawStatus = (h.status || '').toString().toLowerCase();
          const isPresent = rawStatus === 'p' || rawStatus === 'present';
          const isAbsent = rawStatus === 'a' || rawStatus === 'absent';
          const dObj = new Date(h.date + 'T00:00:00');
          const dateLabel = isNaN(dObj) ? h.date : dObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
          const statusBadge = isPresent
            ? `<span class="status p" style="display:inline-flex;align-items:center;gap:4px"><i class="fa-solid fa-check"></i> Present</span>`
            : isAbsent
              ? `<span class="status a" style="display:inline-flex;align-items:center;gap:4px"><i class="fa-solid fa-xmark"></i> Absent</span>`
              : `<span class="status" style="display:inline-flex;align-items:center;gap:4px;color:var(--text-faint)"><i class="fa-regular fa-clock"></i> Scheduled</span>`;
          return `
        <div class="history-item">
          <div>
            <strong style="color:#f3f4f6">${escapeHtml(dateLabel)}</strong>
            ${h.time ? `<small class="sub" style="display:block;font-size:0.74rem;color:var(--text-dim);margin-top:1px">${escapeHtml(h.time)}</small>` : ''}
          </div>
          ${statusBadge}
        </div>`;
        }).join('');

        list.innerHTML = banner + items;
      }
    }
    window.openSubjectHistory = openSubjectHistory;
    function closeModals() {
      document.querySelectorAll('.modal').forEach(m => m.style.display = 'none');
    }
    window.closeModals = closeModals;

    // ---------- Learning Management (CampX) ----------
    // Served by /api/learning over the real CampX student API (subjects,
    // integrated assignments, handouts). Loaded during boot — no sync button.
    function lmShow(id, on) {
      const el = $(id);
      if (el) el.style.display = on ? '' : 'none';
    }
    function lmKey(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]/g, ''); }
    function lmTone(pct) { return pct == null ? '' : pct >= 75 ? 'good' : pct >= 65 ? 'warn' : 'bad'; }
    function lmDate(v) {
      if (!v) return '';
      const d = new Date(v);
      if (isNaN(d)) return String(v);
      return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
    }

    async function loadLearning(force = false) {
      if (!state.token) return;
      if (state.learning && !force) { renderLearning(state.learning); return; }
      lmShow('lm-loading', true); lmShow('lm-empty', false); lmShow('lm-body', false);
      try {
        const cr = state.profile?.classRoomId ?? state.profile?.classroomId;
        const sem = state.profile?.semNo;
        const q = new URLSearchParams();
        if (cr) q.set('classroomId', cr);
        if (sem) q.set('semNo', sem);
        const qs = q.toString();
        const json = await api(`/api/learning${qs ? `?${qs}` : ''}`);
        if (!json.success) throw new Error(json.error || 'Failed');
        state.learning = json;
        renderLearning(json);
      } catch (err) {
        lmShow('lm-loading', false);
        // Silent on boot; only surface errors when the tab is actually open
        const lmOpen = document.getElementById('view-learning')?.classList.contains('active');
        if (err.message !== 'Session expired' && lmOpen) {
          toast('Could not load learning data', true);
          lmShow('lm-empty', true);
        }
      }
    }

    function renderLearning(json) {
      lmShow('lm-loading', false);
      const courses = json.courses || [];
      const assignments = json.assignments || [];
      const assessments = json.assessments || [];
      const contents = json.content || [];
      if (!courses.length && !assignments.length && !assessments.length && !contents.length) {
        lmShow('lm-body', false); lmShow('lm-empty', true); return;
      }
      lmShow('lm-empty', false); lmShow('lm-body', true);

      const meta = json.meta || {};
      const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
      set('lm-sem', meta.currentSemNo ?? '—');
      set('lm-course-count', String(courses.length));
      const overall = meta.overall != null ? parseFloat(meta.overall) : null;
      set('lm-overall', overall != null ? `${fmtPct(overall)}%` : '—');
      const bar = $('lm-overall-bar');
      if (bar) bar.style.width = `${Math.max(0, Math.min(100, overall || 0))}%`;

      // Source badge: live LMS contract vs derived-from-attendance
      const chip = $('lm-source');
      if (chip) {
        const live = json.source === 'campx' || json.source === 'lms';
        chip.textContent = live ? 'Live CampX' : 'Synced';
        chip.className = `bm-chip ${live ? 'good' : 'warn'}`;
        chip.title = live
          ? `Served by ${meta.endpoints?.subjects || 'the CampX student API'}`
          : 'Course list derived from your CampX attendance';
      }

      const grid = $('lm-courses');
      if (grid) {
        grid.innerHTML = courses.map((c, i) => {
          const a = c.attendance;
          const pct = a && a.percentage != null ? Math.max(0, Math.min(100, parseFloat(a.percentage) || 0)) : null;
          const tone = lmTone(pct);
          const meta1 = c.faculty || (a ? `${a.attended}/${a.held} classes` : 'Details TBA');
          return `
        <button class="lm-card" onclick="openCourseDetail(${i})">
          <div class="lm-card-top">
            <div style="display:flex;align-items:center;gap:6px">
              <span class="lm-code">${escapeHtml(c.code || 'Course')}</span>
              <span class="lm-tag-type ${String(c.subjectType).toLowerCase().includes('prac') ? 'prac' : 'theory'}">${escapeHtml(c.subjectType || 'Theory')}</span>
            </div>
            ${pct == null ? '' : `<span class="bm-chip ${tone}">${fmtPct(pct)}%</span>`}
          </div>
          <strong>${escapeHtml(c.name)}</strong>
          ${c.faculty ? `<div class="lm-fac"><i class="fa-solid fa-chalkboard-user"></i> <span>${escapeHtml(c.faculty)}</span></div>` : ''}
          <div class="lm-sub-row">
            <span>${escapeHtml(c.branchCode || 'CSE')} · Sem ${escapeHtml(String(c.semester || state.profile?.semNo || 3))}</span>
            ${a ? `<span>${a.attended}/${a.held} classes</span>` : (c.credits ? `<span>${c.credits} Credits</span>` : '')}
          </div>
          ${pct == null ? '' : `<div class="lm-bar"><span class="${tone}" style="width:${pct}%"></span></div>`}
        </button>`;
        }).join('');
      }
      lmShow('lm-courses-empty', !courses.length);

      if (typeof renderAssignmentsView === 'function') renderAssignmentsView();

      const aList = $('lm-assessments');
      if (aList) aList.innerHTML = assessments.map(lmAssessmentRow).join('');
      lmShow('lm-assessments-empty', !assessments.length);
      lmShow('lm-assessments-panel', assessments.length > 0);
    }
    function lmAssessmentRow(a) {
      const isMarks = a.kind === 'marks';
      let right = '';
      if (isMarks && a.marks) {
        const parts = [a.marks.sessional1, a.marks.sessional2, a.marks.sessional3].filter(v => v != null && v !== '');
        if (parts.length) right = `<b>${escapeHtml(parts.join(' · '))}</b>`;
        else if (a.score != null) right = `<b>${escapeHtml(String(a.score))}</b>`;
      } else if (a.score != null) {
        right = `<b>${escapeHtml(String(a.score))}${a.maxMarks != null ? '/' + escapeHtml(String(a.maxMarks)) : ''}</b>`;
      } else if (a.status) {
        right = `<span class="bm-chip">${escapeHtml(a.status)}</span>`;
      }
      const date = lmDate(a.date);
      const sub = [a.courseCode, a.type].filter(Boolean).join(' · ');
      const subRow = (date || a.status)
        ? `<div class="bm-row-sub"><span>${escapeHtml(date)}</span><span>${escapeHtml(a.status || '')}</span></div>` : '';
      return `
    <div class="bm-row">
      <div class="bm-row-top">
        <span><strong>${escapeHtml(a.title)}</strong><br><small class="sub">${escapeHtml(sub)}</small></span>
        ${right}
      </div>
      ${subRow}
    </div>`;
    }

    function viewMaterialPdf(url, key, name) {
      let targetUrl = url;
      if (!targetUrl && key) {
        targetUrl = `https://api.campx.in/student-api/resources/${encodeURIComponent(key)}`;
      }
      if (!targetUrl || targetUrl === '#') {
        toast('Document link not available directly. Please view on CampX portal.', false);
        return;
      }
      openPdfViewer(targetUrl, name || 'Study Material');
    }
    window.viewMaterialPdf = viewMaterialPdf;

    function lmContentRow(c) {
      const sub = [c.course || c.courseCode, c.type || 'Handout'].filter(Boolean).join(' · ');
      const targetUrl = c.url || (c.fileKey || c.key ? `https://api.campx.in/student-api/resources/${encodeURIComponent(c.fileKey || c.key)}` : '');
      const hasUrl = Boolean(targetUrl && targetUrl !== '#' && targetUrl !== '');
      const escapedUrl = hasUrl ? escapeHtml(targetUrl).replace(/'/g, "\\'") : '';
      const escapedTitle = escapeHtml(c.title || 'Study Material').replace(/'/g, "\\'");
      const clickAttr = hasUrl ? `onclick="viewMaterialPdf('${escapedUrl}', null, '${escapedTitle}')"` : '';
      return `
    <div class="bm-row lm-content-item" ${clickAttr} style="${hasUrl ? 'cursor:pointer' : ''}">
      <div class="bm-row-top">
        <span><strong>${escapeHtml(c.title)}</strong><br><small class="sub">${escapeHtml(sub)}</small></span>
        ${hasUrl ? '<span class="bm-chip" style="background:rgba(245,158,11,0.12);color:var(--accent);border:1px solid rgba(245,158,11,0.3);font-size:0.72rem;padding:3px 8px;border-radius:6px;display:inline-flex;align-items:center;gap:4px"><i class="fa-solid fa-file-pdf"></i> View PDF</span>' : ''}
      </div>
      ${c.updated ? `<div class="bm-row-sub"><span>${escapeHtml(lmDate(c.updated))}</span><span></span></div>` : ''}
    </div>`;
    }

    // ---------- Assignments panel + device-local submission drafts ----------
    // The chosen file is cached ONLY on this device (IndexedDB). On confirm it is
    // base64'd to /api/assignment, which forwards the bytes straight to CampX —
    // our server never stores the file. Loading is part of boot: no sync button.
    const LM_MAX_FILE = 3.2 * 1024 * 1024; // must match api/assignment.js
    let lmDbPromise = null;
    const lmMemDrafts = new Map(); // fallback when IndexedDB is unavailable

    function lmAssignmentRow(a, i) {
      const due = lmDate(a.dueDate);
      const overdue = a.dueDate && !a.isSubmitted && new Date(a.dueDate) < new Date();
      const chipCls = a.isSubmitted ? 'good' : overdue ? 'bad' : 'warn';
      const chipTxt = a.isSubmitted ? 'Submitted' : overdue ? 'Deadline passed' : 'Not submitted';
      const score = (a.marks != null && a.maxMarks != null)
        ? `<b>${escapeHtml(String(a.marks))}/${escapeHtml(String(a.maxMarks))}</b>` : '';
      const sub = [a.submissionType, due ? `Due ${due}` : ''].filter(Boolean).join(' · ');
      const action = a.isSubmitted ? '' :
        `<button class="btn-primary lm-submit-btn" id="lm-sub-${i}" onclick="openSubmitModal(${i})" style="opacity:0.85;background:rgba(245,158,11,0.15);border:1px solid rgba(245,158,11,0.35);color:#f59e0b">
      <i class="fa-solid fa-clock" style="margin-right:4px"></i> Coming Soon
    </button>`;
      return `
    <div class="bm-row lm-assign-row">
      <div class="bm-row-top">
        <span><strong>${escapeHtml(a.title)}</strong><br><small class="sub">${escapeHtml(sub)}</small></span>
        <span class="lm-assign-right">${score}<span class="bm-chip ${chipCls}">${chipTxt}</span></span>
      </div>
      <div class="bm-row-sub lm-assign-actions">
        <span class="lm-draft-note" id="lm-draft-${i}" style="display:none"><i class="fa-solid fa-hard-drive"></i> Draft on this device</span>
        ${action}
      </div>
    </div>`;
    }

    async function lmAttachDraftChips(assignments) {
      assignments.forEach(async (a, i) => {
        const d = await lmDraftGet(a.id);
        if (!d) return;
        const note = $(`lm-draft-${i}`);
        if (note) note.style.display = '';
        const btn = $(`lm-sub-${i}`);
        // keep Coming Soon badge intact
      });
    }

    function lmDraftDB() {
      if (lmDbPromise) return lmDbPromise;
      lmDbPromise = new Promise((resolve) => {
        try {
          if (!('indexedDB' in window)) return resolve(null);
          const req = indexedDB.open('campx-lm', 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'assignmentId' });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch { resolve(null); }
      });
      return lmDbPromise;
    }

    async function lmDraftPut(rec) {
      const db = await lmDraftDB();
      if (!db) { lmMemDrafts.set(String(rec.assignmentId), rec); return true; }
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('drafts', 'readwrite');
          tx.objectStore('drafts').put(rec);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch { resolve(false); }
      });
    }

    async function lmDraftGet(id) {
      const key = String(id);
      const db = await lmDraftDB();
      if (!db) return lmMemDrafts.get(key) || null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('drafts', 'readonly');
          const rq = tx.objectStore('drafts').get(key);
          rq.onsuccess = () => resolve(rq.result || null);
          rq.onerror = () => resolve(null);
        } catch { resolve(null); }
      });
    }

    async function lmDraftDelete(id) {
      const key = String(id);
      lmMemDrafts.delete(key);
      const db = await lmDraftDB();
      if (!db) return true;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('drafts', 'readwrite');
          tx.objectStore('drafts').delete(key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch { resolve(false); }
      });
    }

    function lmsSet(id, v) { const el = $(id); if (el) el.textContent = v; }

    function openSubmitModal(idx) {
      const assignments = state._assignmentsList?.active || state.learning?.assignments || [];
      const a = assignments[idx];
      if (!a) return;
      state.lmsIdx = idx;
      state.lmsAssignment = a;
      lmsSet('lms-title', a.title || 'Assignment');
      lmsSet('lms-course', resolveAssignmentCourse(a) || a.courseCode || '');
      lmsSet('lms-due', a.dueDate ? `Due ${lmDate(a.dueDate)}` : '');
      const modal = $('lm-submit-modal');
      if (modal) modal.style.display = 'flex';
      lmDraftGet(a.id).then(d => {
        if (d) lmsShowDraft(d);
        else lmsRemoveDraft();
      });
    }
    window.openSubmitModal = openSubmitModal;

    function openCurrentAssignmentSubmitModal() {
      const a = state._currentAssignment;
      if (!a) return;
      const list = state._assignmentsList?.active || [];
      let idx = list.findIndex(x => x.id === a.id);
      if (idx === -1) idx = 0;
      openSubmitModal(idx);
    }
    window.openCurrentAssignmentSubmitModal = openCurrentAssignmentSubmitModal;

    async function removeAssignmentSubmission() {
      const a = state._currentAssignment;
      if (!a || !a.id) return;
      if (!confirm(`Are you sure you want to remove your submission for "${a.title}" from CampX?`)) return;
      try {
        toast('Removing submission from CampX…');
        const res = await api('/api/learning?action=delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assignmentId: a.id })
        });
        if (!res?.success) throw new Error(res?.error || 'Failed to remove submission');
        toast('Submission removed from CampX ✓');
        closeAssignmentDetail();
        loadLearning(true);
      } catch (err) {
        toast('Could not remove submission: ' + err.message, true);
      }
    }
    window.removeAssignmentSubmission = removeAssignmentSubmission;
    window.openSubmitModal = openSubmitModal;

    function lmsPickFile() { $('lms-file-input')?.click(); }
    window.lmsPickFile = lmsPickFile;

    function lmsShowDraft(draft) {
      if ($('lms-pick')) $('lms-pick').style.display = 'none';
      const prev = $('lms-preview');
      if (prev) prev.style.display = 'flex';
      lmsSet('lms-file-name', draft.name);
      lmsSet('lms-file-size', `${(draft.size / 1024).toFixed(0)} KB`);
      const thumb = $('lms-thumb');
      if (thumb) {
        if (draft.type && draft.type.startsWith('image/') && draft.blob) {
          const url = URL.createObjectURL(draft.blob);
          thumb.innerHTML = `<img src="${url}" alt="preview" onload="URL.revokeObjectURL(this.src)">`;
        } else {
          thumb.innerHTML = '<i class="fa-solid fa-file-lines"></i>';
        }
      }
      if ($('lms-remove')) $('lms-remove').style.display = '';
      const btn = $('lms-confirm');
      if (btn) { btn.disabled = false; btn.textContent = 'Upload & Submit'; }
      lmsSet('lms-status', 'Draft saved on this device — nothing sent yet.');
    }

    async function lmsOnFile(ev) {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      const a = state.learning?.assignments?.[state.lmsIdx];
      if (!a) return;
      if (file.size > LM_MAX_FILE) {
        lmsSet('lms-status', `File too large (${(file.size / 1048576).toFixed(1)} MB) — max 3.2 MB.`);
        toast('File too large — max 3.2 MB', true);
        ev.target.value = '';
        return;
      }
      const rec = {
        assignmentId: String(a.id), // IDB key must match the String() used on read
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
        blob: file,
        savedAt: Date.now()
      };
      const ok = await lmDraftPut(rec);
      lmsShowDraft(rec);
      if (!ok) lmsSet('lms-status', 'Could not persist the draft — use Upload & Submit now.');
    }
    window.lmsOnFile = lmsOnFile;

    async function lmsRemoveDraft() {
      const a = state.learning?.assignments?.[state.lmsIdx];
      if (a) await lmDraftDelete(a.id);
      const input = $('lms-file-input');
      if (input) input.value = '';
      if ($('lms-pick')) $('lms-pick').style.display = '';
      if ($('lms-preview')) $('lms-preview').style.display = 'none';
      if ($('lms-remove')) $('lms-remove').style.display = 'none';
      const btn = $('lms-confirm');
      if (btn) { btn.disabled = true; btn.textContent = 'Upload & Submit'; }
      lmsSet('lms-status', '');
    }
    window.lmsRemoveDraft = lmsRemoveDraft;

    function lmsBlobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
        fr.onerror = () => reject(new Error('Could not read the file'));
        fr.readAsDataURL(blob);
      });
    }

    async function lmsConfirmSubmit() {
      const a = state.learning?.assignments?.[state.lmsIdx];
      if (!a) return;
      const draft = await lmDraftGet(a.id);
      if (!draft || !draft.blob) {
        lmsSet('lms-status', 'No file selected. Choose a file first.');
        return;
      }
      const btn = $('lms-confirm');
      btn.disabled = true;
      btn.innerHTML = 'Uploading… <i class="fa-solid fa-circle-notch fa-spin"></i>';
      lmsSet('lms-status', 'Sending your file straight to CampX…');
      try {
        const dataBase64 = await lmsBlobToBase64(draft.blob);
        const up = await api('/api/learning?action=upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assignmentId: a.id, fileName: draft.name, mime: draft.type, dataBase64 })
        });
        if (!up?.success || !up.key) throw new Error(up?.error || 'Upload failed');
        btn.innerHTML = 'Submitting… <i class="fa-solid fa-circle-notch fa-spin"></i>';
        lmsSet('lms-status', 'File uploaded — marking assignment submitted…');
        const sub = await api('/api/learning?action=submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assignmentId: a.id, fileKey: up.key, isSubmitted: true })
        });
        if (!sub?.success) throw new Error(sub?.error || 'Submit failed');
        await lmDraftDelete(a.id);
        closeModals();
        toast('Assignment submitted to CampX ✓');
        loadLearning(true);
      } catch (err) {
        if (err.message === 'Session expired') return;
        lmsSet('lms-status', `Could not submit: ${err.message}`);
        toast('Could not submit assignment', true);
        btn.disabled = false;
        btn.textContent = 'Upload & Submit';
      }
    }
    window.lmsConfirmSubmit = lmsConfirmSubmit;

    $('lms-file-input')?.addEventListener('change', lmsOnFile);

    // Course detail: units & syllabus, handouts, and assessments
    async function openCourseDetail(index) {
      const json = state.learning;
      const c = json?.courses?.[index];
      if (!c) return;
      const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
      set('cd-name', c.name || 'Course');
      set('cd-sub', [c.code, c.faculty].filter(Boolean).join(' · ') || '—');

      const modal = $('course-detail-modal');
      if (modal) modal.style.display = 'flex';

      const body = $('cd-body');
      if (body) {
        body.innerHTML = `
      <div class="loading-block" style="padding:24px 0">
        <div class="spinner"></div>
        <p style="margin-top:10px;font-size:0.82rem;color:var(--text-dim)">Loading course units &amp; syllabus...</p>
      </div>`;
      }

      const rel = (x) => lmKey(x.course) === lmKey(c.name) || (c.code && lmKey(x.courseCode) === lmKey(c.code));
      const assessments = (json.assessments || []).filter(rel);
      let contents = (json.content || []).filter(rel);

      let units = [];
      try {
        const q = new URLSearchParams({ action: 'units' });
        if (c.id) q.set('subjectId', c.id);
        if (c.classroomId) q.set('classroomId', c.classroomId);
        const uRes = await api(`/api/learning?${q.toString()}`);
        if (uRes?.success) {
          units = uRes.units || [];
          if (uRes.handouts?.length) contents = [...contents, ...uRes.handouts];
        }
      } catch (err) {
        console.warn('Could not load course units:', err);
      }

      const parts = [];

      // Course meta tags & Attendance Banner
      const a = c.attendance;
      if (a && a.held > 0) {
        const aPct = a.percentage != null ? a.percentage : ((a.attended / a.held) * 100);
        const need75 = Math.max(0, Math.ceil(3 * a.held - 4 * a.attended));
        const isSafe = aPct >= 75;
        parts.push(`
      <div style="display:flex;justify-content:space-between;align-items:center;background:#101118;padding:12px 14px;border-radius:12px;margin-bottom:14px;border:1px solid #1f212d">
        <div>
          <small style="color:var(--text-faint);display:block;font-size:0.72rem">Course Attendance</small>
          <strong style="font-size:1.05rem;color:#f3f4f6">${a.attended} / ${a.held} classes</strong>
        </div>
        <span class="bm-chip ${isSafe ? 'good' : 'bad'}" style="font-size:0.8rem;padding:4px 10px">
          <i class="fa-solid fa-chart-simple" style="margin-right:3px"></i> ${fmtPct(aPct)}% · ${isSafe ? 'Above 75%' : `${need75} needed`}
        </span>
      </div>
    `);
      }

      const chips = [
        c.code ? `<span style="background:#13151b;padding:4px 9px;border-radius:6px;font-weight:600">${escapeHtml(c.code)}</span>` : '',
        c.subjectType ? `<span class="lm-tag-type ${String(c.subjectType).toLowerCase().includes('prac') ? 'prac' : 'theory'}">${escapeHtml(c.subjectType)}</span>` : '',
        `<span style="background:#13151b;padding:4px 9px;border-radius:6px">${escapeHtml(c.branchCode || 'CSE')} · Sem ${escapeHtml(String(c.semester || state.profile?.semNo || 3))}</span>`,
        c.credits ? `<span style="background:#13151b;padding:4px 9px;border-radius:6px;font-weight:600">${escapeHtml(String(c.credits))} Credits</span>` : '',
        c.faculty ? `<span style="background:#13151b;padding:4px 9px;border-radius:6px"><i class="fa-solid fa-chalkboard-user" style="color:var(--accent);margin-right:4px"></i>${escapeHtml(c.faculty)}</span>` : ''
      ].filter(Boolean);

      if (chips.length) {
        parts.push(`<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;font-size:0.75rem;color:var(--text-dim)">${chips.join('')}</div>`);
      }

      // Course Units & Topics (Syllabus)
      if (units.length) {
        parts.push(`<h4 class="cd-h" style="margin-top:10px;margin-bottom:10px"><i class="fa-solid fa-list-ol"></i> Syllabus &amp; Course Units</h4>`);
        units.forEach((u, uIdx) => {
          const uTitle = u.unitName || u.name || u.title || `Unit ${u.unitNumber || (uIdx + 1)}`;
          const topics = Array.isArray(u.topics) ? u.topics : [];
          parts.push(`
        <div class="unit-card">
          <div class="unit-head">
            <span>${escapeHtml(uTitle)}</span>
            <small style="color:var(--accent);font-size:0.7rem">${topics.length} topic${topics.length === 1 ? '' : 's'}</small>
          </div>
          ${topics.length ? `
            <ul class="unit-topics-list">
              ${topics.map(t => `<li class="unit-topic-item">${escapeHtml(t.topicName || t.name || t.title || t)}</li>`).join('')}
            </ul>
          ` : '<p style="font-size:0.72rem;color:var(--text-faint);margin-top:4px">No topics recorded</p>'}
        </div>
      `);
        });
      }

      // Handouts & Content
      if (contents.length) {
        parts.push(`<h4 class="cd-h" style="margin-top:14px;margin-bottom:10px"><i class="fa-solid fa-folder-open"></i> Handouts &amp; Content</h4><div class="bm-list">${contents.map(lmContentRow).join('')}</div>`);
      }

      // Assessments
      if (assessments.length) {
        parts.push(`<h4 class="cd-h" style="margin-top:14px;margin-bottom:10px"><i class="fa-solid fa-clipboard-list"></i> Assessments</h4><div class="bm-list">${assessments.map(lmAssessmentRow).join('')}</div>`);
      }

      if (!units.length && !contents.length && !assessments.length) {
        parts.push('<div class="empty-state"><i class="fa-solid fa-book-open"></i>No syllabus units or content published for this course yet</div>');
      }

      if (body) body.innerHTML = parts.join('');
    }
    window.openCourseDetail = openCourseDetail;



    // ==================== HOLIDAY PLANNER LOGIC ====================
    let _hpCursor = null;
    let _hpSelectedDate = null; // 'YYYY-MM-DD'
    let _plannedBunks = null; // { [dateKey]: { [slot]: { subject, faculty, slot } } }

    function getPlannedBunks() {
      if (_plannedBunks) return _plannedBunks;
      try {
        const raw = localStorage.getItem('mvsr_planned_bunks_v2');
        _plannedBunks = raw ? JSON.parse(raw) : {};
        if (typeof _plannedBunks !== 'object' || Array.isArray(_plannedBunks) || !_plannedBunks) {
          _plannedBunks = {};
        }
      } catch {
        _plannedBunks = {};
      }
      return _plannedBunks;
    }

    function savePlannedBunks() {
      if (!_plannedBunks) return;
      try {
        localStorage.setItem('mvsr_planned_bunks_v2', JSON.stringify(_plannedBunks));
      } catch (e) {
        console.warn('[hp] Failed to save planned bunks', e);
      }
    }

    function clearPlannedHolidays() {
      _plannedBunks = {};
      try {
        localStorage.removeItem('mvsr_planned_bunks_v2');
      } catch { }
      renderHPCalendar();
      updatePlanSummary();
      if (_hpSelectedDate) renderHPDayClasses(_hpSelectedDate);
    }
    window.clearPlannedHolidays = clearPlannedHolidays;

    function hpCalNav(dir) {
      if (!_hpCursor) _hpCursor = new Date();
      _hpCursor = new Date(_hpCursor.getFullYear(), _hpCursor.getMonth() + dir, 1);
      renderHPCalendar();
    }
    window.hpCalNav = hpCalNav;

    function selectHPDate(dateKey) {
      _hpSelectedDate = dateKey;
      renderHPCalendar();
      renderHPDayClasses(dateKey);
    }
    window.selectHPDate = selectHPDate;

    function countSubjectPlan(subName) {
      const bunks = getPlannedBunks();
      const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const targetNorm = norm(subName);
      let bunkCount = 0;
      let attendCount = 0;

      for (const dateSlots of Object.values(bunks)) {
        for (const item of Object.values(dateSlots)) {
          const sn = norm(item.subject);
          if (sn === targetNorm || (targetNorm && (sn.includes(targetNorm) || targetNorm.includes(sn)))) {
            const st = item.state || 'bunk';
            if (st === 'attend') attendCount++;
            else if (st === 'bunk') bunkCount++;
          }
        }
      }
      return { bunkCount, attendCount };
    }

    function togglePeriodState(dateKey, slot, subject, faculty, targetState) {
      const bunks = getPlannedBunks();
      bunks[dateKey] = bunks[dateKey] || {};
      const cur = bunks[dateKey][slot]?.state || (bunks[dateKey][slot] ? 'bunk' : 'nil');

      if (!targetState || targetState === 'nil' || cur === targetState) {
        delete bunks[dateKey][slot];
        if (Object.keys(bunks[dateKey]).length === 0) delete bunks[dateKey];
      } else {
        bunks[dateKey][slot] = {
          subject: subject || 'Class',
          faculty: faculty || '',
          slot,
          state: targetState
        };
      }
      savePlannedBunks();
      renderHPCalendar();
      updatePlanSummary();
      renderHPDayClasses(dateKey);
    }
    window.togglePeriodState = togglePeriodState;

    function togglePeriodBunk(dateKey, slot, subject, faculty) {
      togglePeriodState(dateKey, slot, subject, faculty, 'bunk');
    }
    window.togglePeriodBunk = togglePeriodBunk;

    function bulkToggleDayBunks(mode) {
      if (!_hpSelectedDate) return;
      const dateKey = _hpSelectedDate;
      const bunks = getPlannedBunks();

      if (mode === 'nil' || mode === false) {
        delete bunks[dateKey];
      } else {
        const targetState = (mode === 'attend') ? 'attend' : 'bunk';
        const dayData = state.timetableCache.get(dateKey)?.data || state.timetableCache.get(dateKey);
        const periods = dayData?.periods || {};
        bunks[dateKey] = {};
        for (const [slot, item] of Object.entries(periods)) {
          bunks[dateKey][slot] = {
            subject: item.subject || 'Class',
            faculty: item.faculty || item.room || '',
            slot,
            state: targetState
          };
        }
      }
      savePlannedBunks();
      renderHPCalendar();
      updatePlanSummary();
      renderHPDayClasses(dateKey);
    }
    window.bulkToggleDayBunks = bulkToggleDayBunks;

    async function renderHPCalendar() {
      await ensureHolidays();
      const c = $('hp-calendar-container');
      if (!c) return;

      if (!_hpCursor) {
        const now = new Date();
        _hpCursor = new Date(now.getFullYear(), now.getMonth(), 1);
      }
      if (!_hpSelectedDate) {
        _hpSelectedDate = fmtDateKey(new Date());
      }

      const y = _hpCursor.getFullYear(), m = _hpCursor.getMonth();
      const first = new Date(y, m, 1);
      const startDow = first.getDay(); // 0 is Sunday
      const daysIn = new Date(y, m + 1, 0).getDate();
      const todayKey = fmtDateKey(new Date());
      const hol = state._holidays || {};
      const bunks = getPlannedBunks();

      let cells = '';
      for (let i = 0; i < startDow; i++) {
        cells += '<div class="cal-day other"></div>';
      }

      for (let d = 1; d <= daysIn; d++) {
        const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const dow = new Date(y, m, d).getDay();
        const isSun = (dow === 0);
        const isHol = hol[key];
        const isToday = (key === todayKey);
        const isSelected = (key === _hpSelectedDate);

        const dayBunks = bunks[key] ? Object.keys(bunks[key]).length : 0;
        const hasBunks = dayBunks > 0;

        let cls = 'cal-day';
        if (hasBunks) cls += ' planned';
        else if (isHol) cls += ' holiday';
        else if (isSun) cls += ' weekend';
        if (isToday) cls += ' today';
        if (isSelected) cls += ' selected';

        let tip = isHol || (isSun ? 'Sunday' : 'Working Day');
        if (hasBunks) tip += ` · ${dayBunks} class${dayBunks === 1 ? '' : 'es'} bunked`;

        let dots = '';
        if (isHol) dots += '<span class="cal-dot"></span>';

        cells += `<div class="${cls}" onclick="selectHPDate('${key}')" title="${escapeHtml(tip)}">${d}${dots}</div>`;
      }

      const monthTitle = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

      c.innerHTML = `
    <div class="hp-cal-head">
      <button type="button" class="icon-btn" onclick="hpCalNav(-1)"><i class="fa-solid fa-chevron-left"></i></button>
      <strong>${monthTitle}</strong>
      <button type="button" class="icon-btn" onclick="hpCalNav(1)"><i class="fa-solid fa-chevron-right"></i></button>
    </div>
    <div class="cal-week">
      ${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(day => `<span>${day}</span>`).join('')}
    </div>
    <div class="cal-grid">${cells}</div>
    <div class="cal-legend" style="margin-top:12px;font-size:0.75rem;display:flex;flex-wrap:wrap;gap:12px;align-items:center;color:var(--text-faint)">
      <span><span class="cal-dot" style="display:inline-block;vertical-align:middle;margin-right:4px"></span> Official Holiday</span>
      <span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#f59e0b;vertical-align:middle;margin-right:4px"></span> Bunks Planned</span>
      <span><span class="cal-day selected" style="display:inline-block;width:14px;height:14px;line-height:14px;text-align:center;font-size:0.65rem;border-radius:3px;vertical-align:middle;margin-right:4px">✓</span> Selected</span>
      <span><span class="cal-day today today-legend" style="display:inline-block;padding:0 4px;font-size:0.7rem">Today</span></span>
    </div>
  `;
    }

    async function renderHPDayClasses(dateKey) {
      const titleEl = $('hp-day-title');
      const subEl = $('hp-day-subtitle');
      const listEl = $('hp-day-classes-list');
      const actionsEl = $('hp-day-actions');
      if (!listEl) return;

      const dObj = new Date(dateKey + 'T00:00:00');
      const dateFormatted = isNaN(dObj) ? dateKey : dObj.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
      if (titleEl) titleEl.innerHTML = `<i class="fa-regular fa-clock" style="color:var(--accent);margin-right:6px"></i> Classes for ${escapeHtml(dateFormatted)}`;

      const hol = state._holidays || {};
      const isSun = dObj.getDay() === 0;
      const isHol = hol[dateKey];

      if (isHol) {
        if (subEl) subEl.textContent = 'Official college holiday';
        if (actionsEl) actionsEl.style.display = 'none';
        listEl.innerHTML = `
      <div class="empty-state" style="padding:24px 16px">
        <i class="fa-solid fa-umbrella-beach" style="font-size:1.6rem;color:var(--success);margin-bottom:8px"></i>
        <strong style="color:#f3f4f6;font-size:0.95rem">${escapeHtml(isHol)}</strong>
        <p style="color:var(--text-faint);margin-top:4px">Official College Holiday — No classes scheduled to bunk!</p>
      </div>`;
        return;
      }

      if (isSun) {
        if (subEl) subEl.textContent = 'Weekend';
        if (actionsEl) actionsEl.style.display = 'none';
        listEl.innerHTML = `
      <div class="empty-state" style="padding:24px 16px">
        <i class="fa-solid fa-bed" style="font-size:1.6rem;color:var(--text-dim);margin-bottom:8px"></i>
        <strong style="color:#f3f4f6;font-size:0.95rem">Sunday</strong>
        <p style="color:var(--text-faint);margin-top:4px">College is closed on Sunday — enjoy your weekend!</p>
      </div>`;
        return;
      }

      if (actionsEl) actionsEl.style.display = 'flex';
      if (subEl) subEl.textContent = 'Select individual classes to bunk and track impacts';

      listEl.innerHTML = '<div class="loading-block" style="padding:20px"><div class="spinner"></div><p>Loading schedule for this day...</p></div>';

      let dayData = state.timetableCache.get(dateKey)?.data || state.timetableCache.get(dateKey);
      if (!dayData || !dayData.periods) {
        try {
          dayData = await fetchTimetableJson(dateKey);
        } catch (e) {
          console.warn('Could not fetch timetable for date:', e);
        }
      }

      const periods = dayData?.periods || {};
      const slots = Object.keys(periods).sort((a, b) => {
        const ma = a.match(/(\d{1,2}):(\d{2})/);
        const mb = b.match(/(\d{1,2}):(\d{2})/);
        const va = ma ? parseInt(ma[1], 10) * 60 + parseInt(ma[2], 10) : 0;
        const vb = mb ? parseInt(mb[1], 10) * 60 + parseInt(mb[2], 10) : 0;
        return va - vb;
      });

      if (!slots.length) {
        listEl.innerHTML = `
      <div class="empty-state" style="padding:24px 16px">
        <i class="fa-regular fa-calendar-xmark" style="font-size:1.6rem;color:var(--text-dim);margin-bottom:8px"></i>
        <p style="font-weight:600">No classes scheduled on this date</p>
        <small style="color:var(--text-faint)">No periods recorded in the timetable for ${escapeHtml(dateFormatted)}</small>
      </div>`;
        return;
      }

      const bunks = getPlannedBunks();
      const dayBunks = bunks[dateKey] || {};
      const subs = state.attendance?.subjects || [];
      const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

      listEl.innerHTML = slots.map(slot => {
        const item = periods[slot] || {};
        const subTitle = item.subject || 'Class';
        const faculty = item.faculty ? `Theory with ${item.faculty}` : (item.room ? `Room ${item.room}` : 'Theory');
        const slotRec = dayBunks[slot];
        const slotState = slotRec ? (slotRec.state || 'bunk') : 'nil';

        // Strict subject matching in attendance records (never match Theory to Lab or Lab to Theory)
        const targetNorm = norm(subTitle);
        const targetIsLab = /\b(?:lab|practical|workshop)\b/i.test(subTitle);
        const matched = subs.find(s => {
          const sn = norm(s.subject);
          const sc = norm(s.code);
          const subIsLab = /\b(?:lab|practical|workshop)\b/i.test(s.subject || '');
          if (subIsLab !== targetIsLab) return false;
          return sn === targetNorm || (sc && targetNorm === sc) || (targetNorm.length > 5 && (sn.includes(targetNorm) || targetNorm.includes(sn)));
        });

        let impactHtml = '';
        if (matched && matched.held > 0) {
          const curHeld = matched.held;
          const curAtt = matched.attended;
          const curPct = matched.percentage != null ? matched.percentage : ((curAtt / curHeld) * 100);

          const { bunkCount, attendCount } = countSubjectPlan(matched.subject);
          const simHeld = curHeld + bunkCount + attendCount;
          const simAtt = curAtt + attendCount;
          const simPct = (simAtt / simHeld) * 100;
          const delta = simPct - curPct;

          // Also show single-class preview when Nil
          const ifBunkPct = (curAtt / (curHeld + 1)) * 100;
          const ifAttendPct = ((curAtt + 1) / (curHeld + 1)) * 100;

          if (slotState === 'bunk') {
            impactHtml = `
          <span class="sub-att-tag danger">
            <i class="fa-solid fa-arrow-trend-down"></i>
            ${simPct.toFixed(1)}% (${delta.toFixed(1)}%)
          </span>`;
          } else if (slotState === 'attend') {
            impactHtml = `
          <span class="sub-att-tag safe">
            <i class="fa-solid fa-arrow-trend-up"></i>
            ${simPct.toFixed(1)}% (+${Math.max(0, delta).toFixed(1)}%)
          </span>`;
          } else {
            impactHtml = `
          <span class="sub-att-tag mute">
            ${curPct.toFixed(1)}% · ▲+${(ifAttendPct - curPct).toFixed(1)}% / ▼-${(curPct - ifBunkPct).toFixed(1)}%
          </span>`;
          }
        } else {
          impactHtml = '<span class="sub-att-tag mute">No attendance tracked</span>';
        }

        const safeSlot = escapeHtml(slot).replace(/'/g, "\\'");
        const safeSub = escapeHtml(subTitle).replace(/'/g, "\\'");
        const safeFac = escapeHtml(faculty).replace(/'/g, "\\'");

        return `
      <div class="hp-period-row ${slotState}">
        <div class="hp-period-left">
          <div class="hp-period-time"><i class="fa-regular fa-clock" style="margin-right:4px"></i>${escapeHtml(slot)}</div>
          <div class="hp-period-title">${escapeHtml(subTitle)}</div>
          <div class="hp-period-fac">${escapeHtml(faculty)}</div>
        </div>
        <div class="hp-period-right">
          <div class="hp-period-impact">${impactHtml}</div>
          <div class="hp-tri-toggle">
            <button type="button" class="hp-tri-btn attend ${slotState === 'attend' ? 'active' : ''}"
              onclick="togglePeriodState('${dateKey}', '${safeSlot}', '${safeSub}', '${safeFac}', 'attend')">
              <i class="fa-solid fa-check"></i> Attend
            </button>
            <button type="button" class="hp-tri-btn bunk ${slotState === 'bunk' ? 'active' : ''}"
              onclick="togglePeriodState('${dateKey}', '${safeSlot}', '${safeSub}', '${safeFac}', 'bunk')">
              <i class="fa-solid fa-ban"></i> Bunk
            </button>
          </div>
        </div>
      </div>
    `;
      }).join('');
    }

    function updatePlanSummary() {
      const bunks = getPlannedBunks();
      const hol = state._holidays || {};

      let totalBunked = 0;
      let totalAttended = 0;
      const plannedDateKeys = Object.keys(bunks).filter(k => {
        const entries = Object.values(bunks[k] || {});
        let hasAny = false;
        for (const e of entries) {
          hasAny = true;
          if ((e.state || 'bunk') === 'attend') totalAttended++;
          else totalBunked++;
        }
        return hasAny;
      });
      const totalClasses = totalBunked + totalAttended;
      const totalDays = plannedDateKeys.length;

      const sumEl = $('hp-plan-summary');
      if (sumEl) {
        if (totalClasses === 0) {
          sumEl.textContent = 'Nil · Tap dates to simulate';
        } else {
          sumEl.textContent = `${totalAttended} attend · ${totalBunked} bunk (${totalDays} day${totalDays === 1 ? '' : 's'})`;
        }
      }

      const clrBtn = $('hp-clear-btn');
      if (clrBtn) clrBtn.style.display = totalClasses > 0 ? 'inline-flex' : 'none';

      // Selected chips
      const chipsEl = $('hp-selected-chips');
      if (chipsEl) {
        if (totalClasses === 0) {
          chipsEl.innerHTML = '<span style="font-size:0.75rem;color:var(--text-faint)">Default is Nil. Select Attend or Bunk on any day\'s classes below to simulate your percentage.</span>';
        } else {
          const chips = [];
          for (const dKey of plannedDateKeys.sort()) {
            const dObj = new Date(dKey + 'T00:00:00');
            const dStr = isNaN(dObj) ? dKey : dObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
            const slotsObj = bunks[dKey] || {};
            for (const [slot, item] of Object.entries(slotsObj)) {
              const st = item.state || 'bunk';
              const badge = st === 'attend' ? '✓' : '✕';
              chips.push(`
            <span class="hp-chip ${st}">
              ${badge} ${escapeHtml(dStr)} · ${escapeHtml(item.subject)} (${escapeHtml(slot.split('-')[0])})
              <i class="fa-solid fa-xmark" onclick="togglePeriodState('${dKey}', '${escapeHtml(slot).replace(/'/g, "\\'")}', '${escapeHtml(item.subject).replace(/'/g, "\\'")}', '', 'nil')" title="Reset to Nil"></i>
            </span>
          `);
            }
          }
          chipsEl.innerHTML = chips.join('');
        }
      }

      // Calculate max break span (bunked days)
      let maxBreak = 0;
      const bunkOnlyDates = plannedDateKeys.filter(k => Object.values(bunks[k] || {}).some(e => (e.state || 'bunk') === 'bunk'));
      if (bunkOnlyDates.length > 0) {
        for (const pKey of bunkOnlyDates) {
          let streak = 1;
          let back = new Date(pKey + 'T00:00:00');
          back.setDate(back.getDate() - 1);
          while (isHpBreakDay(fmtDateKey(back), hol, bunks)) {
            streak++;
            back.setDate(back.getDate() - 1);
          }
          let fwd = new Date(pKey + 'T00:00:00');
          fwd.setDate(fwd.getDate() + 1);
          while (isHpBreakDay(fmtDateKey(fwd), hol, bunks)) {
            streak++;
            fwd.setDate(fwd.getDate() + 1);
          }
          if (streak > maxBreak) maxBreak = streak;
        }
      }
      const breakEl = $('hp-total-break');
      if (breakEl) breakEl.textContent = `${maxBreak} day${maxBreak === 1 ? '' : 's'}`;

      // Simulated overall attendance with green up / red down arrows
      const simEl = $('hp-sim-attendance');
      const deltaRow = $('hp-delta-row');
      const gainBadge = $('hp-gain-badge');
      const dropBadge = $('hp-drop-badge');

      if (simEl) {
        const o = state.attendance?.overall;
        if (o && o.held > 0) {
          const basePct = o.percentage;
          if (totalClasses === 0) {
            simEl.textContent = `${basePct.toFixed(2)}%`;
            if (deltaRow) deltaRow.style.display = 'none';
          } else {
            const simHeld = o.held + totalBunked + totalAttended;
            const simAttended = o.attended + totalAttended;
            const simPct = (simAttended / simHeld) * 100;
            const netDelta = simPct - basePct;
            const arrow = netDelta >= 0 ? '▲' : '▼';
            const color = netDelta >= 0 ? '#10b981' : '#ef4444';
            const sign = netDelta >= 0 ? '+' : '';
            simEl.innerHTML = `${simPct.toFixed(2)}% <span style="font-size:0.78rem;font-weight:700;color:${color}">${arrow} ${sign}${netDelta.toFixed(2)}%</span>`;

            // Separate Gain (if attending selected) and Drop (if bunking selected)
            const onlyAttendPct = totalAttended > 0 ? ((o.attended + totalAttended) / (o.held + totalAttended)) * 100 : basePct;
            const attendGain = onlyAttendPct - basePct;
            const onlyBunkPct = totalBunked > 0 ? (o.attended / (o.held + totalBunked)) * 100 : basePct;
            const bunkDrop = basePct - onlyBunkPct;

            if (deltaRow) deltaRow.style.display = 'flex';
            if (gainBadge) {
              gainBadge.style.display = totalAttended > 0 ? 'inline-flex' : 'none';
              gainBadge.innerHTML = `<i class="fa-solid fa-arrow-up"></i> +${attendGain.toFixed(2)}% (${totalAttended} attended)`;
            }
            if (dropBadge) {
              dropBadge.style.display = totalBunked > 0 ? 'inline-flex' : 'none';
              dropBadge.innerHTML = `<i class="fa-solid fa-arrow-down"></i> -${bunkDrop.toFixed(2)}% (${totalBunked} bunked)`;
            }
          }
        } else {
          simEl.textContent = '—';
          if (deltaRow) deltaRow.style.display = 'none';
        }
      }
    }

    function isHpBreakDay(dateStr, hol, bunks) {
      if (hol[dateStr]) return true;
      if (bunks[dateStr] && Object.keys(bunks[dateStr]).length > 0) return true;
      const d = new Date(dateStr + 'T00:00:00');
      return d.getDay() === 0; // Sunday
    }

    async function loadHolidayPlanner() {
      getPlannedBunks();
      if (!state.attendance?.overall?.held && typeof loadAttendance === 'function') {
        try { await loadAttendance(); } catch (_) { }
      }
      if (!_hpCursor) {
        const now = new Date();
        _hpCursor = new Date(now.getFullYear(), now.getMonth(), 1);
      }
      if (!_hpSelectedDate) {
        _hpSelectedDate = fmtDateKey(new Date());
      }
      await ensureHolidays();
      await renderHPCalendar();
      updatePlanSummary();
      await renderHPDayClasses(_hpSelectedDate);
    }
    window.loadHolidayPlanner = loadHolidayPlanner;
    window.clearPlannedHolidays = clearPlannedHolidays;
    window.hpCalNav = hpCalNav;
    window.selectHPDate = selectHPDate;
    window.togglePeriodBunk = togglePeriodBunk;
    window.bulkToggleDayBunks = bulkToggleDayBunks;

    // ---------- Almanac ----------
    async function loadAlmanac(inPlanner = false) {
      const target = inPlanner ? $('holiday-container') : $('almanac-timeline');
      if (!target) return;
      target.innerHTML = '<div class="loading-block"><div class="spinner"></div><p>Loading calendar...</p></div>';
      try {
        const supabase = await supabaseClient();
        const { data, error } = await supabase.from('almanacs').select('*').order('start_date', { ascending: true });
        if (error) throw error;
        if (!data || !data.length) {
          target.innerHTML = '<div class="empty-state"><i class="fa-regular fa-calendar"></i>No events scheduled</div>';
          return;
        }
        const typeIcon = { Holiday: ['fa-umbrella-beach', 'holiday'], Exam: ['fa-graduation-cap', 'exam'], Classroom: ['fa-school', 'classroom'], Event: ['fa-star', 'event'] };
        target.innerHTML = data.map(e => {
          const [icon, cls] = typeIcon[e.type] || ['fa-star', 'event'];
          const range = e.end_date && e.end_date !== e.start_date ? ` → ${e.end_date}` : '';
          return `
      <div class="almanac-event">
        <div class="almanac-dot ${cls}"><i class="fa-solid ${icon}"></i></div>
        <div class="almanac-card">
          <strong>${escapeHtml(e.title)}</strong>
          <small>${escapeHtml(e.start_date)}${range} · ${escapeHtml(e.type)}</small>
        </div>
      </div>`;
        }).join('');
      } catch (err) {
        target.innerHTML = `<div class="empty-state">Almanac unavailable (${escapeHtml(err.message)})</div>`;
      }
    }
    window.openAlmanacModal = () => { $('almanac-modal').style.display = 'flex'; loadAlmanac(false); };
    window.closeAlmanacModal = closeModals;
    // ---------- Semester results & auto-fetch ----------
    let isFetchingResults = false;
    async function fetchSemesterResults(force = false) {
      if (state.lastResults?.length && !force) {
        renderSemesterResults(state.lastResults);
        return;
      }
      if (isFetchingResults) return;
      const roll = (state.profile?.roll || state.profile?.rollNo || state.profile?.roll_number || state.profile?.username || '').trim();
      if (!roll) return;

      isFetchingResults = true;
      const loadingEl = $('sem-results-loading');
      if (loadingEl) loadingEl.style.display = 'block';

      const savedPass = localStorage.getItem('skolo_password') || roll;

      try {
        const reqHeaders = { 'Content-Type': 'application/json' };
        if (state.token) reqHeaders['x-campx-token'] = state.token;
        if (state.cookieString) reqHeaders['x-campx-cookies'] = state.cookieString;
        const res = await fetch('/api/sem-results', {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify({ username: roll, password: savedPass })
        });
        const json = await res.json();
        if (!res.ok) {
          const err = new Error(json.error || 'Failed to fetch results');
          err.status = res.status;
          throw err;
        }
        state.lastResults = json.data || [];
        renderSemesterResults(state.lastResults);
      } catch (err) {
        if (loadingEl) loadingEl.style.display = 'none';
        if (err.status === 401 || (err.message || '').includes('Invalid credentials')) {
          const skModal = $('skolo-password-modal');
          if (skModal && document.getElementById('view-results')?.classList.contains('active')) {
            skModal.style.display = 'flex';
          }
        } else {
          if (document.getElementById('view-results')?.classList.contains('active')) {
            toast(err.message, true);
          }
        }
      } finally {
        isFetchingResults = false;
      }
    }
    window.fetchSemesterResults = fetchSemesterResults;

    function switchResultsTab(tab) {
      const semBtn = $('tab-btn-sem');
      const intBtn = $('tab-btn-int');
      const semPanel = $('sem-results-panel');
      const intPanel = $('internal-results-panel');
      if (tab === 'sem') {
        semBtn?.classList.add('active');
        intBtn?.classList.remove('active');
        if (semPanel) semPanel.style.display = 'block';
        if (intPanel) intPanel.style.display = 'none';
        if (!state.lastResults) fetchSemesterResults();
      } else {
        intBtn?.classList.add('active');
        semBtn?.classList.remove('active');
        if (semPanel) semPanel.style.display = 'none';
        if (intPanel) intPanel.style.display = 'block';
        loadInternalMarks(false);
      }
    }
    window.switchResultsTab = switchResultsTab;

    // ---------- Assignments View & Modal Handlers ----------
    function switchAssignmentsViewTab(tab) {
      const btnAct = $('btn-tab-asm-active');
      const btnSub = $('btn-tab-asm-submitted');
      const actPanel = $('lm-assignments-panel');
      const subPanel = $('lm-submitted-panel');
      if (tab === 'active') {
        btnAct?.classList.add('active');
        btnSub?.classList.remove('active');
        if (actPanel) actPanel.style.display = 'block';
        if (subPanel) subPanel.style.display = 'none';
      } else {
        btnSub?.classList.add('active');
        btnAct?.classList.remove('active');
        if (actPanel) actPanel.style.display = 'none';
        if (subPanel) subPanel.style.display = 'block';
      }
    }
    window.switchAssignmentsViewTab = switchAssignmentsViewTab;

    // Universal In-App PDF Viewer & Downloader (Works on Android APK WebView & Desktop without APK changes)
    let _currentPdfUrl = '';
    let _currentPdfTitle = 'document.pdf';

    function openPdfViewer(url, title = 'Document Viewer') {
      if (url && url.startsWith('/') && !url.startsWith('//')) {
        url = `https://api.campx.in${url}`;
      }
      _currentPdfUrl = url || '';
      _currentPdfTitle = (title || 'document').endsWith('.pdf') ? title : `${title}.pdf`;

      const m = $('pdf-viewer-modal');
      if (!m) {
        window.location.href = url;
        return;
      }
      const frame = $('pdf-modal-frame');
      const loader = $('pdf-modal-loader');
      const titleEl = $('pdf-modal-title');
      const extBtn = $('pdf-modal-external');

      if (titleEl) titleEl.textContent = title;
      if (extBtn) extBtn.href = url;
      if (loader) loader.style.display = 'flex';

      // Google Docs Viewer renders raw PDF bytes into HTML/Canvas for any Android WebView!
      const viewerUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(url)}&embedded=true`;
      if (frame) {
        frame.onload = () => { if (loader) loader.style.display = 'none'; };
        frame.src = viewerUrl;
      }
      m.style.display = 'flex';
    }
    window.openPdfViewer = openPdfViewer;

    async function downloadCurrentPdf() {
      if (!_currentPdfUrl) return;
      const btn = $('pdf-modal-direct');
      const prevHtml = btn ? btn.innerHTML : '';
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:5px"></i>Downloading...';
      }
      try {
        const proxyUrl = `/api/learning?action=proxy-pdf&download=1&url=${encodeURIComponent(_currentPdfUrl)}&filename=${encodeURIComponent(_currentPdfTitle)}&token=${encodeURIComponent(state.token || '')}`;
        const resp = await fetch(proxyUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        const fileName = _currentPdfTitle.replace(/[^a-zA-Z0-9._\- ]/g, '_');

        // On Android WebView / mobile, navigator.share with File opens the native Save/Share sheet!
        if (navigator.canShare && typeof File !== 'undefined') {
          const f = new File([blob], fileName, { type: 'application/pdf' });
          if (navigator.canShare({ files: [f] })) {
            await navigator.share({ files: [f], title: fileName });
            return;
          }
        }

        // Desktop / standard browser blob download
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      } catch (e) {
        toast('Download failed — opening link directly', false);
        window.open(_currentPdfUrl, '_blank');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = prevHtml || '<i class="fa-solid fa-download" style="margin-right:5px"></i>Download PDF';
        }
      }
    }
    window.downloadCurrentPdf = downloadCurrentPdf;

    function closePdfModal() {
      const m = $('pdf-viewer-modal');
      if (m) m.style.display = 'none';
      const frame = $('pdf-modal-frame');
      if (frame) frame.src = 'about:blank';
    }
    window.closePdfModal = closePdfModal;

    function viewSubmissionPdf(url, key, name) {
      let targetUrl = url;
      if (!targetUrl && key) {
        targetUrl = `https://api.campx.in/student-api/resources/${encodeURIComponent(key)}`;
      }
      if (!targetUrl) {
        toast('Submission document link not available directly. Please view on CampX portal.', true);
        return;
      }
      openPdfViewer(targetUrl, name || 'Submission.pdf');
    }
    window.viewSubmissionPdf = viewSubmissionPdf;

    function resolveAssignmentCourse(a) {
      if (!a) return '';
      const text = `${a.title || ''} ${a.fileName || ''} ${a.fileUrl || ''}`.toLowerCase();

      // 1. Precise subject detection from assignment title, file, or description
      if (/\b(?:dbms|database)\b/i.test(text)) return 'Database Management Systems';
      if (/\b(?:ds|data\s*structures?)\b/i.test(text) || text.includes('ds-using-c')) return 'Data Structures using C';
      if (/\b(?:comp|coam|organization|microprocessor)\b/i.test(text) || text.includes('comp-assignment')) return 'Computer Organization and Microprocessor';
      if (/\b(?:dm|discrete|math(?:ematics)?)\b/i.test(text)) return 'Discrete Mathematics';
      if (/\b(?:evs|environmental)\b/i.test(text)) return 'Environmental Science';
      if (/\b(?:logic|switching)\b/i.test(text)) return 'Logic and Switching Theory';

      const courses = state.learning?.courses || state.attendance?.subjects || [];
      // 2. Check if a course name appears in text
      for (const c of courses) {
        const name = (c.name || c.subject || '').trim();
        if (!name) continue;
        if (text.includes(name.toLowerCase())) return name;
      }

      // 3. Exact course code match
      if (a.courseCode) {
        const code = a.courseCode.trim().toLowerCase();
        const found = courses.find(c => (c.code || '').toLowerCase() === code);
        if (found && (found.name || found.subject)) return found.name || found.subject;
      }

      // 4. Exact subject ID match (NEVER classroomId!)
      if (a.subjectId != null) {
        const found = courses.find(c => c.id === a.subjectId || c.subjectId === a.subjectId);
        if (found && (found.name || found.subject)) return found.name || found.subject;
      }

      if (a.course && typeof a.course === 'string' && a.course.trim() && !/logic and switching/i.test(a.course)) {
        return a.course.trim();
      }

      return a.courseCode || '';
    }
    window.resolveAssignmentCourse = resolveAssignmentCourse;

    function openAssignmentDetail(isSubmitted, index) {
      const list = isSubmitted ? (state._assignmentsList?.submitted || []) : (state._assignmentsList?.active || []);
      const a = list[index];
      if (!a) return;
      state._currentAssignment = a;

      const listView = $('asm-list-view');
      const detailView = $('asm-detail-view');
      if (listView) listView.style.display = 'none';
      if (detailView) detailView.style.display = 'block';

      // Populate Image 3 detail view fields
      const stBadge = $('asm-detail-status');
      if (stBadge) {
        stBadge.className = isSubmitted ? 'asm-tag-submitted' : 'asm-tag-active';
        stBadge.textContent = isSubmitted ? 'Submitted' : 'Active';
      }
      const titleEl = $('asm-detail-title');
      if (titleEl) titleEl.textContent = a.title || 'Assignment';
      const courseEl = $('asm-detail-course');
      const courseName = resolveAssignmentCourse(a);
      if (courseEl) {
        courseEl.textContent = courseName || a.courseCode || '';
        courseEl.style.display = (courseName || a.courseCode) ? 'block' : 'none';
      }

      const opensEl = $('asm-detail-opens');
      const dueEl = $('asm-detail-due');
      const marksEl = $('asm-detail-marks');

      if (opensEl) opensEl.textContent = a.startDate ? lmDate(a.startDate) : (a.date ? lmDate(a.date) : '15 Sept 2026, 12:00 am');
      if (dueEl) dueEl.textContent = a.dueDate ? lmDate(a.dueDate) : (a.submittedAt ? lmDate(a.submittedAt) : '30 Sept 2026, 12:00 am');
      if (marksEl) {
        const m = a.maxMarks != null ? a.maxMarks : (a.marks != null ? a.marks : 5);
        marksEl.textContent = `${m} marks`;
      }

      // Submission vs To-do section
      const subSection = $('asm-submission-section');
      const todoSection = $('asm-todo-section');
      if (isSubmitted) {
        if (subSection) subSection.style.display = 'block';
        if (todoSection) todoSection.style.display = 'none';
        const subName = $('asm-sub-file-name');
        const subDate = $('asm-sub-file-date');
        if (subName) subName.textContent = a.fileName || 'Submitted file';
        if (subDate) subDate.textContent = a.submittedAt ? `On ${lmDate(a.submittedAt)}` : (a.date ? `On ${lmDate(a.date)}` : 'Verified on CampX');
      } else {
        if (subSection) subSection.style.display = 'none';
        if (todoSection) todoSection.style.display = 'block';
      }
    }
    window.openAssignmentDetail = openAssignmentDetail;

    function closeAssignmentDetail() {
      const listView = $('asm-list-view');
      const detailView = $('asm-detail-view');
      if (detailView) detailView.style.display = 'none';
      if (listView) listView.style.display = 'block';
    }
    window.closeAssignmentDetail = closeAssignmentDetail;

    async function openCurrentSubmissionFile() {
      const a = state._currentAssignment;
      if (!a) return;
      let subUrl = a.subUrl || '';
      let subKey = a.subKey || null;
      let subName = a.subName || a.fileName || 'submission.pdf';

      // If list payload didn't include the student's uploaded file URL/key, fetch detail from CampX
      if (!subUrl && !subKey && a.id != null) {
        try {
          const det = await api(`/api/learning?action=detail&id=${encodeURIComponent(a.id)}`);
          const d = det?.data?.data || det?.data || {};
          const sr = d.studentAssignmentSubmission || d.submission || d.submissionFile || null;
          const sf = sr?.file || sr?.submissionFile || (Array.isArray(sr?.files) ? sr.files[0] : null) || sr?.resource || d.file || null;
          subUrl = sf?.url || sr?.fileUrl || sr?.url || d.submissionUrl || '';
          subKey = sf?.key || sr?.fileKey || sr?.key || d.fileKey || null;
          subName = sf?.originalFileName || sf?.name || sr?.fileName || subName;
        } catch (_) { }
      }

      if (!subUrl && !subKey) {
        toast('Your submitted PDF link is unavailable on CampX.', true);
        return;
      }
      viewSubmissionPdf(subUrl, subKey, subName);
    }
    window.openCurrentSubmissionFile = openCurrentSubmissionFile;

    async function openAssignmentQuestionPaper() {
      const a = state._currentAssignment;
      if (!a) return;
      let qpUrl = a.qpUrl || '';
      let qpKey = a.qpKey || null;
      let qpName = a.qpName || `${a.title || 'Assignment'} - Question Paper.pdf`;

      if (!qpUrl && !qpKey && a.id != null) {
        try {
          const det = await api(`/api/learning?action=detail&id=${encodeURIComponent(a.id)}`);
          const d = det?.data?.data || det?.data || {};
          const meta = d.assignment || {};
          const qf = meta.file || meta.resource || meta.attachment || d.questionPaper || null;
          qpUrl = qf?.url || meta.attachmentUrl || d.questionPaperUrl || '';
          qpKey = qf?.key || meta.fileKey || d.questionPaperKey || null;
          qpName = qf?.originalFileName || qf?.name || qpName;
        } catch (_) { }
      }

      if (qpUrl || qpKey) {
        viewSubmissionPdf(qpUrl, qpKey, qpName);
      } else {
        toast('No question paper file attached by faculty for this assignment', false);
      }
    }
    window.openAssignmentQuestionPaper = openAssignmentQuestionPaper;

    function renderAssignmentsView() {
      const json = state.learning || {};
      const pool = [
        ...(json.assignments || []),
        ...(json.assessments || []),
        ...(json.completed || [])
      ];

      const map = new Map();
      for (const a of pool) {
        if (a && a.id != null) {
          if (!map.has(a.id) || (a.isSubmitted && !map.get(a.id).isSubmitted)) {
            map.set(a.id, a);
          }
        }
      }
      const unique = [...map.values()];
      const isSub = (a) => Boolean(
        a.isSubmitted ||
        a.phase === 'completed' ||
        a.submittedAt ||
        a.score != null ||
        a.marks != null ||
        (a.status && /submitted|completed/i.test(a.status))
      );

      const active = unique.filter(a => !isSub(a));
      const submitted = unique.filter(isSub);

      state._assignmentsList = { active, submitted };

      const actList = $('lm-assignments');
      const actEmpty = $('lm-assignments-empty');
      if (actList) {
        if (!active.length) {
          actList.innerHTML = '';
          if (actEmpty) actEmpty.style.display = 'block';
        } else {
          if (actEmpty) actEmpty.style.display = 'none';
          actList.innerHTML = active.map((a, i) => {
            const courseName = resolveAssignmentCourse(a);
            const sub = [courseName || a.courseCode, a.maxMarks ? `${a.maxMarks} marks` : ''].filter(Boolean).join(' · ');
            return `
          <div class="asm-card" onclick="openAssignmentDetail(false, ${i})">
            <div class="asm-card-tags">
              <span class="asm-tag-type">Assignment</span>
              <span class="asm-tag-active">Active</span>
            </div>
            <h3 class="asm-card-title">${escapeHtml(a.title)}</h3>
            <p class="asm-card-sub">${escapeHtml(sub || 'Course assignment')}</p>
          </div>`;
          }).join('');
        }
      }

      const subList = $('lm-submitted-list');
      const subEmpty = $('lm-submitted-empty');
      if (subList) {
        if (!submitted.length) {
          subList.innerHTML = '';
          if (subEmpty) subEmpty.style.display = 'block';
        } else {
          if (subEmpty) subEmpty.style.display = 'none';
          subList.innerHTML = submitted.map((a, i) => {
            const courseName = resolveAssignmentCourse(a);
            const marksStr = a.maxMarks ? `${a.maxMarks} marks` : (a.marks != null ? `${a.marks} marks` : '5 marks');
            const sub = [courseName || a.courseCode, marksStr].filter(Boolean).join(' · ');
            return `
          <div class="asm-card" onclick="openAssignmentDetail(true, ${i})">
            <div class="asm-card-tags">
              <span class="asm-tag-type">Assignment</span>
              <span class="asm-tag-submitted">Submitted</span>
            </div>
            <h3 class="asm-card-title">${escapeHtml(a.title)}</h3>
            <p class="asm-card-sub">${escapeHtml(sub || 'Completed assignment')}</p>
          </div>`;
          }).join('');
        }
      }

      // Ensure legacy assessments panel remains permanently hidden to prevent duplicate lists below
      const dupPanel = $('lm-assessments-panel');
      if (dupPanel) dupPanel.style.display = 'none';
    }
    window.renderAssignmentsView = renderAssignmentsView;

    function openAssessmentsModal() {
      switchView('view-assignments');
    }
    window.openAssessmentsModal = openAssessmentsModal;

    function switchAssessmentsTab(tab) {
      switchAssignmentsViewTab(tab);
    }
    window.switchAssessmentsTab = switchAssessmentsTab;

    function renderAssessmentsModal() {
      const json = state.learning || {};
      const pool = [
        ...(json.assignments || []),
        ...(json.assessments || []),
        ...(json.completed || [])
      ];

      const map = new Map();
      for (const a of pool) {
        if (a && a.id != null) {
          if (!map.has(a.id) || (a.isSubmitted && !map.get(a.id).isSubmitted)) {
            map.set(a.id, a);
          }
        }
      }
      const unique = [...map.values()];
      const isSub = (a) => Boolean(
        a.isSubmitted ||
        a.phase === 'completed' ||
        a.submittedAt ||
        a.score != null ||
        a.marks != null ||
        (a.status && /submitted|completed/i.test(a.status))
      );

      const submitted = unique.filter(isSub);
      const active = unique.filter(a => !isSub(a));

      const actList = $('assessments-active-list');
      const subList = $('assessments-submitted-list');

      if (actList) {
        if (!active.length) {
          actList.innerHTML = '<div class="empty-state"><i class="fa-regular fa-folder-open"></i>No active assignments right now</div>';
        } else {
          actList.innerHTML = active.map((a, i) => lmAssignmentRow(a, i)).join('');
        }
      }

      if (subList) {
        if (!submitted.length) {
          subList.innerHTML = '<div class="empty-state"><i class="fa-regular fa-clipboard"></i>No submitted assignments yet</div>';
        } else {
          subList.innerHTML = submitted.map((a, i) => {
            a.isSubmitted = true;
            return lmAssignmentRow(a, 1000 + i);
          }).join('');
        }
      }
    }


    $('submit-skolo-password')?.addEventListener('click', async () => {
      const pass = $('skolo-custom-password').value.trim();
      if (!pass) return toast('Enter your Skolo password', true);
      closeModals();
      const roll = state.profile?.roll;
      if ($('marks-fetch-prompt')) $('marks-fetch-prompt').style.display = 'none';
      $('sem-results-loading').style.display = 'block';
      try {
        const res = await fetch('/api/sem-results', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: roll, password: pass })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed');
        state.lastResults = json.data || [];
        renderSemesterResults(state.lastResults);
      } catch (err) {
        toast(err.message, true);
      } finally {
        $('sem-results-loading').style.display = 'none';
        if ($('marks-fetch-prompt')) $('marks-fetch-prompt').style.display = 'block';
      }
    });

    function renderSemesterResults(results) {
      const cont = $('sem-results-container');
      const loading = $('sem-results-loading');
      if (loading) loading.style.display = 'none';
      const prompt = $('marks-fetch-prompt');
      if (prompt) prompt.style.display = 'none';
      if (!results.length) { cont.innerHTML = '<div class="empty-state"><i class="fa-regular fa-folder-open"></i>No results published yet</div>'; return; }
      cont.innerHTML = results.map(r => {
        const status = String(r.status || 'Pass').toLowerCase();
        return `
    <div class="sem-card glass">
      <div class="sem-card-head">
        <h4>${escapeHtml(r.semester)}</h4>
        <div style="display:flex;gap:8px;align-items:center">
          <span class="sub">SGPA <b>${escapeHtml(r.sgpa)}</b></span>
          <span class="sem-badge ${status === 'fail' ? 'fail' : 'pass'}">${status.toUpperCase()}</span>
        </div>
      </div>
      <div class="sem-table-wrap">
        <table class="sem-table">
          <thead>
            <tr><th>Subject</th><th>Grade</th><th>Credits</th><th>Result</th></tr>
          </thead>
          <tbody>
            ${(r.subjects || []).map(s => `
              <tr>
                <td>${escapeHtml(s.name)} ${s.code !== 'N/A' ? `<small class="sub" style="display:block;font-size:0.72rem;color:var(--text-faint)">${escapeHtml(s.code)}</small>` : ''}</td>
                <td><span class="grade-chip ${String(s.result).toLowerCase().includes('fail') ? 'fail' : 'pass'}">${escapeHtml(s.grade)}</span></td>
                <td>${s.credits}</td>
                <td><span class="bm-chip ${String(s.result).toLowerCase().includes('fail') ? 'bad' : 'good'}" style="font-size:0.7rem;padding:2px 7px">${escapeHtml(s.result)}</span></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
      }).join('');
    }

    // ---------- Bunk meter (clear, tap-friendly) ----------
    function bunkStatus(pct) {
      if (pct >= 75) return ['SAFE', 'good'];
      if (pct >= 65) return ['AT RISK', 'warn'];
      return ['DANGER', 'bad'];
    }

    function initBunkMeter() {
      renderBunkMeter();
      if (!$('whatif-btn')?._bound) {
        const btn = $('whatif-btn');
        if (btn) {
          btn._bound = true;
          btn.addEventListener('click', simulateWhatIf);
          $('whatif-classes-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') simulateWhatIf(); });
          $('whatif-days-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') simulateWhatIf(); });
          $('condonation-toggle')?.addEventListener('change', simulateWhatIf);
        }
      }
    }

    let _bmIdx = 0;

    function renderBunkMeter() {
      const st = state.attendance;
      const content = $('bunk-content'), empty = $('bunk-empty');
      if (!st?.overall || !st.subjects?.length) {
        if (content) content.style.display = 'none';
        if (empty) empty.style.display = '';
        return;
      }
      if (content) content.style.display = '';
      if (empty) empty.style.display = 'none';

      const o = st.overall;
      const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
      set('bm-current', fmtPct(o.percentage) + '%');
      const [lbl, cls] = bunkStatus(o.percentage);
      const chip = $('bm-status');
      if (chip) { chip.textContent = lbl; chip.className = 'bm-chip ' + cls; }
      const skip = Math.max(0, Math.floor((o.attended - 0.75 * o.held) / 0.75));
      const need = totalNeed(o.held, o.attended, 0.75);
      set('bm-skip', skip);
      set('bm-need', need);

      if (_bmIdx >= st.subjects.length) _bmIdx = 0;
      const wrap = $('bm-subjects');
      if (wrap) {
        wrap.innerHTML = st.subjects.map((s, i) => {
          const pct = s.held > 0 ? (s.attended / s.held) * 100 : 0;
          const [, c] = bunkStatus(pct);
          const col = c === 'good' ? 'success' : c === 'warn' ? 'warn' : 'danger';
          const sk = Math.max(0, Math.floor((s.attended - 0.75 * s.held) / 0.75));
          return `<div class="bm-row">
        <div class="bm-row-top"><strong>${escapeHtml(s.subject || 'Subject')}</strong><b style="color:var(--${col})">${fmtPct(pct)}%</b></div>
        <div class="bm-bar"><div class="bm-bar-fill ${c}" style="width:${Math.min(100, pct)}%"></div></div>
        <div class="bm-row-sub"><span>${s.attended}/${s.held} attended</span><span>${sk > 0 ? 'can skip ' + sk : 'at the line'}</span></div>
      </div>`;
        }).join('');
      }
    }

    // What-If Calculator — same semantics as the original app:
    // Classes input takes priority; otherwise Days Ã— 6. Medical condonation lowers
    // the target to 65%. Warns with the exact number of classes needed to recover.
    function simulateWhatIf() {
      const o = state.attendance?.overall;
      if (!o) return;
      const resEl = $('whatif-result');
      if (!resEl) return;

      const classesInput = parseInt($('whatif-classes-input')?.value || '0') || 0;
      const daysInput = parseInt($('whatif-days-input')?.value || '0') || 0;

      let classesToBunk = 0;
      if (classesInput > 0) classesToBunk = classesInput;
      else if (daysInput > 0) classesToBunk = daysInput * 6; // assume 6 classes per day

      if (classesToBunk <= 0) { resEl.style.display = 'none'; return; }

      const isMedical = $('condonation-toggle')?.checked || false;
      const targetPerc = isMedical ? 65 : 75;

      const newHeld = o.held + classesToBunk;
      const percentageAfterBunking = (o.attended / newHeld) * 100;

      resEl.style.display = 'block';
      if (percentageAfterBunking >= targetPerc) {
        resEl.innerHTML = `✅ You can bunk! Overall will drop to <strong style="color:var(--success)">${percentageAfterBunking.toFixed(2)}%</strong>`;
        resEl.style.borderColor = 'var(--success)';
      } else {
        const requiredToRecover = Math.max(0, Math.ceil((targetPerc / 100 * newHeld - o.attended) / (1 - targetPerc / 100)));
        resEl.innerHTML = `âš ï¸ Too risky. Overall will drop to <strong style="color:var(--danger)">${percentageAfterBunking.toFixed(2)}%</strong>.<br/>You would need to attend <strong>${requiredToRecover}</strong> classes to recover.`;
        resEl.style.borderColor = 'var(--danger)';
      }
    }

    function totalNeed(held, attended, req) {
      // Closed-form: min n such that (attended + n) / (held + n) >= req.
      // (The old while-loop spun forever when attended was 0 — froze the tab.)
      if (!held || held <= 0) return 0;
      if (attended / held >= req) return 0;
      const need = Math.ceil((req * held - attended) / (1 - req));
      return Math.max(0, need);
    }

    // ---------- CGPA/SGPA calculator ----------
    const GPA_GRADES = ['O(10)', 'A+(9)', 'A(8)', 'B+(7)', 'B(6)', 'C(5)', 'P(4)', 'F(0)'];
    const GPA_POINTS = { 'O(10)': 10, 'A+(9)': 9, 'A(8)': 8, 'B+(7)': 7, 'B(6)': 6, 'C(5)': 5, 'P(4)': 4, 'F(0)': 0 };

    function gpaLoad() {
      try { return JSON.parse(localStorage.getItem('campx_gpa') || '{}'); } catch { return {}; }
    }
    function gpaSave(data) {
      try { localStorage.setItem('campx_gpa', JSON.stringify(data)); } catch { /* ignore */ }
    }

    function initGPA() {
      if (!$('gpa-seg') || $('gpa-seg')._bound) return;
      $('gpa-seg')._bound = true;
      $('gpa-seg').querySelectorAll('.seg-btn').forEach(btn =>
        btn.addEventListener('click', () => {
          $('gpa-seg').querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b === btn));
          const mode = btn.dataset.mode;
          $('gpa-sgpa-panel').style.display = mode === 'sgpa' ? '' : 'none';
          $('gpa-cgpa-panel').style.display = mode === 'cgpa' ? '' : 'none';
        }));
      const saved = gpaLoad();
      if (!$('gpa-course-list').children.length) {
        (saved.courses && saved.courses.length ? saved.courses : [{}, {}, {}, {}])
          .forEach(c => addGPACourseRow(c.subject, c.credits, c.grade));
      }
      if (!$('gpa-sem-list').children.length) {
        (saved.sems && saved.sems.length ? saved.sems : [{}, {}])
          .forEach(s => addGPASemRow(s.name, s.sgpa, s.credits));
      }
    }

    function addGPACourseRow(subject = '', credits = '', grade = '') {
      const list = $('gpa-course-list');
      if (!list) return;
      const row = document.createElement('div');
      row.className = 'gpa-course-row';
      row.innerHTML = `
    <input placeholder="Subject" value="${escapeHtml(subject)}" class="gpa-sub">
    <input placeholder="Credits" type="number" min="0" max="10" value="${escapeHtml(credits)}" class="gpa-credits">
    <select class="gpa-grade">
      ${GPA_GRADES.map(g => `<option ${g === grade ? 'selected' : ''}>${g}</option>`).join('')}
    </select>
    <button type="button" class="icon-btn" onclick="this.parentElement.remove(); calcGPA(); gpaPersist()"><i class="fa-solid fa-xmark"></i></button>`;
      list.appendChild(row);
      row.querySelectorAll('input, select').forEach(el => el.addEventListener('input', () => { calcGPA(); gpaPersist(); }));
      calcGPA();
    }
    window.addGPACourseRow = addGPACourseRow;

    function addGPASemRow(name = '', sgpa = '', credits = '') {
      const list = $('gpa-sem-list');
      if (!list) return;
      const row = document.createElement('div');
      row.className = 'gpa-course-row';
      row.innerHTML = `
    <input placeholder="Semester (e.g. Sem 1)" value="${escapeHtml(name)}" class="gpa-sub">
    <input placeholder="SGPA" type="number" min="0" max="10" step="0.01" value="${escapeHtml(sgpa)}" class="gpa-sgpa">
    <input placeholder="Credits" type="number" min="0" max="60" value="${escapeHtml(credits)}" class="gpa-credits">
    <button type="button" class="icon-btn" onclick="this.parentElement.remove(); calcCGPA(); gpaPersist()"><i class="fa-solid fa-xmark"></i></button>`;
      list.appendChild(row);
      row.querySelectorAll('input').forEach(el => el.addEventListener('input', () => { calcCGPA(); gpaPersist(); }));
      calcCGPA();
    }
    window.addGPASemRow = addGPASemRow;

    function calcGPA() {
      const rows = document.querySelectorAll('#gpa-course-list .gpa-course-row');
      let points = 0, credits = 0, counted = 0;
      rows.forEach(r => {
        const c = parseFloat(r.querySelector('.gpa-credits').value) || 0;
        if (c <= 0) return;
        const g = GPA_POINTS[r.querySelector('.gpa-grade').value] ?? 0;
        points += c * g; credits += c; counted++;
      });
      const val = credits > 0 ? (points / credits).toFixed(2) : '—';
      const el = $('gpa-value'); if (el) el.textContent = val;
      const sub = $('gpa-sub'); if (sub) sub.textContent = credits > 0 ? `Based on ${counted} course(s), ${credits} credits` : 'Enter credits & grades';
    }

    function calcCGPA() {
      const rows = document.querySelectorAll('#gpa-sem-list .gpa-course-row');
      let weighted = 0, credits = 0, counted = 0;
      rows.forEach(r => {
        const sg = parseFloat(r.querySelector('.gpa-sgpa').value);
        const c = parseFloat(r.querySelector('.gpa-credits').value) || 0;
        if (!(sg >= 0 && sg <= 10) || c <= 0) return;
        weighted += sg * c; credits += c; counted++;
      });
      const val = credits > 0 ? (weighted / credits).toFixed(2) : '—';
      const el = $('cgpa-value'); if (el) el.textContent = val;
      const sub = $('cgpa-sub'); if (sub) sub.textContent = credits > 0 ? `Cumulative of ${counted} semester(s), ${credits} credits` : 'Enter SGPA & credits';
    }

    function gpaPersist() {
      const courses = [...document.querySelectorAll('#gpa-course-list .gpa-course-row')].map(r => ({
        subject: r.querySelector('.gpa-sub').value,
        credits: r.querySelector('.gpa-credits').value,
        grade: r.querySelector('.gpa-grade').value
      })).filter(c => c.subject || c.credits);
      const sems = [...document.querySelectorAll('#gpa-sem-list .gpa-course-row')].map(r => ({
        name: r.querySelector('.gpa-sub').value,
        sgpa: r.querySelector('.gpa-sgpa').value,
        credits: r.querySelector('.gpa-credits').value
      })).filter(s => s.sgpa || s.credits);
      gpaSave({ courses, sems });
    }

    // ---------- Announcements ----------
    async function loadAnnouncements() {
      try {
        const supabase = await supabaseClient();
        const { data, error } = await supabase
          .from('announcements')
          .select('*')
          .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
          .order('created_at', { ascending: false })
          .limit(1);
        if (error || !data?.length) return;
        const a = data[0];
        if (localStorage.getItem('campx_ann_dismissed') === a.id) return;
        $('announcement-title').textContent = a.title;
        $('announcement-message').textContent = a.message;
        $('global-announcement').style.display = 'block';
        $('close-announcement').onclick = () => {
          $('global-announcement').style.display = 'none';
          localStorage.setItem('campx_ann_dismissed', a.id);
        };
      } catch { /* ignore */ }
    }

    // ---------- Events & init ----------
    async function refreshAllData(btnEl) {
      const icon = btnEl?.querySelector('i');
      icon?.classList.add('fa-spin');
      try {
        await Promise.allSettled([
          loadAttendance(true),
          loadTimetable(true),
          loadHomeTimetable(),
          loadAnnouncements(),
          state.learning ? loadLearning(true) : Promise.resolve()
        ]);
        toast('Data refreshed');
      } finally {
        setTimeout(() => icon?.classList.remove('fa-spin'), 450);
      }
    }
    $('refresh-btn')?.addEventListener('click', (e) => refreshAllData(e.currentTarget));
    $('desktop-refresh-btn')?.addEventListener('click', (e) => refreshAllData(e.currentTarget));

    // ---------- Mobile Keyboard-Friendly Viewport & Auto-Scroll ----------
    (function setupMobileKeyboardSupport() {
      const isEditable = (el) => el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !['checkbox', 'radio', 'button', 'submit', 'file'].includes(el.type);
      let kbTimer = null;

      const scrollFocusedIntoView = (el) => {
        if (!isEditable(el)) return;
        clearTimeout(kbTimer);
        kbTimer = setTimeout(() => {
          try {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } catch (_) {}
        }, 220);
      };

      document.addEventListener('focusin', (e) => {
        if (!isEditable(e.target)) return;
        if (window.innerWidth <= 900) {
          document.body.classList.add('keyboard-open');
          scrollFocusedIntoView(e.target);
        }
      });

      document.addEventListener('focusout', () => {
        setTimeout(() => {
          if (!isEditable(document.activeElement)) {
            document.body.classList.remove('keyboard-open');
          }
        }, 120);
      });

      if (window.visualViewport) {
        let baseH = window.innerHeight;
        window.visualViewport.addEventListener('resize', () => {
          if (window.innerWidth > 900) {
            document.body.classList.remove('keyboard-open');
            return;
          }
          if (window.innerHeight > baseH) baseH = window.innerHeight;
          const kbVisible = window.visualViewport.height < baseH * 0.78;
          document.body.classList.toggle('keyboard-open', kbVisible);
          if (kbVisible && isEditable(document.activeElement)) {
            scrollFocusedIntoView(document.activeElement);
          }
        });
      }
    })();

    // ---------- Touch Gestures: Pull-to-Refresh, Tab Swipe, Modal Swipe-Down ----------
    (function setupTouchGestures() {
      const TAB_ORDER = ['view-home', 'view-timetable', 'view-attendance', 'view-results', 'view-more'];
      let sx = 0, sy = 0, st = 0, pullEligible = false, ptrFired = false;

      const ptrPill = document.createElement('div');
      ptrPill.className = 'ptr-pill';
      ptrPill.innerHTML = '<i class="fa-solid fa-rotate"></i><span>Pull to refresh</span>';
      document.body.appendChild(ptrPill);

      const hasModalOpen = () =>
        Array.from(document.querySelectorAll('.modal, .cal-modal-overlay')).some(m => m.style.display === 'flex' || m.style.display === 'block');

      document.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        sx = t.clientX;
        sy = t.clientY;
        st = Date.now();
        ptrFired = false;
        const tag = e.target?.tagName;
        const inScroller = Boolean(e.target?.closest?.('.date-slider, table, .cal-grid, .hp-calendar-grid, input, select, textarea'));
        pullEligible = !inScroller && !hasModalOpen() && window.scrollY <= 2 && $('dashboard-screen')?.classList.contains('active');
      }, { passive: true });

      document.addEventListener('touchmove', (e) => {
        if (!pullEligible || e.touches.length !== 1) return;
        const dy = e.touches[0].clientY - sy;
        const dx = Math.abs(e.touches[0].clientX - sx);
        if (dy > 24 && dx < 45) {
          const offset = Math.min(20, (dy - 24) * 0.45);
          ptrPill.style.transform = `translate(-50%, ${offset}px)`;
          ptrPill.classList.add('visible');
          ptrPill.querySelector('span').textContent = dy > 82 ? 'Release to refresh' : 'Pull to refresh';
          ptrFired = dy > 82;
        } else if (dy <= 10) {
          ptrPill.classList.remove('visible');
          ptrPill.style.transform = 'translate(-50%, -70px)';
          ptrFired = false;
        }
      }, { passive: true });

      document.addEventListener('touchend', (e) => {
        if (ptrPill.classList.contains('visible')) {
          ptrPill.classList.remove('visible');
          ptrPill.style.transform = 'translate(-50%, -70px)';
          if (ptrFired) {
            refreshAllData($('refresh-btn') || $('desktop-refresh-btn'));
            pullEligible = false;
            ptrFired = false;
            return;
          }
        }
        pullEligible = false;
        ptrFired = false;

        if (!e.changedTouches?.length) return;
        const dt = Date.now() - st;
        if (dt > 550) return;
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;

        // Swipe down on open modal to close
        if (hasModalOpen()) {
          if (dy > 85 && Math.abs(dx) < 50 && !e.target?.closest?.('table, .modal-body, .pdf-canvas-wrap')) {
            closeModals();
            if (typeof closeCalModal === 'function') closeCalModal();
          }
          return;
        }

        // Horizontal swipe across main bottom tabs
        if (!$('dashboard-screen')?.classList.contains('active')) return;
        if (e.target?.closest?.('.date-slider, table, .cal-grid, .hp-calendar-grid, input, select, textarea, .hp-tri-toggle')) return;
        if (Math.abs(dx) > 78 && Math.abs(dy) < 44) {
          const activeId = document.querySelector('.view.active')?.id;
          const idx = TAB_ORDER.indexOf(activeId);
          if (idx >= 0) {
            const nextIdx = dx < 0 ? Math.min(TAB_ORDER.length - 1, idx + 1) : Math.max(0, idx - 1);
            if (nextIdx !== idx) switchView(TAB_ORDER[nextIdx]);
          }
        }
      }, { passive: true });
    })();

    $('logout-btn')?.addEventListener('click', logout);

    $('booster-classes')?.addEventListener('input', updateBooster);
    $('booster-days')?.addEventListener('input', updateBooster);
    $('booster-target')?.addEventListener('input', updateBoosterTarget);

    // Maintenance easter egg: tap the helmet — it grows, then BLASTS apart ðŸŽ‰
    // Pop threshold is random (3â€“16 taps) and never shown. On pop, an animated
    // speech-bubble quote appears near the helmet.
    let _maintTaps = 0;
    let _maintBlast = false;
    let _maintPopAt = 3 + Math.floor(Math.random() * 14); // 3â€“16 taps, random
    const MAINT_LINES = [
      'We\'re polishing everything to a mirror shine âœ¨',
      'Almost there — building something great for you ðŸš€',
      'Your patience is legendary. Keep going! ðŸ…',
      'Counting backwards from 3â€¦ 2â€¦ 1â€¦ still here ðŸ˜Œ',
      'Giving the servers a little coffee break â˜•',
      'Tuning the gears so everything runs buttery smooth âš™ï¸'
    ];
    $('maint-ico')?.addEventListener('click', () => {
      const el = $('maint-ico');
      if (!el || _maintBlast) return;
      // restart spin
      el.classList.remove('spin');
      void el.offsetWidth;
      el.classList.add('spin');
      // grow a bit per tap (cap at ~2.3x so 16 taps never goes crazy)
      _maintTaps++;
      const scale = Math.min(1 + (_maintTaps * 0.15), 2.3);
      el.style.transform = `translate(-50%, -50%) scale(${scale})`;
      if (_maintTaps >= _maintPopAt) {
        _maintBlast = true;
        el.classList.add('blast');
        el.classList.add('party');
        // animated speech-bubble quote (removes any previous one first)
        document.querySelectorAll('.maint-quote').forEach(q => q.remove());
        const line = MAINT_LINES[Math.floor(Math.random() * MAINT_LINES.length)];
        const quote = document.createElement('div');
        quote.className = 'maint-quote';
        quote.textContent = line;
        $('maintenance-overlay')?.appendChild(quote);
        setTimeout(() => quote.remove(), 4200);
        toast('ðŸ’¥ ' + line);
        const sc = $('maint-scene');
        if (sc) {
          for (let i = 0; i < 14; i++) {
            const p = document.createElement('span');
            p.className = 'maint-blast';
            p.textContent = ['âœ¦', 'âœ§', 'ðŸ”§', 'âš™ï¸', 'â–', '·'][i % 6];
            p.style.setProperty('--ang', (i * 360 / 14) + 'deg');
            p.style.left = '50%';
            p.style.top = '50%';
            sc.appendChild(p);
            setTimeout(() => p.remove(), 1400);
          }
        }
        setTimeout(() => {
          el.classList.remove('blast', 'spin', 'party');
          el.style.transform = '';
          _maintTaps = 0;
          _maintBlast = false;
          _maintPopAt = 3 + Math.floor(Math.random() * 14); // randomize for next round
        }, 1500);
      }
    });

    document.querySelectorAll('#attendance-seg .seg-btn').forEach(b => {
      b.addEventListener('click', () => switchAttendanceSeg(b.dataset.seg));
    });

    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModals(); });

    // Boot
    applyTheme(state.currentTheme);
    try { updateFestiveSeason(); } catch (_) {}
    (async () => {
      const configPromise = loadAppConfig();
      // Physically logged out → stay on login (prefilled), never auto-restore
      if (localStorage.getItem('campx_signed_out') === '1') {
        await configPromise;
        showScreen('login-screen');
        return;
      }
      // Instant restore: saved session → dashboard first, refresh token quietly, re-sync if token changed or data missing
      if (state.token && state.profile) {
        const prevToken = state.token;
        bootDashboard();
        if (loadCreds()) {
          silentRelogin().then(ok => {
            if (ok && (state.token !== prevToken || !state.attendance)) {
              Promise.allSettled([loadAttendance(true), loadHomeTimetable(), loadTimetable(true), loadLearning(true)]);
            } else if (ok) {
              rerenderTimetables();
            }
          }).catch(() => {});
        }
        return;
      }
      const c = loadCreds();
      if (c) {
        const ok = await silentRelogin();
        if (ok && state.token) { bootDashboard(); return; }
      }
      const st = sessionStorage.getItem('campx_token');
      if (st) {
        state.token = st;
        state.cookieString = sessionStorage.getItem('campx_cookie') || null;
        state.profile = JSON.parse(sessionStorage.getItem('campx_profile') || 'null');
        bootDashboard();
      } else {
        showScreen('login-screen');
      }
    })();

    // ==================== PROGRESSIVE WEB APP (PWA) ====================
    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
          console.warn('[PWA] Service worker registration error:', err);
        });
      });
    }

    let _pwaDeferredPrompt = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      _pwaDeferredPrompt = e;
      const pwaBtn = $('btn-pwa-install');
      if (pwaBtn) pwaBtn.style.display = 'block';
    });

    window.addEventListener('appinstalled', () => {
      _pwaDeferredPrompt = null;
      const pwaBtn = $('btn-pwa-install');
      if (pwaBtn) {
        pwaBtn.innerHTML = '<i class="fa-solid fa-circle-check" style="color:#22c55e"></i> Running as PWA App';
        pwaBtn.onclick = null;
      }
      toast('MVSR Sync installed to your home screen! 🎉', false);
    });

    function installPwaApp() {
      if (_pwaDeferredPrompt) {
        _pwaDeferredPrompt.prompt();
        _pwaDeferredPrompt.userChoice.then((choice) => {
          if (choice.outcome === 'accepted') {
            toast('Installing MVSR Sync...', false);
          }
          _pwaDeferredPrompt = null;
        });
      } else {
        const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
        if (isIos) {
          toast('To install on iPhone/iPad: tap the Share button in Safari, then tap "Add to Home Screen" 📲', false);
        } else {
          toast('To install: tap the 3 dots menu in your browser, then tap "Add to Home Screen" / "Install App" 📲', false);
        }
      }
    }
    window.installPwaApp = installPwaApp;

    try {
      if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) {
        window.addEventListener('DOMContentLoaded', () => {
          const pwaBtn = $('btn-pwa-install');
          if (pwaBtn) {
            pwaBtn.innerHTML = '<i class="fa-solid fa-circle-check" style="color:#22c55e"></i> Installed (Standalone)';
            pwaBtn.onclick = null;
          }
        });
      }
    } catch (_) { }


    // ==================== INTERNAL MARKS (CIE) ====================
    let _academicPerformanceData = null;
    let _internalMarksInflight = null;

    function openInternalAssessmentModal(courseIdxOrKey) {
      const m = $('internal-assessment-modal');
      if (!m) return;
      const nameEl = $('iam-subject-name');
      const codeEl = $('iam-subject-code');
      const bodyEl = $('iam-table-body');

      const courses = _academicPerformanceData?.courses || [];
      let course = null;
      if (typeof courseIdxOrKey === 'number' && courses[courseIdxOrKey]) {
        course = courses[courseIdxOrKey];
      } else {
        const k = String(courseIdxOrKey || '').trim();
        course = courses.find(c => (c.code || '').trim() === k || (c.name || '').trim() === k) || courses[0];
      }

      if (!course) return;

      if (nameEl) nameEl.textContent = course.name || 'Course Internal Assessments';
      if (codeEl) codeEl.textContent = course.code || '';

      const assessments = course.assessments || [];
      if (bodyEl) {
        if (!assessments.length) {
          bodyEl.innerHTML = `<tr><td colspan="3" style="text-align:center;padding:24px;color:var(--text-faint)">No individual assessment components published yet.</td></tr>`;
        } else {
          bodyEl.innerHTML = assessments.map(a => `
        <tr style="border-bottom:1px solid rgba(255,255,255,0.04)">
          <td style="padding:12px 8px;font-weight:600;color:#f3f4f6">${escapeHtml(a.type || 'Assessment')}</td>
          <td style="padding:12px 8px;color:var(--text-main)">${escapeHtml(a.assessment || 'Assessment 1')}</td>
          <td style="padding:12px 8px;text-align:right;font-weight:700;color:var(--accent)">${escapeHtml(a.marks || '—')}</td>
        </tr>
      `).join('');
        }
      }

      m.style.display = 'flex';
    }
    window.openInternalAssessmentModal = openInternalAssessmentModal;

    function closeInternalAssessmentModal() {
      const m = $('internal-assessment-modal');
      if (m) m.style.display = 'none';
    }
    window.closeInternalAssessmentModal = closeInternalAssessmentModal;

    function renderInternalMarksPayload(res, selectedSem) {
      const cont = $('internal-results-container');
      if (!cont) return;

      const subjects = res?.subjects || [];
      const perf = res?.academicPerformance || null;
      _academicPerformanceData = perf;

      const semNo = selectedSem ?? res?.semester ?? perf?.semester ?? state.profile?.semNo ?? 3;
      const availSems = Array.isArray(res?.availableSemesters) && res.availableSemesters.length
        ? res.availableSemesters
        : (Array.isArray(perf?.availableSemesters) && perf.availableSemesters.length
          ? perf.availableSemesters
          : Array.from({ length: Math.max(Number(semNo) || 3, Number(state.profile?.semNo) || 3) }, (_, i) => i + 1));

      const semSelectHtml = `
      <select id="internal-sem-select" class="select" onchange="loadInternalMarks(false, Number(this.value))" style="min-width:130px;padding:6px 10px;font-size:0.8rem">
        ${availSems.map(n => `<option value="${n}" ${Number(n) === Number(semNo) ? 'selected' : ''}>Semester ${n}</option>`).join('')}
      </select>`;

      const courses = (perf?.courses && perf.courses.length) ? perf.courses : subjects.map(s => ({
        code: s.code || '',
        name: s.subject || '',
        isLab: /\b(?:lab|practical|workshop)\b/i.test(s.subject || ''),
        cie1: s.sessional1,
        cie1Max: s.sessional1Max,
        cie2: s.sessional2,
        cie2Max: s.sessional2Max,
        total: s.total,
        totalMax: s.maxMarks,
        internals: '-',
        assessments: s.assessments || []
      }));
      if (!_academicPerformanceData) _academicPerformanceData = { courses };
      else if (!_academicPerformanceData.courses?.length) _academicPerformanceData.courses = courses;

      if (!courses.length) {
        cont.innerHTML = `
        <div class="panel glass" style="border:1px solid rgba(255,255,255,0.07);overflow:hidden">
          <div class="panel-head" style="padding:14px 16px;border-bottom:1px solid rgba(255,255,255,0.07);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div>
              <h3 style="font-size:0.95rem;color:#f3f4f6"><i class="fa-solid fa-clipboard-check" style="color:var(--accent);margin-right:6px"></i> Semester ${escapeHtml(String(semNo))} Internal Marks</h3>
              <small class="sub" style="font-size:0.72rem">Switch semester above to view previous CIE records</small>
            </div>
            ${semSelectHtml}
          </div>
          <div class="empty-state" style="padding:36px 16px">
            <i class="fa-solid fa-clipboard-list" style="font-size:2rem;color:var(--accent);margin-bottom:10px"></i>
            <h3>No Internal Marks Published Yet</h3>
            <p style="font-size:0.82rem;color:var(--text-dim);max-width:340px;margin:0 auto">
              Semester ${escapeHtml(String(semNo))} CIE / Sessional marks from CampX will appear here once published. Select another semester above to view past internal marks.
            </p>
          </div>
        </div>`;
        return;
      }

      const fmtPart = (val, max) => (val != null ? (max ? `${val}/${max}` : String(val)) : '—');
      const tableRows = courses.map((c, idx) => {
        const isLab = Boolean(c.isLab || /\b(?:lab|practical|workshop)\b/i.test(c.name || ''));
        const c1 = isLab ? '—' : fmtPart(c.cie1, c.cie1Max);
        const c2 = isLab ? '—' : fmtPart(c.cie2, c.cie2Max);
        const totVal = c.total != null ? c.total : (c.internals !== '-' ? c.internals : null);
        const totStr = totVal != null ? (c.totalMax ? `${totVal}/${c.totalMax}` : String(totVal)) : '—';

        return `
      <tr style="border-bottom:1px solid rgba(255,255,255,0.04)">
        <td style="padding:12px 8px;font-family:monospace;font-size:0.78rem;color:var(--text-faint)">${escapeHtml(c.code || '—')}</td>
        <td style="padding:12px 8px;font-weight:600;color:#f3f4f6">
          ${escapeHtml(c.name || 'Course')}
          ${isLab ? '<span class="lab-pill">LAB</span>' : ''}
        </td>
        <td style="padding:12px 8px;text-align:center;color:var(--text-main);font-variant-numeric:tabular-nums">${escapeHtml(c1)}</td>
        <td style="padding:12px 8px;text-align:center;color:var(--text-main);font-variant-numeric:tabular-nums">${escapeHtml(c2)}</td>
        <td style="padding:12px 8px;text-align:center;font-weight:700;color:var(--accent);font-variant-numeric:tabular-nums">${escapeHtml(totStr)}</td>
        <td style="padding:12px 8px;text-align:center">
          <button type="button" class="icon-btn" onclick="openInternalAssessmentModal(${idx})" title="View Quiz, Assignment &amp; Detailed Marks" style="width:30px;height:30px">
            <i class="fa-regular fa-eye" style="color:var(--accent)"></i>
          </button>
        </td>
      </tr>`;
      }).join('');

      cont.innerHTML = `
      <div class="panel glass" style="border:1px solid rgba(255,255,255,0.07);overflow:hidden">
        <div class="panel-head" style="padding:14px 16px;border-bottom:1px solid rgba(255,255,255,0.07);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div>
            <h3 style="font-size:0.95rem;color:#f3f4f6"><i class="fa-solid fa-clipboard-check" style="color:var(--accent);margin-right:6px"></i> Semester ${escapeHtml(String(semNo))} Internal Marks</h3>
            <small class="sub" style="font-size:0.72rem">Tap eye icon for Quiz, Assignment &amp; Lab breakdown</small>
          </div>
          ${semSelectHtml}
        </div>
        <div style="overflow-x:auto">
          <table class="res-table" style="width:100%;text-align:left;border-collapse:collapse;font-size:0.82rem">
            <thead>
              <tr style="border-bottom:1px solid rgba(255,255,255,0.07);color:var(--text-faint);font-size:0.72rem;text-transform:uppercase">
                <th style="padding:10px 8px">Code</th>
                <th style="padding:10px 8px">Subject</th>
                <th style="padding:10px 8px;text-align:center">CIE-1</th>
                <th style="padding:10px 8px;text-align:center">CIE-2</th>
                <th style="padding:10px 8px;text-align:center">Total</th>
                <th style="padding:10px 8px;text-align:center">Details</th>
              </tr>
            </thead>
            <tbody>
              ${tableRows}
            </tbody>
          </table>
        </div>
      </div>`;

      const theoryCourses = courses.filter(c => !c.isLab && (c.cie1 != null || c.total != null));
      if (theoryCourses.length > 0) {
        const avgC1 = theoryCourses.filter(c => c.cie1 != null);
        const avgC2 = theoryCourses.filter(c => c.cie2 != null);
        const avgTot = theoryCourses.filter(c => c.total != null);
        state.latestMarks = {
          sessional1: avgC1.length ? `${(avgC1.reduce((a, b) => a + Number(b.cie1), 0) / avgC1.length).toFixed(1)} avg` : '—',
          sessional2: avgC2.length ? `${(avgC2.reduce((a, b) => a + Number(b.cie2), 0) / avgC2.length).toFixed(1)} avg` : '—',
          total: avgTot.length ? `${(avgTot.reduce((a, b) => a + Number(b.total), 0) / avgTot.length).toFixed(1)} / 40` : '—'
        };
        try { syncDataToAndroidWidget(); } catch (_) {}
      }
    }

    async function loadInternalMarks(force = false, selectedSem = null) {
      const cont = $('internal-results-container');
      const loader = $('internal-results-loading');
      if (!cont) return;
      if (!state.internalMarksCache) state.internalMarksCache = {};

      const cacheKey = selectedSem != null ? String(selectedSem) : 'auto';
      if (!force && state.internalMarksCache[cacheKey]) {
        if (loader) loader.style.display = 'none';
        renderInternalMarksPayload(state.internalMarksCache[cacheKey], selectedSem);
        return;
      }

      if (_internalMarksInflight && _internalMarksInflight.key === cacheKey && !force) {
        return _internalMarksInflight.promise;
      }

      if (loader) loader.style.display = 'block';
      cont.style.opacity = '0.45';

      const reqPromise = (async () => {
        try {
          const url = selectedSem != null
            ? `/api/marks?semNo=${encodeURIComponent(selectedSem)}&explicit=1`
            : '/api/marks';
          const res = await api(url);
          if (res?.success) {
            state.internalMarksCache[cacheKey] = res;
            if (res.semester != null) state.internalMarksCache[String(res.semester)] = res;
          }
          if (loader) loader.style.display = 'none';
          cont.style.opacity = '1';
          renderInternalMarksPayload(res, selectedSem);
        } catch (err) {
          if (loader) loader.style.display = 'none';
          cont.style.opacity = '1';
          cont.innerHTML = `<div class="empty-state">Could not load internal marks (${escapeHtml(err.message)})</div>`;
        } finally {
          if (_internalMarksInflight && _internalMarksInflight.key === cacheKey) {
            _internalMarksInflight = null;
          }
        }
      })();
      _internalMarksInflight = { key: cacheKey, promise: reqPromise };
      return reqPromise;
    }
    window.loadInternalMarks = loadInternalMarks;

      function updateTimetableIndicator() {
        const ind = $('timetable-selected-indicator');
        if (!ind) return;
        const sel = state.selectedDate || new Date();
        const today = new Date();
        const isToday = fmtDateKey(sel) === fmtDateKey(today);
        if (isToday) {
          ind.style.display = 'none';
          ind.innerHTML = '';
          return;
        }
        const dayName = sel.toLocaleDateString('en-US', { weekday: 'long' });
        const dateStr = sel.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
        ind.style.display = 'flex';
        ind.innerHTML = `
    <div class="tt-ind-info">
      <i class="fa-solid fa-calendar-day" style="color:var(--accent);font-size:1rem"></i>
      <span>Viewing schedule for: <strong>${escapeHtml(dayName)}, ${escapeHtml(dateStr)}</strong></span>
    </div>
    <button type="button" class="btn-jump-today" onclick="jumpToToday()"><i class="fa-solid fa-rotate-left"></i> Jump to Today</button>
  `;
      }
      window.updateTimetableIndicator = updateTimetableIndicator;

      function syncDataToAndroidWidget() {
        if (typeof window.AndroidBridge !== 'undefined' && window.AndroidBridge && typeof window.AndroidBridge.syncWidgetData === 'function') {
          try {
            const o = state.attendance?.overall;
            const pct = (o && typeof o === 'object') ? o.percentage : (typeof o === 'number' ? o : null);
            const attended = (o && typeof o === 'object') ? o.attended : (state.attendance?.totalAttended ?? null);
            const total = (o && typeof o === 'object') ? o.held : (state.attendance?.totalClasses ?? null);
            const bunks = (attended != null && total != null && total > 0)
              ? Math.max(0, Math.floor((attended - 0.75 * total) / 0.75))
              : (state.bunkStats?.bunksSafe ?? 0);

            const todayKey = fmtDateKey(new Date());
            const todayTt = state.timetableCache.get(todayKey)?.data || state.timetableCache.get(todayKey) || null;
            const nextInfo = (typeof resolveNextClass === 'function') ? resolveNextClass(todayTt) : null;

            const payload = {
              name: state.profile?.name || '',
              rollNo: state.profile?.roll || state.profile?.rollNo || '',
              section: state.profile?.section || state.profile?.classId || '',
              semNo: state.profile?.semNo || 3,
              token: state.token || '',
              cookies: state.cookieString || '',
              attendance: (pct != null && !isNaN(pct)) ? Math.round(pct) : -1,
              attendanceExact: (pct != null && !isNaN(pct)) ? Number(pct).toFixed(1) : '',
              attended: (attended != null && !isNaN(attended)) ? Number(attended) : -1,
              total: (total != null && !isNaN(total)) ? Number(total) : -1,
              bunks: bunks,
              nextClass: nextInfo?.title && nextInfo.title !== 'No upcoming classes' ? nextInfo.title : 'No upcoming classes',
              nextClassTime: nextInfo?.tag || 'Schedule clear',
              nextClassRoom: nextInfo?.details || '',
              cie1: state.latestMarks?.sessional1 ?? '—',
              cie2: state.latestMarks?.sessional2 ?? '—',
              cieTotal: state.latestMarks?.total ?? '—'
            };
            window.AndroidBridge.syncWidgetData(JSON.stringify(payload));
          } catch (e) {
            console.warn('[AndroidBridge] sync failed:', e);
          }
        }
      }
      window.syncDataToAndroidWidget = syncDataToAndroidWidget;

      // ==================== EXAM HALL TICKETS & FEE LEDGER (COMING SOON) ====================
      async function loadHallTickets() {
        const cont = $('ht-container');
        const loader = $('ht-loading');
        if (loader) loader.style.display = 'none';
        if (!cont) return;
        cont.innerHTML = `
    <div class="panel glass empty-state" style="padding:44px 22px">
      <div class="tool-ico ic-amber" style="margin:0 auto 14px;width:48px;height:48px;font-size:1.25rem"><i class="fa-solid fa-ticket"></i></div>
      <span class="tool-soon-badge" style="margin-bottom:10px;display:inline-block">COMING SOON</span>
      <h3 style="margin:4px 0 6px">Exam Hall Tickets</h3>
      <p style="font-size:0.84rem;color:var(--text-dim);max-width:340px;margin:0 auto">
        Direct CampX hall ticket preview &amp; one-tap PDF download is in development and will be unlocked in an upcoming update.
      </p>
    </div>`;
      }
      window.loadHallTickets = loadHallTickets;

      async function loadFeeLedger(force = false) {
        const cont = $('fl-container');
        if (!cont) return;
        if (!force && state.feeLedger) {
          renderFeeLedger(state.feeLedger);
          return;
        }
        cont.innerHTML = `<div class="panel glass empty-state" style="padding:40px 20px"><i class="fa-solid fa-circle-notch fa-spin" style="font-size:1.5rem;color:var(--accent);margin-bottom:10px"></i><p style="font-size:0.84rem;color:var(--text-dim)">Syncing fee ledger &amp; dues from CampX...</p></div>`;
        try {
          const res = await api('/api/learning?action=fees');
          if (!res?.success) throw new Error(res?.error || 'Failed to fetch fee ledger');
          state.feeLedger = res;
          renderFeeLedger(res);
        } catch (err) {
          cont.innerHTML = `<div class="panel glass empty-state" style="padding:36px 20px"><i class="fa-solid fa-triangle-exclamation" style="font-size:1.6rem;color:var(--warn);margin-bottom:10px"></i><h3>Could not load Fee Ledger</h3><p style="font-size:0.82rem;color:var(--text-dim);margin:6px 0 14px">${escapeHtml(err.message || 'CampX ledger unavailable')}</p><button class="btn-primary" style="width:auto;padding:8px 18px" onclick="loadFeeLedger(true)">Retry</button></div>`;
        }
      }
      function renderFeeLedger(data) {
        const cont = $('fl-container');
        if (!cont) return;
        const fmtINR = (n) => (n == null || isNaN(Number(n))) ? '—' : '₹' + Number(n).toLocaleString('en-IN');
        const due = Number(data.totalDue || 0);
        const isClear = due <= 0;
        const ledgers = data.ledgers || [];
        const examFees = data.examFees || [];
        const payments = data.payments || [];

        const ledgerHtml = ledgers.length ? ledgers.map(l => {
          const pDue = Number(l.due || 0);
          return `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;border-top:1px solid rgba(255,255,255,0.05)">
              <div style="min-width:0">
                <strong style="display:block;font-size:0.88rem;color:#f3f4f6">${escapeHtml(l.title)}</strong>
                <small style="color:var(--text-faint);font-size:0.74rem">${[l.category, l.dueDate ? 'Due ' + l.dueDate : ''].filter(Boolean).map(escapeHtml).join(' · ') || 'College Fee'}</small>
              </div>
              <div style="text-align:right;flex-shrink:0">
                <strong style="display:block;font-size:0.88rem;font-variant-numeric:tabular-nums;color:${pDue > 0 ? 'var(--warn)' : 'var(--success)'}">${pDue > 0 ? fmtINR(pDue) + ' due' : fmtINR(l.amount ?? l.paid ?? 0)}</strong>
                <span class="bm-chip ${pDue > 0 ? 'warn' : 'good'}" style="font-size:0.65rem;padding:2px 8px">${escapeHtml(l.status || (pDue > 0 ? 'Pending' : 'Paid'))}</span>
              </div>
            </div>`;
        }).join('') : '<div class="empty-state" style="padding:22px;font-size:0.82rem">No pending college ledger items found.</div>';

        const examHtml = examFees.length ? examFees.map(e => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;border-top:1px solid rgba(255,255,255,0.05)">
            <div style="min-width:0">
              <strong style="display:block;font-size:0.86rem;color:#f3f4f6">${escapeHtml(e.title)}</strong>
              <small style="color:var(--text-faint);font-size:0.74rem">${[e.examType, e.semNo ? 'Sem ' + e.semNo : '', e.dueDate ? 'Last date ' + e.dueDate : ''].filter(Boolean).map(escapeHtml).join(' · ')}</small>
            </div>
            <div style="text-align:right;flex-shrink:0">
              ${e.amount != null ? `<strong style="display:block;font-size:0.86rem;font-variant-numeric:tabular-nums">${fmtINR(e.amount)}</strong>` : ''}
              <span class="bm-chip ${e.isPaid ? 'good' : 'warn'}" style="font-size:0.65rem;padding:2px 8px">${e.isPaid ? 'Paid' : 'Due'}</span>
            </div>
          </div>`).join('') : '<div class="empty-state" style="padding:20px;font-size:0.82rem">No active exam fee notifications.</div>';

        const payHtml = payments.length ? payments.map(p => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 16px;border-top:1px solid rgba(255,255,255,0.05)">
            <div>
              <strong style="display:block;font-size:0.84rem;color:#f3f4f6">${escapeHtml(p.title)}</strong>
              <small style="color:var(--text-faint);font-size:0.72rem">${[p.receiptNo ? '#' + p.receiptNo : '', p.date].filter(Boolean).map(escapeHtml).join(' · ')}</small>
            </div>
            <strong style="font-size:0.86rem;color:var(--success);font-variant-numeric:tabular-nums">${fmtINR(p.amount)}</strong>
          </div>`).join('') : '';

        cont.innerHTML = `
          <div class="panel glass" style="padding:18px 20px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap">
            <div>
              <small style="color:var(--text-dim);font-size:0.76rem;text-transform:uppercase;letter-spacing:0.5px">Total Pending Due</small>
              <div style="font-size:1.75rem;font-weight:800;font-variant-numeric:tabular-nums;color:${isClear ? 'var(--success)' : 'var(--warn)'}">${fmtINR(due)}</div>
              <small style="color:var(--text-faint);font-size:0.76rem">${isClear ? 'All college dues cleared' : 'Pending payment on CampX'}${data.totalPaid != null ? ` · Paid: ${fmtINR(data.totalPaid)}` : ''}</small>
            </div>
            <button type="button" class="icon-btn" onclick="loadFeeLedger(true)" title="Refresh Fee Ledger"><i class="fa-solid fa-rotate"></i></button>
          </div>
          <div class="panel glass" style="margin-bottom:14px;overflow:hidden">
            <div class="panel-head" style="padding:14px 16px"><h3><i class="fa-solid fa-file-invoice-dollar" style="color:var(--accent);margin-right:6px"></i> Fee Ledger</h3></div>
            ${ledgerHtml}
          </div>
          <div class="panel glass" style="margin-bottom:14px;overflow:hidden">
            <div class="panel-head" style="padding:14px 16px"><h3><i class="fa-solid fa-graduation-cap" style="color:var(--accent-2);margin-right:6px"></i> Exam Fees</h3></div>
            ${examHtml}
          </div>
          ${payHtml ? `<div class="panel glass" style="overflow:hidden"><div class="panel-head" style="padding:14px 16px"><h3><i class="fa-solid fa-clock-rotate-left" style="color:var(--success);margin-right:6px"></i> Recent Payments</h3></div>${payHtml}</div>` : ''}
        `;
      }
      window.loadFeeLedger = loadFeeLedger;
