import { supabase } from './src/lib/supabase.js';

let currentTable = 'classes';
let editingId = null;
let activeFilter = null; // for users_access filtering
let userSearchTerm = "";
let activeDayTab = 'Monday'; // Legacy (kept for safety)
let editorWeekData = {};
let currentCalDate = new Date();

// New Precision Constants
const HOURS = Array.from({length: 16}, (_, i) => (i + 7).toString().padStart(2, '0')); // 07 to 22
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];

window.toggleSidebar = () => {
    document.body.classList.toggle('sidebar-open');
    const icon = document.getElementById('menu-icon');
    if (icon) {
        icon.className = document.body.classList.contains('sidebar-open') ? 'fa-solid fa-times' : 'fa-solid fa-bars';
    }
};

// Helper: Split "09:30 - 10:30" into parts
const splitTimeStr = (str) => {
    const parts = str.match(/(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})/);
    if (parts) return { h1: parts[1], m1: parts[2], h2: parts[3], m2: parts[4] };
    return { h1: '09', m1: '00', h2: '10', m2: '00' };
};

// Helper: Join parts into "09:30 - 10:30"
const joinTimeParts = (h1, m1, h2, m2) => `${h1}:${m1} - ${h2}:${m2}`;

const SCHEMAS = {
    classes: ['id', 'name'],
    holidays: ['holiday_date', 'description', 'affects_all_sections'],
    schedule_exceptions: ['class_id', 'specific_date', 'action', 'time_slot', 'subject', 'room'],
    timetables: ['class_id', 'day_of_week', 'periods'],
    exam_schedules: ['exam_name', 'date', 'subject', 'start_time', 'end_time', 'room', 'target_sections'],
    almanacs: ['title', 'type', 'start_date', 'end_date'],
    users_access: ['roll_number', 'name', 'section', 'status'],
    app_access_requests: ['roll_number', 'email', 'name', 'status'],
    feedback_reports: ['created_at', 'user_roll', 'type', 'message', 'status']
};

const HEADER_LABELS = {
    holiday_date: 'Date',
    affects_all_sections: 'Global?',
    class_id: 'Section ID',
    specific_date: 'Date',
    time_slot: 'Time',
    exam_name: 'Exam',
    start_time: 'Start',
    end_time: 'End',
    target_sections: 'Visible To',
    start_date: 'Start Date',
    end_date: 'End Date (Optional)'
};

const FIELD_HELP = {
    id: "The unique code for this record. For sections, use something like 'CS1 SEM 4'.",
    name: "Regular name, e.g., 'Section A1'.",
    holiday_date: "Pick the day when the college is closed.",
    affects_all_sections: "Check this if EVERY student in the college has this holiday.",
    class_id: "The section that this exception/timetable belongs to.",
    specific_date: "The exactly day this change happens.",
    action: "Use 'CANCEL' to remove a class or 'REPLACE' to swap it.",
    time_slot: "The time, e.g., '09:30 - 10:30'. Must match the timetable exactly.",
    subject: "The name of the subject or exam.",
    exam_name: "The main name, e.g., 'CIE-1' or 'Semester End'.",
    date: "The date of the examination.",
    start_time: "When the exam begins.",
    end_time: "When the exam ends.",
    room: "The room number or 'TBA'.",
    target_sections: "Pick all the classes that should see this exam schedule.",
    day_of_week: "Monday, Tuesday, etc.",
    periods: "Technical data - use the Visual Editor instead of editing this manually!",
    title: "Title of the almanac event",
    type: "Type of event: Classroom, Holiday, Exam, Event",
    start_date: "Start date of the event",
    end_date: "End date of the event (leave blank if 1 day)"
};

const GUIDES = {
    classes: {
        title: "Section Management",
        desc: "Add standard class sections here. These names must match what students select during login.",
        dos: ["Use consistent names (e.g., 'CS2', 'MECH1')", "Double check batch years"],
        donts: ["Change class names mid-semester", "Add duplicate sections"]
    },
    holidays: {
        title: "Academic Holidays",
        desc: "Dates added here will show a 'Holiday' card in the timetable slider for all students.",
        dos: ["Include a helpful description (e.g., 'Ramzan', 'Annual Day')", "Format date as YYYY-MM-DD"],
        donts: ["Add weekends (they are handled automatically)"]
    },
    schedule_exceptions: {
        title: "Dynamic Overrides",
        desc: "Use this to swap a single subject for a specific day. It overrides the default timetable.",
        dos: ["Specify the correct section", "Explain why (e.g., 'Faculty Leave')"],
        donts: ["Use this for permanent changes (use Timetables for that)"]
    },
    timetables: {
        title: "Master Schedule",
        desc: "The heartbeat of the app. This is the baseline grid for each section.",
        dos: ["Ensure times match the '09:30' format exactly", "Use 'Free' or 'Lunch' for gaps"],
        donts: ["Leave any period empty", "Use different time keys"]
    },
    exam_schedules: {
        title: "Exam Countdown",
        desc: "Populates the upcoming exams view. Students see this as a prioritized list.",
        dos: ["Include Room numbers", "Add the official Exam Name"],
        donts: ["Add informal/mock tests unless necessary"]
    },
    almanacs: {
        title: "Academic Almanac",
        desc: "Add semester timeline events like instruction spells, midterms, and holidays.",
        dos: ["Use proper types: Classroom, Holiday, Exam", "Set start and end dates"],
        donts: ["Overlap contradictory events"]
    },
    users_access: {
        title: "User Control Center",
        desc: "Manage who can access your app. Use the Whitelist to restrict entry to specific students.",
        dos: ["Use Range Adder for whole classes", "Ban problematic accounts"],
        donts: ["Remove yourself (if applicable)", "Share admin credentials"]
    },
    announcements: {
        title: "Global Announcements",
        desc: "Push emergency alerts and general info to all students.",
        dos: ["Keep it brief", "Use Auto-Expire for temporary news"],
        donts: ["Publish confidential information"]
    },
    app_settings: {
        title: "App Settings",
        desc: "Global configurations for the platform.",
        dos: ["Double check your dates for countdowns"],
        donts: ["Change frequently without notice"]
    }
};

window.showToast = (msg, isError = false) => {
    const t = document.getElementById('toast');
    const m = document.getElementById('toast-msg');
    const i = t.querySelector('i');
    
    m.textContent = msg;
    t.classList.toggle('error', isError);
    i.className = isError ? 'fa-solid fa-circle-exclamation' : 'fa-solid fa-circle-check';
    
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 3000);
};

async function init() {
    console.log('Admin Hub Initialized');
    cleanupExpiredExams();
    renderCalendar();
    switchTable('classes', document.querySelector('.nav-link'));
}

window.switchTable = (table, el) => {
    currentTable = table;
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    el?.classList.add('active');
    
    // Auto-close sidebar on mobile
    if (window.innerWidth <= 1024 && document.body.classList.contains('sidebar-open')) {
        toggleSidebar();
    }
    // Manage specific content sections
    const standardTable = document.getElementById('table-content');
    const standardHeader = document.querySelector('.admin-actions');
    const adminUsersContainer = document.getElementById('admin_users-content');
    const feedbackContainer = document.getElementById('feedback_reports-content');
    const announcementsContainer = document.getElementById('announcements-content');
    const settingsContainer = document.getElementById('app_settings-content');
    const semEndContainer = document.getElementById('sem_end_management-content');
    const bunkSettingsContainer = document.getElementById('bunk_meter_settings-content');
    const uCtrl = document.getElementById('user-controls');
    const cal = document.querySelector('.calendar-container');

    const elementsToHide = [standardTable, standardHeader, adminUsersContainer, feedbackContainer, announcementsContainer, settingsContainer, semEndContainer, bunkSettingsContainer, uCtrl];
    elementsToHide.forEach(el => {
        if (el) el.style.display = 'none';
    });

    const customTables = ['admin_users', 'feedback_reports', 'announcements', 'app_settings', 'sem_end_management', 'bunk_meter_settings'];

    // Show clear table button only for holidays and schedule_exceptions
    const clearBtn = document.getElementById('btn-clear-table');
    if (clearBtn) {
        if (['holidays', 'schedule_exceptions', 'almanacs'].includes(table)) {
            clearBtn.style.display = 'block';
        } else {
            clearBtn.style.display = 'none';
        }
    }

    // Show almanac heading button only for almanacs
    const headingBtn = document.getElementById('btn-almanac-heading');
    if (headingBtn) {
        headingBtn.style.display = table === 'almanacs' ? 'block' : 'none';
    }

    if (customTables.includes(table)) {
        if (cal) cal.style.display = 'none';
        
        if (table === 'admin_users') {
            if (adminUsersContainer) adminUsersContainer.style.display = 'block';
            fetchAdminUsers();
        } else if (table === 'feedback_reports') {
            if (feedbackContainer) feedbackContainer.style.display = 'block';
            renderFeedbackTable(); // Defined later
        } else if (table === 'announcements') {
            if (announcementsContainer) announcementsContainer.style.display = 'block';
            fetchAdminAnnouncements();
        } else if (table === 'app_settings') {
            if (settingsContainer) settingsContainer.style.display = 'block';
            fetchAdminSettings();
        } else if (table === 'sem_end_management') {
            if (semEndContainer) semEndContainer.style.display = 'block';
        } else if (table === 'bunk_meter_settings') {
            if (bunkSettingsContainer) bunkSettingsContainer.style.display = 'block';
            fetchAdminSettings();
        }
        return; // skip standard
    } else {
        if (standardTable) standardTable.style.display = 'block';
        if (standardHeader) standardHeader.style.display = 'flex';
        if (cal) cal.style.display = table === 'timetables' ? 'none' : 'block';
    }

    document.getElementById('table-title').textContent = table.charAt(0).toUpperCase() + table.slice(1).replace('_', ' ') + ' Management';

    if (table === 'users_access' && uCtrl) uCtrl.style.display = 'block';
    if (table === 'users_access') loadSettings();

    renderTable();
    renderGuide();
};

function renderGuide() {
    const guide = GUIDES[currentTable];
    const container = document.getElementById('guide-content');
    if (!guide) return;

    container.innerHTML = `
        <div class="guide-box">
            <h4>${guide.title}</h4>
            <p>${guide.desc}</p>
        </div>
        <div style="margin-bottom:15px;">
            ${guide.dos.map(doStr => `<div style="font-size:0.75rem; color:#22c55e; margin-bottom:8px;"><span class="guide-tag tag-do">DO</span> ${doStr}</div>`).join('')}
        </div>
        <div>
            ${guide.donts.map(dontStr => `<div style="font-size:0.75rem; color:#ef4444; margin-bottom:8px;"><span class="guide-tag tag-dont">AVOID</span> ${dontStr}</div>`).join('')}
        </div>
    `;
}

async function renderTable() {
    if (currentTable === 'timetables') return renderTimetableGrouped();
    
    const container = document.getElementById('table-content');
    const stats = document.getElementById('table-stats');
    
    if (!supabase) {
        container.innerHTML = `<div class="glass-panel" style="padding:30px; border-color:var(--danger); text-align:center;">Keys Missing. Check .env.</div>`;
        return;
    }

    container.innerHTML = '<div class="skeleton-card" style="height: 300px;"></div>';
    
    try {
        let query = supabase.from(currentTable).select('*', { count: 'exact' });
        
        if (currentTable === 'users_access' && activeFilter) {
            query = query.eq('status', activeFilter);
        }

        const { data, error, count } = await query;
        if (error) throw error;
        
        // Sort in memory if created_at exists, or just use data as is
        // This prevents "column does not exist" errors on older tables
        let sortedData = data;
        if (data && data.length > 0 && data[0].created_at) {
            sortedData = [...data].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        }

        stats.textContent = `${count || 0} Records in Database`;

        if (currentTable === 'users_access') {
            let filtered = sortedData;
            if (userSearchTerm) {
                const term = userSearchTerm.toLowerCase();
                filtered = sortedData.filter(u => 
                    (u.roll_number || '').toLowerCase().includes(term) ||
                    (u.name || '').toLowerCase().includes(term) ||
                    (u.section || '').toLowerCase().includes(term)
                );
                stats.textContent = `${filtered.length} Results for "${userSearchTerm}"`;
            }
            renderUsersCustomTable(filtered, container);
            return;
        }

        if (currentTable === 'app_access_requests') {
            renderAppAccessTable(sortedData, container);
            return;
        }

        if (!sortedData || sortedData.length === 0) {
            container.innerHTML = `<div class="rec-empty"><i class="fa-regular fa-folder-open"></i><strong>No records yet</strong><span>Hit <b>Manual Add</b> to create the first entry in ${currentTable}.</span></div>`;
            return;
        }

        const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const headers = SCHEMAS[currentTable] || Object.keys(data[0]);
        const titleKey = headers.find(h => /description|title|name|exam_name|subject|semester|message|roll_number/i.test(h)) || headers[0];

        const pretty = (v) => {
            if (v === null || v === undefined || v === '') return null;
            if (typeof v === 'boolean') return v ? 'Yes' : 'No';
            if (typeof v === 'object') return JSON.stringify(v);
            const s = String(v);
            return s.length > 90 ? s.slice(0, 90) + '…' : s;
        };
        const chipClass = (h, s) => {
            const l = s.toLowerCase();
            if (/date/i.test(h)) return 'rec-chip-date';
            if (['allowed', 'pass', 'yes', 'true'].includes(l)) return 'good';
            if (['banned', 'restricted', 'fail', 'no', 'false'].includes(l)) return 'bad';
            return '';
        };

        const cards = sortedData.map(row => {
            const rest = headers.filter(h => h !== titleKey);
            const chips = rest.map(h => {
                const v = pretty(row[h]);
                if (v === null) return '';
                const cls = chipClass(h, v);
                return `<div class="rec-chip ${cls}"><small>${esc(HEADER_LABELS[h] || h.replace(/_/g, ' '))}</small><b>${esc(v)}</b></div>`;
            }).join('');
            const titleVal = pretty(row[titleKey]) || '(untitled)';
            const isDate = /date/i.test(titleKey);
            return `
            <div class="rec-card">
                <div class="rec-main">
                    <div class="rec-title">${isDate ? '<i class="fa-regular fa-calendar"></i> ' : ''}${esc(titleVal)}</div>
                    ${chips ? `<div class="rec-chips">${chips}</div>` : ''}
                </div>
                <div class="rec-actions">
                    <button class="icon-btn rec-edit" title="Edit" onclick="editRow('${row.id}')"><i class="fa-solid fa-pencil"></i></button>
                    <button class="icon-btn rec-del" title="Delete" onclick="deleteRow('${row.id}')"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            </div>`;
        }).join('');

        container.innerHTML = `<div class="rec-list">${cards}</div>`;
        
    } catch (err) {
        console.error('Render error:', err);
        container.innerHTML = `<div class="glass-panel" style="padding:20px; color:var(--danger)"><strong>DB Error:</strong> ${err.message}</div>`;
    }
}

// Admin Users Logic
window.fetchAdminUsers = async () => {
    const tbody = document.querySelector('#admin_users-table tbody');
    const countBadge = document.getElementById('admin-count');
    tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;">Loading...</td></tr>';
    
    try {
        const { data, error } = await supabase.from('admin_users').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        
        countBadge.textContent = data.length;
        
        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="3" style="text-align:center; color:var(--text-dim);">No admins explicitly created yet. Only initial backdoor active.</td></tr>';
            return;
        }
        
        tbody.innerHTML = data.map(admin => `
            <tr>
                <td style="font-weight: 600; color: white;">${admin.email}</td>
                <td style="color: var(--text-dim); font-size: 0.8rem;">${new Date(admin.created_at).toLocaleString()}</td>
                <td style="text-align: center;">
                    <button class="icon-btn" style="color:var(--danger)" onclick="deleteAdminUser('${admin.id}', '${admin.email}')">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        console.error(err);
        showToast("Failed to load admins", true);
    }
};

window.createAdminUser = async () => {
    const email = document.getElementById('new-admin-email').value.trim();
    const pwd = document.getElementById('new-admin-pwd').value.trim();
    
    if (!email || pwd.length < 6) {
        showToast("Invalid email or password too short", true);
        return;
    }
    
    try {
        const { error } = await supabase.from('admin_users').insert([{ email, password: pwd }]);
        if (error) throw error;
        
        document.getElementById('new-admin-email').value = '';
        document.getElementById('new-admin-pwd').value = '';
        showToast("Admin access created successfully");
        fetchAdminUsers();
    } catch (err) {
        showToast(err.message, true);
    }
};

window.deleteAdminUser = async (id, targetEmail) => {
    const sessionEmail = localStorage.getItem('admin_session');
    if (sessionEmail === targetEmail) {
        showToast("You cannot delete your own active session!", true);
        return;
    }
    if (!confirm(`Revoke admin access for ${targetEmail}?`)) return;
    
    try {
        const { error } = await supabase.from('admin_users').delete().eq('id', id);
        if (error) throw error;
        showToast("Admin revoked");
        fetchAdminUsers();
    } catch (err) {
        showToast(err.message, true);
    }
};

window.logoutAdmin = () => {
    localStorage.removeItem('admin_session');
    window.location.href = '/admin-login.html';
};

function renderUsersCustomTable(data, container) {
    let html = `
        <table class="data-grid">
            <thead>
                <tr>
                    <th>Roll Number</th>
                    <th>Full Name</th>
                    <th>Section</th>
                    <th>Status</th>
                    <th>Last Seen</th>
                    <th style="width:120px">Actions</th>
                </tr>
            </thead>
            <tbody>`;
    
    if (!data || data.length === 0) {
        html += `<tr><td colspan="6" style="text-align:center; padding:40px; color:var(--text-dim);">No users found in this category.</td></tr>`;
    }

    data.forEach(u => {
        const isBanned = u.status === 'banned';
        const lastLogin = u.last_login ? new Date(u.last_login).toLocaleString() : 'Never';
        html += `
            <tr style="${isBanned ? 'opacity:0.6' : ''}">
                <td style="font-family:monospace; font-weight:700;">${u.roll_number}</td>
                <td>${u.name || '---'}</td>
                <td><span class="badge" style="background:rgba(255,255,255,0.05)">${u.section || '---'}</span></td>
                <td>
                    <span class="guide-tag ${isBanned ? 'tag-dont' : 'tag-do'}" style="font-size:0.6rem">
                        ${isBanned ? 'BANNED' : 'ALLOWED'}
                    </span>
                    ${u.timeout_until ? `<div style="font-size:0.6rem; color:var(--danger)">Timeout until: ${new Date(u.timeout_until).toLocaleTimeString()}</div>` : ''}
                </td>
                <td style="font-size:0.75rem; color:var(--text-dim)">${lastLogin}</td>
                <td>
                    <div style="display:flex; gap:5px;">
                        ${isBanned ? 
                            `<button class="icon-btn" onclick="updateUserStatus('${u.roll_number}', 'allowed')" title="Unban Account" style="color:var(--success)"><i class="fa-solid fa-gavel"></i></button>` :
                            `<button class="icon-btn" onclick="updateUserStatus('${u.roll_number}', 'banned')" title="Ban Account" style="color:var(--danger)"><i class="fa-solid fa-gavel"></i></button>`
                        }
                        ${u.timeout_until ? 
                            `<button class="icon-btn" onclick="removeTimeout('${u.roll_number}')" title="Remove Timeout" style="color:var(--success)"><i class="fa-solid fa-clock-rotate-left"></i></button>` :
                            `<button class="icon-btn" onclick="applyTimeout('${u.roll_number}')" title="24h Timeout" style="color:var(--warn)"><i class="fa-solid fa-clock"></i></button>`
                        }
                        <button class="icon-btn" onclick="deleteUser('${u.roll_number}')" title="Delete User" style="color:var(--danger); opacity:0.5;"><i class="fa-solid fa-trash"></i></button>
                    </div>
                </td>
            </tr>`;
    });
    container.innerHTML = html + `</tbody></table>`;
}

window.searchUsers = (val) => {
    userSearchTerm = val.trim();
    renderTable();
};

window.renderTableProxy = (filter) => {
    activeFilter = filter;
    renderTable();
};

function renderAppAccessTable(data, container) {
    let html = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Roll Number</th>
                    <th>College Email</th>
                    <th>Name</th>
                    <th>Status</th>
                    <th>Requested</th>
                    <th style="width:140px">Actions</th>
                </tr>
            </thead>
            <tbody>`;
    if (!data || data.length === 0) {
        html += `<tr><td colspan="6" style="text-align:center; padding:40px; color:var(--text-dim);">No native app access requests yet.</td></tr>`;
    }
    (data || []).forEach(r => {
        const st = (r.status || 'pending').toLowerCase();
        const badgeCls = st === 'allowed' ? 'tag-do' : st === 'rejected' ? 'tag-dont' : 'tag-warn';
        const dt = r.created_at ? new Date(r.created_at).toLocaleDateString() : '—';
        html += `
            <tr>
                <td style="font-family:monospace; font-weight:700;">${r.roll_number}</td>
                <td>${r.email || '—'}</td>
                <td>${r.name || '—'}</td>
                <td><span class="guide-tag ${badgeCls}" style="font-size:0.65rem">${st.toUpperCase()}</span></td>
                <td style="font-size:0.75rem; color:var(--text-dim)">${dt}</td>
                <td>
                    <div style="display:flex; gap:6px;">
                        <button class="icon-btn" onclick="setAppAccessStatus('${r.roll_number}', 'allowed')" title="Approve App Access" style="color:var(--success)"><i class="fa-solid fa-check"></i></button>
                        <button class="icon-btn" onclick="setAppAccessStatus('${r.roll_number}', 'rejected')" title="Reject App Access" style="color:var(--danger)"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                </td>
            </tr>`;
    });
    container.innerHTML = html + `</tbody></table>`;
}

window.setAppAccessStatus = async (roll, status) => {
    const { error } = await supabase.from('app_access_requests').update({ status }).eq('roll_number', roll);
    if (error) { showToast("Failed to update app access", true); return; }
    await supabase.from('users_access').upsert({ roll_number: roll, app_access: status === 'allowed', status: status === 'allowed' ? 'allowed' : 'restricted' }, { onConflict: 'roll_number' });
    showToast(`App access ${status} for ${roll}`);
    renderTable();
};

window.deleteUser = async (roll) => {
    if (!confirm("Delete this user's record?")) return;
    const { error } = await supabase.from('users_access').delete().eq('roll_number', roll);
    if (error) showToast("Delete failed", true);
    else { showToast("User deleted"); renderTable(); }
};

window.clearUsers = async () => {
    const confirmation = prompt("Type 'CLEAR' to delete all user records (This cannot be undone):");
    if (confirmation !== 'CLEAR') return;
    
    const { error } = await supabase.from('users_access').delete().neq('roll_number', '0'); // Delete everything
    if (error) {
        console.error(error);
        showToast("Clear failed: " + error.message, true);
    } else {
        showToast("Access list cleared successfully");
        renderTable();
    }
};

window.loadSettings = async () => {
    const { data } = await supabase.from('app_settings').select('whitelist_enabled').eq('id', 'global').single();
    if (data) document.getElementById('whitelist-toggle').checked = data.whitelist_enabled;
};

window.toggleWhitelist = async (enabled) => {
    const { error } = await supabase.from('app_settings').update({ whitelist_enabled: enabled }).eq('id', 'global');
    if (error) showToast("Failed to update settings", true);
    else showToast(`Whitelist is now ${enabled ? 'ACTIVE' : 'DISABLED'}`);
};

window.updateUserStatus = async (roll, status) => {
    const { error } = await supabase.from('users_access').update({ status, timeout_until: null }).eq('roll_number', roll);
    if (error) showToast("Failed to update user", true);
    else { showToast("User permissions updated"); renderTable(); }
};

window.applyTimeout = async (roll) => {
    const until = new Date();
    until.setHours(until.getHours() + 24);
    const { error } = await supabase.from('users_access').update({ timeout_until: until.toISOString() }).eq('roll_number', roll);
    if (error) showToast("Timeout failed", true);
    else { showToast("Student timed out for 24h"); renderTable(); }
};

window.removeTimeout = async (roll) => {
    const { error } = await supabase.from('users_access').update({ timeout_until: null }).eq('roll_number', roll);
    if (error) showToast("Failed to remove timeout", true);
    else { showToast("User timeout removed"); renderTable(); }
};

// ============ FEEDBACK / CONTACT MANAGEMENT ============
window.renderFeedbackTable = async () => {
    const { data, error } = await supabase.from('feedback_reports').select('*').order('created_at', { ascending: false });
    if (error) { showToast("Failed to load reports", true); return; }

    const tbody = document.querySelector('#feedback_reports-table tbody');
    tbody.innerHTML = data.map(r => `
        <tr>
            <td>${new Date(r.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</td>
            <td><span style="font-weight:700">${r.user_roll}</span></td>
            <td>
                <span style="padding:4px 8px; border-radius:6px; font-size:0.75rem; font-weight:800; background:${r.type === 'bug' ? 'rgba(239,68,68,0.1)' : 'rgba(34,197,94,0.1)'}; color:${r.type === 'bug' ? '#ef4444' : '#22c55e'}">
                    ${r.type.toUpperCase()}
                </span>
            </td>
            <td style="white-space:normal; line-height:1.4; font-size:0.8rem;">${r.message}</td>
            <td>
                <span style="color:${r.status === 'solved' ? '#22c55e' : '#f59e0b'}; font-weight:700; font-size:0.75rem;">
                    ${r.status.toUpperCase()}
                </span>
            </td>
            <td>
                <div style="display:flex; gap:8px; justify-content:center;">
                    <button class="icon-btn" onclick="toggleFeedbackStatus('${r.id}', '${r.status}')" title="Toggle Solved Status" style="color:var(--success)">
                        <i class="fa-solid ${r.status === 'solved' ? 'fa-circle-xmark' : 'fa-circle-check'}"></i>
                    </button>
                    <button class="icon-btn" onclick="deleteFeedbackReport('${r.id}')" title="Delete Report" style="color:var(--danger)">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            </td>
        </tr>
    `).join('');
    
    document.getElementById('table-stats').textContent = `${data.length} Reports Found`;
};

window.toggleFeedbackStatus = async (id, currentStatus) => {
    const newStatus = currentStatus === 'solved' ? 'pending' : 'solved';
    const { error } = await supabase.from('feedback_reports').update({ status: newStatus }).eq('id', id);
    if (error) showToast("Failed to update status", true);
    else { showToast(`Report marked as ${newStatus}`); renderFeedbackTable(); }
};

window.deleteFeedbackReport = async (id) => {
    if (!confirm("Are you sure you want to delete this report?")) return;
    const { error } = await supabase.from('feedback_reports').delete().eq('id', id);
    if (error) showToast("Failed to delete report", true);
    else { showToast("Report deleted successfully"); renderFeedbackTable(); }
};

window.processRange = async () => {
    const start = document.getElementById('range-start').value.trim();
    const end = document.getElementById('range-end').value.trim();
    const action = document.getElementById('range-action').value;

    if (!start || !end) return showToast("Please enter start and end roll numbers", true);

    try {
        // Range logic: Split by last dash and iterate numbers
        const partsS = start.split('-');
        const partsE = end.split('-');
        if (partsS.length < 2 || partsE.length < 2) throw new Error("Invalid roll number format");

        const prefix = partsS.slice(0, -1).join('-');
        const nStart = parseInt(partsS[partsS.length - 1]);
        const nEnd = parseInt(partsE[partsE.length - 1]);

        if (isNaN(nStart) || isNaN(nEnd)) throw new Error("Last part of roll number must be numeric");
        if (nStart > nEnd) throw new Error("Start must be smaller than end");

        const payloads = [];
        for (let i = nStart; i <= nEnd; i++) {
            const rollNumber = `${prefix}-${i.toString().padStart(3, '0')}`;
            payloads.push({ roll_number: rollNumber, status: action });
        }

        const { error } = await supabase.from('users_access').upsert(payloads, { onConflict: 'roll_number' });
        if (error) throw error;

        showToast(`Successfully ${action === 'allowed' ? 'authorized' : 'blocked'} ${payloads.length} students.`);
        renderTable();
    } catch (err) {
        showToast(err.message, true);
    }
};

async function renderTimetableGrouped() {
    const container = document.getElementById('table-content');
    const stats = document.getElementById('table-stats');
    container.innerHTML = '<div class="skeleton-card" style="height: 300px;"></div>';

    try {
        const { data: sections } = await supabase.from('classes').select('id, name');
        const { data: allTpt } = await supabase.from('timetables').select('class_id');

        stats.textContent = `${sections?.length || 0} Sections Available`;

        let html = `
            <div style="display:flex; justify-content:flex-end; margin-bottom:20px;">
                <button class="btn-sm" onclick="addNewSection()" style="background:var(--accent); color:white; border:none; padding:12px 20px;">
                    <i class="fa-solid fa-plus-circle"></i> Create New Section Timetable
                </button>
            </div>
            <div class="section-grid">`;
        
        sections?.forEach(sec => {
            const count = allTpt.filter(t => t.class_id === sec.id).length;
            html += `
                <div class="section-card" onclick="openWeekEditor('${sec.id}')">
                    <h3>${sec.id}</h3>
                    <div style="font-size:0.75rem; color:var(--text-dim);">${sec.name}</div>
                    <div style="margin-top:15px; font-size:0.7rem; font-weight:800; color:${count >= 5 ? 'var(--success)' : 'var(--warn)'}">
                        ${count >= 5 ? '✅ FULLY CONFIGURED' : `⚠️ ${count}/6 DAYS SET`}
                    </div>
                </div>`;
        });
        html += `</div>`;
        container.innerHTML = html;
    } catch (err) {
        container.innerHTML = `<div class="glass-panel" style="padding:20px; color:var(--danger)"><strong>Error:</strong> ${err.message}</div>`;
    }
}

window.openWeekEditor = async (classId) => {
    editingId = classId;
    document.getElementById('week-modal-title').textContent = `Manage Schedule: ${classId}`;
    const container = document.getElementById('week-editor-container');
    container.innerHTML = '<div class="skeleton-card" style="height:600px"></div>';
    document.getElementById('week-modal').style.display = 'flex';

    try {
        const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        const { data: existing } = await supabase.from('timetables').select('*').eq('class_id', classId);
        
        editorWeekData = {};
        days.forEach(d => editorWeekData[d] = []);
        
        existing?.forEach(record => {
            const dayOf = record.day_of_week;
            const periods = record.periods || {};
            editorWeekData[dayOf] = Object.entries(periods).map(([time, data]) => ({
                time,
                subject: data.subject || data,
                room: data.room || ''
            }));
        });

        activeDayTab = 'Monday';
        renderDashboardLayout();
    } catch (err) {
        showToast("Failed to load schedule", true);
    }
};

window.renderDashboardLayout = () => {
    const container = document.getElementById('week-editor-container');
    container.innerHTML = `
        <div class="editor-container-v4">
            <div class="editor-sidebar-v4" id="editor-sidebar">
                ${renderSidebarTabs()}
            </div>
            <div class="editor-main-v4" id="editor-main-content">
                ${renderActiveDayPanel()}
            </div>
        </div>
    `;
};

window.renderSidebarTabs = () => {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    return days.map(day => {
        const short = day.slice(0, 2);
        const slots = (editorWeekData[day] || []).length;
        return `
            <div class="sidebar-day-tab ${day === activeDayTab ? 'active' : ''}" onclick="switchEditorDay('${day}')">
                <span class="short">${short}</span>
                <span class="full">${day}</span>
                <div style="font-size:0.5rem; opacity:0.5; margin-top:4px;">${slots} SLOTS</div>
            </div>`;
    }).join('');
};

window.renderActiveDayPanel = () => {
    const slots = editorWeekData[activeDayTab] || [];
    return `
        <div class="editor-header-v4">
            <div class="active-day-title">
                <i class="fa-solid fa-calendar-day"></i> ${activeDayTab}
                <span style="font-size:0.8rem; background:rgba(255,255,255,0.05); padding:4px 12px; border-radius:8px; color:var(--text-dim)">${slots.length} TOTAL SLOTS</span>
            </div>
            <button class="btn-sm" onclick="addSlotV4()">
                <i class="fa-solid fa-plus"></i> Add New Slot
            </button>
        </div>
        <div class="editor-scroll-area">
            ${renderActiveDaySlotsV4()}
        </div>`;
};

window.renderActiveDaySlotsV4 = () => {
    const slots = editorWeekData[activeDayTab] || [];
    if (slots.length === 0) {
        return `<div style="text-align:center; padding:100px 40px; color:var(--text-dim);">
            <i class="fa-solid fa-calendar-xmark" style="font-size:3rem; margin-bottom:20px; opacity:0.2"></i>
            <h3>No schedule for ${activeDayTab}</h3>
            <p>Click "Add New Slot" above to start building this day's timetable.</p>
        </div>`;
    }

    return slots.map((s, idx) => {
        const t = splitTimeStr(s.time);
        return `
            <div class="slot-card-v4">
                <div>
                    <label>Timing (Start → End)</label>
                    <div class="time-picker-v4">
                        <select onchange="updateTimeV4(${idx}, 'h1', this.value)">
                            ${HOURS.map(h => `<option value="${h}" ${t.h1 === h ? 'selected' : ''}>${h}</option>`).join('')}
                        </select>
                        <span class="time-sep-v4">:</span>
                        <select onchange="updateTimeV4(${idx}, 'm1', this.value)">
                            ${MINUTES.map(m => `<option value="${m}" ${t.m1 === m ? 'selected' : ''}>${m}</option>`).join('')}
                        </select>
                        <span class="time-arrow-v4">→</span>
                        <select onchange="updateTimeV4(${idx}, 'h2', this.value)">
                            ${HOURS.map(h => `<option value="${h}" ${t.h2 === h ? 'selected' : ''}>${h}</option>`).join('')}
                        </select>
                        <span class="time-sep-v4">:</span>
                        <select onchange="updateTimeV4(${idx}, 'm2', this.value)">
                            ${MINUTES.map(m => `<option value="${m}" ${t.m2 === m ? 'selected' : ''}>${m}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div>
                    <label>Subject Full Name</label>
                    <input type="text" class="input-v4" value="${s.subject}" placeholder="e.g. Artificial Intelligence" oninput="updateDataV4(${idx}, 'subject', this.value)">
                </div>
                <div>
                    <label>Room / Lab</label>
                    <input type="text" class="input-v4" value="${s.room}" placeholder="AS1-201" oninput="updateDataV4(${idx}, 'room', this.value)">
                </div>
                <div class="remove-v4" onclick="removeSlotV4(${idx})">
                    <i class="fa-solid fa-trash"></i>
                </div>
            </div>`;
    }).join('');
};

window.switchEditorDay = (day) => {
    activeDayTab = day;
    renderDashboardLayout();
};

window.updateTimeV4 = (idx, part, val) => {
    const s = editorWeekData[activeDayTab][idx];
    const t = splitTimeStr(s.time);
    t[part] = val;
    s.time = joinTimeParts(t.h1, t.m1, t.h2, t.m2);
};

window.updateDataV4 = (idx, field, val) => {
    editorWeekData[activeDayTab][idx][field] = val;
};

window.addSlotV4 = () => {
    editorWeekData[activeDayTab].push({ time: "09:00 - 10:00", subject: "", room: "" });
    renderDashboardLayout();
};

window.removeSlotV4 = (idx) => {
    editorWeekData[activeDayTab].splice(idx, 1);
    renderDashboardLayout();
};

window.saveFullWeek = async () => {
    const classId = editingId;
    const payloads = [];

    Object.entries(editorWeekData).forEach(([day, slots]) => {
        if (slots.length === 0) return;
        const periods = {};
        slots.forEach(s => {
            if (s.time && s.subject && s.time !== 'Custom') {
                periods[s.time] = { subject: s.subject, room: s.room };
            }
        });
        if (Object.keys(periods).length > 0) {
            payloads.push({ class_id: classId, day_of_week: day, periods });
        }
    });
    try {
        if (payloads.length === 0) {
            return showToast("No valid data to sync. Add at least one slot with a subject.", true);
        }

        console.log("🚀 SYNC STARTING for", classId);
        console.table(payloads.map(p => ({ day: p.day_of_week, slots: Object.keys(p.periods).length })));
        
        // Use a transaction-safe sequential approach:
        // We delete first, then insert.
        const { error: delError } = await supabase.from('timetables').delete().eq('class_id', classId);
        if (delError) {
            console.error("❌ Delete Error:", delError);
            throw new Error(`Could not clear existing schedule: ${delError.message}`);
        }

        console.log("✅ Old schedule cleared. Inserting new slots...");
        const { error: insError, data } = await supabase.from('timetables').insert(payloads).select();
        
        if (insError) {
            console.error("❌ Insert Error:", insError);
            throw new Error(`Database rejected the sync: ${insError.message}`);
        }
        
        console.log("✨ SYNC SUCCESS!", data);
        showToast("Database Updated! Everything saved correctly.");
        closeWeekModal();
        renderTimetableGrouped();
    } catch (err) {
        console.error("🚨 CRITICAL SYNC ERROR:", err);
        showToast("Sync Failed: " + err.message, true);
    }
};

// ============ ANNOUNCEMENTS LOGIC ============
window.fetchAdminAnnouncements = async () => {
    const tbody = document.querySelector('#announcements-table tbody');
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Loading...</td></tr>';
    
    try {
        const { data, error } = await supabase.from('announcements').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        
        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-dim);">No active announcements.</td></tr>';
            return;
        }

        // To calculate completion, we need total users count
        const { count: totalUsers } = await supabase.from('users_access').select('*', { count: 'exact', head: true });
        
        tbody.innerHTML = data.map(ann => {
            const isExpired = ann.expires_at && new Date(ann.expires_at) < new Date();
            const typeColor = ann.type === 'alert' ? 'var(--danger)' : ann.type === 'warning' ? 'var(--warn)' : 'var(--accent)';
            const readPercentage = totalUsers ? Math.min(100, Math.round((ann.read_count / totalUsers) * 100)) : 0;
            
            return `
            <tr style="${isExpired ? 'opacity: 0.5' : ''}">
                <td style="font-size: 0.8rem;">${new Date(ann.created_at).toLocaleString('en-IN')}</td>
                <td>
                    <div style="font-weight: 700; color: white; margin-bottom: 4px;">${ann.title}</div>
                    <div style="font-size: 0.75rem; color: var(--text-dim); max-width: 250px; overflow: hidden; text-overflow: ellipsis;">${ann.message}</div>
                </td>
                <td><span style="border-radius: 6px; padding: 4px 8px; font-size: 0.7rem; font-weight: 800; background: ${typeColor}20; color: ${typeColor}; text-transform: uppercase;">${ann.type}</span></td>
                <td>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 0.8rem; font-weight: 700; width: 35px;">${readPercentage}%</span>
                        <div style="width: 60px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 3px; overflow: hidden;">
                            <div style="width: ${readPercentage}%; height: 100%; background: ${readPercentage === 100 ? 'var(--success)' : 'var(--accent)'}; transition: width 0.3s;"></div>
                        </div>
                    </div>
                </td>
                <td style="text-align: center;">
                    <button class="icon-btn" style="color:var(--danger)" onclick="deleteAnnouncement('${ann.id}')" title="Delete Announcement">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </td>
            </tr>`;
        }).join('');
    } catch (err) {
        showToast("Error loading announcements: " + err.message, true);
    }
};

window.sendAnnouncement = async () => {
    const title = document.getElementById('ann-title').value.trim();
    const message = document.getElementById('ann-message').value.trim();
    const type = document.getElementById('ann-type').value;
    const expires = document.getElementById('ann-expires').value;

    if (!title || !message) return showToast("Title and message are required", true);

    try {
        const payload = { title, message, type, read_count: 0 };
        if (expires) {
            const expDate = new Date(expires);
            expDate.setHours(23, 59, 59); // End of the day
            payload.expires_at = expDate.toISOString();
        }

        const { error } = await supabase.from('announcements').insert([payload]);
        if (error) throw error;

        showToast("Announcement published successfully!");
        document.getElementById('ann-title').value = '';
        document.getElementById('ann-message').value = '';
        fetchAdminAnnouncements();
    } catch (err) {
        showToast("Failed to publish: " + err.message, true);
    }
};

window.deleteAnnouncement = async (id) => {
    if (!confirm("Delete this announcement permanently?")) return;
    try {
        const { error } = await supabase.from('announcements').delete().eq('id', id);
        if (error) throw error;
        showToast("Announcement deleted");
        fetchAdminAnnouncements();
    } catch (err) { showToast("Delete failed", true); }
};

window.pruneAnnouncements = async () => {
    try {
        // Fetch all announcements
        const { data: anns } = await supabase.from('announcements').select('*');
        if (!anns) return showToast("No announcements to prune");

        // Fetch total users
        const { count: totalUsers } = await supabase.from('users_access').select('*', { count: 'exact', head: true });
        
        let deletedCount = 0;
        const now = new Date();

        for (const ann of anns) {
            const isExpired = ann.expires_at && new Date(ann.expires_at) < now;
            const isFullyRead = totalUsers > 0 && ann.read_count >= totalUsers;

            if (isExpired || isFullyRead) {
                await supabase.from('announcements').delete().eq('id', ann.id);
                deletedCount++;
            }
        }
        showToast(`Pruned ${deletedCount} old announcements`);
        fetchAdminAnnouncements();
    } catch (err) {
        showToast("Prune failed: " + err.message, true);
    }
};

// ============ SETTINGS LOGIC ============
window.fetchAdminSettings = async () => {
    try {
        const { data, error } = await supabase.from('app_settings').select('*').limit(1).single();
        if (error && error.code !== 'PGRST116') throw error; // PGRST116 is no rows
        
        if (data) {
            document.getElementById('settings-timer-enabled').checked = data.countdown_enabled || false;
            document.getElementById('settings-timer-title').value = data.countdown_title || '';
            if (data.countdown_target) {
                // Convert UTC to local datetime-local format
                const d = new Date(data.countdown_target);
                d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                document.getElementById('settings-timer-target').value = d.toISOString().slice(0, 16);
            }
            document.getElementById('settings-final-day').value = data.final_working_day || '';
            document.getElementById('settings-bunk-whitelist').value = data.bunk_meter_restricted_to || '';
            
            // Maintenance Settings
            document.getElementById('settings-maintenance-enabled').checked = data.maintenance_enabled || false;
            if (data.maintenance_start) {
                const d = new Date(data.maintenance_start);
                d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                document.getElementById('settings-maintenance-start').value = d.toISOString().slice(0, 16);
            } else {
                document.getElementById('settings-maintenance-start').value = '';
            }
            if (data.maintenance_end) {
                const d = new Date(data.maintenance_end);
                d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                document.getElementById('settings-maintenance-end').value = d.toISOString().slice(0, 16);
            } else {
                document.getElementById('settings-maintenance-end').value = '';
            }
            document.getElementById('settings-maintenance-whitelist').value = data.maintenance_whitelist || '';

            renderWhitelist();
        }
        
        // Populate Student Dropdown
        const { data: students } = await supabase.from('users_access').select('roll_number, name').order('roll_number');
        const select = document.getElementById('whitelist-student-select');
        if (select && students) {
            select.innerHTML = '<option value="">-- Select a Student --</option>' + 
                students.map(s => `<option value="${s.roll_number}">${s.roll_number} - ${s.name}</option>`).join('');
        }
    } catch (err) {
        // Ignore silent failures if table doesn't exist yet
        console.warn('Settings not found:', err.message);
    }
};

window.saveGlobalSettings = async () => {
    const isEnabled = document.getElementById('settings-timer-enabled').checked;
    const title = document.getElementById('settings-timer-title').value.trim();
    const target = document.getElementById('settings-timer-target').value;
    const finalDay = document.getElementById('settings-final-day').value;
    const bunkWhitelist = document.getElementById('settings-bunk-whitelist').value.trim();
    
    // Maintenance Inputs
    const maintEnabled = document.getElementById('settings-maintenance-enabled').checked;
    const maintStart = document.getElementById('settings-maintenance-start').value;
    const maintEnd = document.getElementById('settings-maintenance-end').value;
    const maintWhitelist = document.getElementById('settings-maintenance-whitelist').value.trim();

    try {
        // We ensure a 'global' row is created/updated or assume single row. 
        // Here we just use an arbitrary ID or single row approach depending on the app's db. 
        // We'll update where id = 'global' (common pattern for settings, or we just select the first).
        const { data: existing } = await supabase.from('app_settings').select('id').limit(1).single();
        
        const payload = {
            countdown_enabled: isEnabled,
            countdown_title: title,
            countdown_target: target ? new Date(target).toISOString() : null,
            final_working_day: finalDay ? finalDay : null,
            bunk_meter_restricted_to: bunkWhitelist,
            maintenance_enabled: maintEnabled,
            maintenance_start: maintStart ? new Date(maintStart).toISOString() : null,
            maintenance_end: maintEnd ? new Date(maintEnd).toISOString() : null,
            maintenance_whitelist: maintWhitelist
        };

        let response;
        if (existing && existing.id) {
            response = await supabase.from('app_settings').update(payload).eq('id', existing.id);
        } else {
            // Assume the previous dev added an 'id' column with fallback 'global'
            payload.id = 'global';
            // Actually, based on my schema migration I just said "Modify app_settings". 
            // Better not to pass id if it fails, but upsert with global is safest.
            response = await supabase.from('app_settings').upsert([payload]);
        }
        
        if (response.error) throw response.error;
        showToast("Global settings successfully updated!");
    } catch (err) {
        showToast("Failed to save settings: " + err.message, true);
    }
};

window.removeGlobalTimer = async () => {
    if (!confirm("Are you sure you want to remove and disable the global timer?")) return;
    
    document.getElementById('settings-timer-enabled').checked = false;
    document.getElementById('settings-timer-title').value = '';
    document.getElementById('settings-timer-target').value = '';
    
    // Auto-save the cleared state
    await saveGlobalSettings();
};

// ============ ADVANCED WHITELIST LOGIC ============
window.renderWhitelist = () => {
    const raw = document.getElementById('settings-bunk-whitelist').value;
    const list = raw ? raw.split(',').map(s => s.trim()).filter(s => s) : [];
    const container = document.getElementById('whitelist-display');
    const countEl = document.getElementById('whitelist-count');
    
    if (countEl) countEl.textContent = list.length;
    if (!container) return;
    
    if (list.length === 0) {
        container.innerHTML = `<p style="color: var(--text-dim); font-size: 0.8rem; margin: 10px;">Whitelist is empty. Features are hidden for everyone.</p>`;
        return;
    }
    
    container.innerHTML = list.map(roll => `
        <div style="background: rgba(59, 130, 246, 0.2); color: white; padding: 4px 10px; border-radius: 8px; font-size: 0.8rem; display: flex; align-items: center; gap: 8px; border: 1px solid rgba(59, 130, 246, 0.3);">
            <span>${roll}</span>
            <i class="fa-solid fa-xmark" style="cursor: pointer; opacity: 0.6; hover: opacity: 1;" onclick="removeFromWhitelist('${roll}')"></i>
        </div>
    `).join('');
};

window.addSelectedToWhitelist = () => {
    const select = document.getElementById('whitelist-student-select');
    const roll = select.value;
    if (!roll) return;
    addToWhitelist(roll);
    select.value = "";
};

window.addRangeToWhitelist = () => {
    const start = document.getElementById('whitelist-range-start').value.trim();
    const end = document.getElementById('whitelist-range-end').value.trim();
    
    if (!start || !end) return alert("Please enter both start and end roll numbers.");
    
    // Attempt to parse range
    const startMatch = start.match(/^(.*?)(\d+)$/);
    const endMatch = end.match(/^(.*?)(\d+)$/);
    
    if (!startMatch || !endMatch || startMatch[1] !== endMatch[1]) {
        return alert("Invalid range. Prefix must match (e.g. 2451-22-733-001 to 010)");
    }
    
    const prefix = startMatch[1];
    const startNum = parseInt(startMatch[2]);
    const endNum = parseInt(endMatch[2]);
    const padLength = startMatch[2].length;
    
    if (startNum > endNum) return alert("Start number cannot be greater than end number.");
    if (endNum - startNum > 500) return alert("Range too large (max 500 at once).");
    
    const current = document.getElementById('settings-bunk-whitelist').value;
    const list = current ? current.split(',').map(s => s.trim()) : [];
    
    for (let i = startNum; i <= endNum; i++) {
        const roll = prefix + i.toString().padStart(padLength, '0');
        if (!list.includes(roll)) list.push(roll);
    }
    
    document.getElementById('settings-bunk-whitelist').value = list.join(',');
    renderWhitelist();
    document.getElementById('whitelist-range-start').value = "";
    document.getElementById('whitelist-range-end').value = "";
};

window.addToWhitelist = (roll) => {
    const current = document.getElementById('settings-bunk-whitelist').value;
    const list = current ? current.split(',').map(s => s.trim()) : [];
    if (!list.includes(roll)) {
        list.push(roll);
        document.getElementById('settings-bunk-whitelist').value = list.join(',');
        renderWhitelist();
    }
};

window.removeFromWhitelist = (roll) => {
    const current = document.getElementById('settings-bunk-whitelist').value;
    let list = current ? current.split(',').map(s => s.trim()) : [];
    list = list.filter(r => r !== roll);
    document.getElementById('settings-bunk-whitelist').value = list.join(',');
    renderWhitelist();
};

// Start
init();

window.addNewSection = async () => {
    const sectionId = prompt("Enter Unique Section ID (e.g. CS1 SEM 4):");
    if (!sectionId) return;
    const sectionName = prompt("Enter Section Display Name (e.g. Computer Science - A1):");
    if (!sectionName) return;

    try {
        const { error } = await supabase.from('classes').insert({ id: sectionId, name: sectionName });
        if (error) throw error;
        
        showToast("Section created successfully!");
        renderTimetableGrouped();
        openWeekEditor(sectionId);
    } catch (err) {
        showToast("Error creating section: " + err.message, true);
    }
};

window.closeWeekModal = () => {
    document.getElementById('week-modal').style.display = 'none';
};

window.openAddModal = async (id = null, prefillDate = null) => {
    editingId = id;
    const fields = SCHEMAS[currentTable];
    const container = document.getElementById('form-fields');
    document.getElementById('modal-title').textContent = id ? `Edit ${currentTable.slice(0,-1)}` : `New ${currentTable.slice(0,-1)}`;

    let existingData = prefillDate ? { holiday_date: prefillDate, specific_date: prefillDate, date: prefillDate } : {};
    if (id) {
        const { data } = await supabase.from(currentTable).select('*').eq('id', id).single();
        existingData = data || {};
    }

    let fieldHtml = '';
    // Add Range Support for Holidays/Exceptions
    if ((currentTable === 'holidays' || currentTable === 'schedule_exceptions') && !id) {
        fieldHtml += `
            <div class="form-group" style="margin-bottom:20px; border:1px solid var(--border); padding:10px; border-radius:10px; background:rgba(59,130,246,0.05);">
                <label style="display:flex; align-items:center; gap:8px; text-transform:none; cursor:pointer; color:var(--accent);">
                    <input type="checkbox" id="use-range" onchange="toggleRange(this.checked)"> Apply to Date Range?
                </label>
                <div id="range-inputs" style="display:none; margin-top:10px;">
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
                        <div><label style="font-size:0.6rem">End Date</label><input type="date" id="end-date" class="form-input"></div>
                    </div>
                    <p class="help-text">Select an End Date to apply this entry to every day between start and end.</p>
                </div>
            </div>`;
    }

    if (currentTable === 'timetables') {
        const { data: classList } = await supabase.from('classes').select('*');
        container.innerHTML = `
            <div style="text-align:center; padding:20px;">
                <div style="font-size:3rem; color:var(--accent); margin-bottom:20px;"><i class="fa-solid fa-calendar-week"></i></div>
                <h4 style="margin-bottom:10px;">Visual Schedule Creator</h4>
                <p style="font-size:0.8rem; color:var(--text-dim); margin-bottom:25px;">To add a new timetable, first select the section below. You will be redirected to the Visual Week Editor.</p>
                
                <div class="form-group" style="text-align:left;">
                    <label>Select Section</label>
                    <select id="section-redirect-picker" class="form-input" style="height:50px; font-size:1rem;">
                        <option value="">-- Choose a Section --</option>
                        ${(classList || []).map(c => `<option value="${c.id}">${c.id} (${c.name})</option>`).join('')}
                    </select>
                </div>
                
                <button class="btn-sm" style="width:100%; height:50px; justify-content:center; background:var(--accent); color:white; border:none; margin-top:20px; font-size:1rem;" 
                        onclick="const val = document.getElementById('section-redirect-picker').value; if(val) { closeAddModal(); openWeekEditor(val); } else { alert('Please pick a section'); }">
                    <i class="fa-solid fa-bolt"></i> Launch Visual Editor
                </button>
            </div>
        `;
        document.getElementById('add-modal').style.display = 'flex';
        return;
    }

    for (const f of fields) {
        let val = existingData[f] || '';
        if (typeof val === 'object' && f !== 'target_sections') val = JSON.stringify(val);

        const helpText = FIELD_HELP[f] ? `<p style="font-size:0.65rem; color:var(--text-dim); margin-top:4px; margin-bottom:12px; font-weight:400;">💡 ${FIELD_HELP[f]}</p>` : '';

        // Determine if field should be full width or half
        const isFull = f === 'target_sections' || f === 'description' || f === 'exam_name' || f === 'subject';
        const fieldWrapClass = isFull ? 'form-full' : '';

        if (f === 'target_sections') {
            const { data: classList } = await supabase.from('classes').select('id');
            const selected = Array.isArray(existingData[f]) ? existingData[f] : [];
            fieldHtml += `
                <div class="form-group ${fieldWrapClass}">
                    <label>Target Sections</label>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:5px; margin-top:5px; background:rgba(255,255,255,0.03); padding:10px; border-radius:10px; border:1px solid var(--border);">
                        ${(classList || []).map(c => `
                            <label style="display:flex; align-items:center; gap:8px; font-size:0.75rem; text-transform:none; cursor:pointer;">
                                <input type="checkbox" name="target_sections" value="${c.id}" ${selected.includes(c.id) ? 'checked' : ''}>
                                ${c.id}
                            </label>
                        `).join('')}
                    </div>
                    ${helpText}
                </div>`;
        } else if (f === 'affects_all_sections') {
            const checked = existingData[f] === true;
            fieldHtml += `
                <div class="form-group ${fieldWrapClass}">
                    <label style="display:flex; align-items:center; gap:10px; cursor:pointer; text-transform:none; font-size:0.85rem; color:var(--text);">
                        <input type="checkbox" name="affects_all_sections" ${checked ? 'checked' : ''} style="width:20px; height:20px;">
                        Global Holiday?
                    </label>
                    ${helpText}
                </div>`;
        } else if (f === 'action') {
            fieldHtml += `
                <div class="form-group ${fieldWrapClass}">
                    <label>Action Type</label>
                    <select name="action" class="form-input" required style="height: 50px;">
                        <option value="REPLACE" ${val === 'REPLACE' ? 'selected' : ''}>REPLACE (Swap Subject)</option>
                        <option value="CANCEL" ${val === 'CANCEL' ? 'selected' : ''}>CANCEL (Remove Class)</option>
                        <option value="ADD" ${val === 'ADD' ? 'selected' : ''}>ADD (Extra Class)</option>
                        <option value="RESCHEDULE" ${val === 'RESCHEDULE' ? 'selected' : ''}>RESCHEDULE</option>
                    </select>
                    ${helpText}
                </div>`;
        } else if (f === 'type' && currentTable === 'almanacs') {
            fieldHtml += `
                <div class="form-group ${fieldWrapClass}">
                    <label>Event Type</label>
                    <select name="type" class="form-input" required style="height: 50px;">
                        <option value="Classroom" ${val === 'Classroom' ? 'selected' : ''}>Classroom (Spell of Instruction, etc.)</option>
                        <option value="Holiday" ${val === 'Holiday' ? 'selected' : ''}>Holiday</option>
                        <option value="Exam" ${val === 'Exam' ? 'selected' : ''}>Exam (Midterms, Sem Ends)</option>
                        <option value="Event" ${val === 'Event' ? 'selected' : ''}>Event (College Fest, Sports)</option>
                    </select>
                    ${helpText}
                </div>`;
        } else {
            const label = HEADER_LABELS[f] || f.replace('_', ' ');
            const isDate = f.includes('date');
            const isRequired = f !== 'end_date';
            
            fieldHtml += `
                <div class="form-group ${fieldWrapClass}">
                    <label>${label}</label>
                    <div style="position: relative;">
                        <input type="${isDate ? 'date' : f.includes('time') ? 'time' : 'text'}" 
                               name="${f}" 
                               class="form-input" 
                               value="${val}" 
                               placeholder="Enter ${label.toLowerCase()}..."
                               ${f === 'id' && currentTable === 'classes' && id ? 'disabled' : ''} 
                               ${isRequired ? 'required' : ''}>
                        ${isDate ? `<i class="fa-solid fa-calendar-days" style="position: absolute; right: 15px; top: 50%; transform: translateY(-50%); color: var(--accent); pointer-events: none; opacity: 0.6;"></i>` : ''}
                    </div>
                    ${helpText}
                </div>`;
        }
    }
    container.innerHTML = `<div class="form-grid">${fieldHtml}</div>`;
    document.getElementById('add-modal').style.display = 'flex';
};

window.editRow = (id) => openAddModal(id);

window.closeAddModal = () => {
    editingId = null;
    document.getElementById('add-modal').style.display = 'none';
};

document.getElementById('add-row-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const payload = Object.fromEntries(formData.entries());
    
    // Auto-trim all strings to prevent "RESCHEDULE " (with space) errors
    Object.keys(payload).forEach(key => {
        if (typeof payload[key] === 'string') payload[key] = payload[key].trim();
    });

    // Handle array for target_sections
    if (currentTable === 'exam_schedules') {
        payload.target_sections = Array.from(formData.getAll('target_sections'));
    }
    
    // Handle JSON for periods (fallback)
    if (payload.periods && typeof payload.periods === 'string') {
        try { payload.periods = JSON.parse(payload.periods); } catch(e) {}
    }

    // Handle Range Saving
    const useRange = document.getElementById('use-range')?.checked;
    const endDate = document.getElementById('end-date')?.value;
    const startDate = payload.holiday_date || payload.specific_date || payload.date || payload.start_date;

    if (payload.end_date === '') {
        payload.end_date = null;
    }

    try {
        if (useRange && endDate && startDate < endDate) {
            const start = new Date(startDate);
            const end = new Date(endDate);
            const payloads = [];
            for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                const copy = { ...payload };
                const iso = d.toISOString().split('T')[0];
                if (copy.holiday_date) copy.holiday_date = iso;
                if (copy.specific_date) copy.specific_date = iso;
                if (copy.date) copy.date = iso;
                payloads.push(copy);
            }
            const { error } = await supabase.from(currentTable).insert(payloads);
            if (error) throw error;
        } else {
            let action;
            if (editingId) {
                action = supabase.from(currentTable).update(payload).eq('id', editingId);
            } else {
                action = supabase.from(currentTable).insert([payload]);
            }
            const { error } = await action;
            if (error) throw error;
        }
        
        // Auto-sync Almanac Holiday to Holidays Table
        if (currentTable === 'almanacs' && payload.type === 'Holiday' && !editingId) {
            const syncPayloads = [];
            const startD = new Date(payload.date);
            const endD = payload.end_date ? new Date(payload.end_date) : new Date(payload.date);
            
            for (let d = new Date(startD); d <= endD; d.setDate(d.getDate() + 1)) {
                syncPayloads.push({
                    holiday_date: d.toISOString().split('T')[0],
                    description: payload.title,
                    affects_all_sections: payload.affects_all_sections === 'on' || payload.affects_all_sections === true
                });
            }
            
            if (syncPayloads.length > 0) {
                const { error: syncErr } = await supabase.from('holidays').insert(syncPayloads);
                if (syncErr) console.warn("Failed to auto-sync to holidays:", syncErr);
            }
        }

        closeAddModal();
        renderTable();
        renderCalendar();
    } catch (err) {
        alert("Failed to save: " + err.message);
    }
});

window.toggleRange = (checked) => {
    document.getElementById('range-inputs').style.display = checked ? 'block' : 'none';
};

async function renderCalendar() {
    const grid = document.getElementById('calendar-grid');
    const label = document.getElementById('cal-month-year');
    if (!grid || !label) return;

    const y = currentCalDate.getFullYear();
    const m = currentCalDate.getMonth();
    label.textContent = currentCalDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    grid.innerHTML = '';
    ['S','M','T','W','T','F','S'].forEach(d => {
        grid.innerHTML += `<div class="cal-day-label">${d}</div>`;
    });

    const firstDay = new Date(y, m, 1).getDay();
    const lastDate = new Date(y, m + 1, 0).getDate();
    
    // Fetch events for markers
    const startStr = `${y}-${String(m+1).padStart(2,'0')}-01`;
    const endStr = `${y}-${String(m+1).padStart(2,'0')}-${lastDate}`;
    
    const [hols, exams] = await Promise.all([
        supabase.from('holidays').select('*').gte('holiday_date', startStr).lte('holiday_date', endStr),
        supabase.from('exam_schedules').select('*').gte('date', startStr).lte('date', endStr)
    ]);

    for (let i = 0; i < firstDay; i++) {
        grid.innerHTML += `<div class="cal-date other-month"></div>`;
    }

    for (let d = 1; d <= lastDate; d++) {
        const dateStr = `${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        const isToday = new Date().toDateString() === new Date(y, m, d).toDateString();
        
        const dayHols = hols.data?.filter(h => h.holiday_date === dateStr) || [];
        const dayExams = exams.data?.filter(e => e.date === dateStr) || [];
        
        const hasEvent = dayHols.length > 0 || dayExams.length > 0;
        const holidayClass = dayHols.length > 0 ? 'is-holiday' : '';
        const examClass = dayExams.length > 0 ? 'is-exam' : '';
        
        let tooltipHtml = '';
        if (hasEvent) {
            const names = [...dayHols.map(h => h.description), ...dayExams.map(e => e.exam_name)];
            tooltipHtml = `<div class="tooltip">${names.join('<br>')}</div>`;
        }

        grid.innerHTML += `
            <div class="cal-date ${isToday ? 'today' : ''} ${hasEvent ? 'has-event' : ''} ${holidayClass} ${examClass}" 
                 onclick="window.openAddModal(null, '${dateStr}')">
                ${d}
                ${tooltipHtml}
            </div>`;
    }
}

window.changeMonth = (delta) => {
    currentCalDate.setMonth(currentCalDate.getMonth() + delta);
    renderCalendar();
};

window.showUploadModal = () => {
    const section = document.getElementById('upload-section');
    section.style.display = section.style.display === 'none' ? 'block' : 'none';
};

window.processUpload = async () => {
    const text = document.getElementById('json-textarea').value;
    try {
        const payload = JSON.parse(text);
        const { error } = await supabase.from(currentTable).insert(Array.isArray(payload) ? payload : [payload]);
        if (error) throw error;
        
        alert("Import Successful!");
        document.getElementById('json-textarea').value = '';
        showUploadModal();
        renderTable();
    } catch (err) {
        alert("Upload Failed: " + err.message);
    }
};

window.deleteRow = async (id) => {
    if (!confirm('Permanently delete this record?')) return;
    try {
        const { error } = await supabase.from(currentTable).delete().eq('id', id);
        if (error) throw error;
        renderTable();
    } catch (err) {
        alert("Delete Failed: " + err.message);
    }
};

window.clearCurrentTable = async () => {
    if (!['holidays', 'schedule_exceptions', 'almanacs'].includes(currentTable)) return;
    if (!confirm(`⚠️ WARNING: This will permanently delete ALL entries in the '${currentTable}' table. Are you absolutely sure?`)) return;
    
    try {
        const { error } = await supabase.from(currentTable).delete().neq('id', '00000000-0000-0000-0000-000000000000'); // Delete everything
        if (error) throw error;
        
        showToast(`Cleared all entries from ${currentTable}!`);
        renderTable();
        renderCalendar();
    } catch (err) {
        showToast("Clear Failed: " + err.message, true);
    }
};

window.setAlmanacHeading = async () => {
    const title = prompt("Enter the semester/almanac heading (e.g. 'II Year I Semester - 2026-27'):");
    if (!title || !title.trim()) return;
    
    try {
        const { error } = await supabase.from('almanacs').insert([{
            title: title.trim(),
            type: 'Heading',
            start_date: new Date().toISOString().split('T')[0]
        }]);
        if (error) throw error;
        showToast("Almanac heading added!");
        renderTable();
    } catch (err) {
        showToast("Failed to add heading: " + err.message, true);
    }
};

async function cleanupExpiredExams() {
    const today = new Date().toISOString().split('T')[0];
    const { error } = await supabase.from('exam_schedules').delete().lt('date', today);
    if (error) console.error('Cleanup error:', error);
}

// ============ SEM END MANAGEMENT ============
let compiledSemResults = [];

window.runSemAnalytics = async () => {
    const singleRoll = document.getElementById('sem-single-roll').value.trim();
    const startInput = document.getElementById('sem-range-start').value.trim();
    const endInput = document.getElementById('sem-range-end').value.trim();
    const targetSem = document.getElementById('sem-target-name').value.trim().toUpperCase();
    
    let rollNumbers = [];
    
    if (singleRoll) {
        rollNumbers = [singleRoll];
    } else {
        if (!startInput || !endInput) return showToast("Please enter a Single Roll or Batch Range", true);
        
        // Parse range
        const partsS = startInput.split('-');
        const partsE = endInput.split('-');
        if (partsS.length < 2 || partsE.length < 2) return showToast("Invalid roll number format", true);
        
        const prefix = partsS.slice(0, -1).join('-');
        const nStart = parseInt(partsS[partsS.length - 1]);
        const nEnd = parseInt(partsE[partsE.length - 1]);
        
        if (isNaN(nStart) || isNaN(nEnd) || nStart > nEnd) return showToast("Invalid numeric range", true);
        
        const total = (nEnd - nStart) + 1;
        if (total > 150) return showToast("Max 150 students per batch", true);
        
        for (let i = nStart; i <= nEnd; i++) {
            rollNumbers.push(`${prefix}-${i.toString().padStart(3, '0')}`);
        }
    }

    const totalToFetch = rollNumbers.length;
    const btn = document.getElementById('sem-run-btn');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Fetching...';
    
    document.getElementById('sem-progress-container').style.display = 'block';
    document.getElementById('sem-stats-dashboard').style.display = 'grid';
    document.getElementById('sem-results-table-container').style.display = 'block';
    
    const tbody = document.querySelector('#sem-results-table tbody');
    tbody.innerHTML = '';
    compiledSemResults = [];
    
    updateSemStats();

    // Sleep helper for rate limiting
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    for (let index = 0; index < rollNumbers.length; index++) {
        const rollNumber = rollNumbers[index];
        
        // Update Progress UI
        const pct = Math.round(((index) / totalToFetch) * 100);
        document.getElementById('sem-progress-text').textContent = `Fetching ${rollNumber} (${index + 1} / ${totalToFetch})...`;
        document.getElementById('sem-progress-pct').textContent = `${pct}%`;
        document.getElementById('sem-progress-bar').style.width = `${pct}%`;
        document.getElementById('sem-progress-bar').style.background = 'var(--accent)';

        try {
            // Speed up: 600ms delay between requests
            if (index > 0) await sleep(600);
            
            const res = await fetch('/api/sem-results', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: rollNumber, password: rollNumber })
            });
            
            const data = await res.json();
            
            let rowObj = {
                roll: rollNumber,
                status: 'Success',
                sgpa: '-',
                cgpa: '-',
                backlogs: 0,
                remarks: '-'
            };

            if (!data.success || !data.data) {
                rowObj.status = 'Access Denied';
                rowObj.remarks = data.error || 'Password Changed / Not found';
            } else {
                const results = data.data;
                let targetData = null;
                
                if (targetSem) {
                    targetData = results.find(r => (r.semester || '').trim().toUpperCase() === targetSem);
                } else if (results.length > 0) {
                    targetData = results[results.length - 1]; // Latest
                }
                
                if (targetData) {
                    rowObj.sgpa = targetData.sgpa;
                    rowObj.cgpa = targetData.cgpa;
                    rowObj.remarks = targetData.semester;
                    
                    let backlogs = 0;
                    if (targetData.subjects) {
                        targetData.subjects.forEach(sub => {
                            if ((sub.result || '').toLowerCase().includes('fail') || sub.grade === 'F') {
                                backlogs++;
                            }
                        });
                    }
                    rowObj.backlogs = backlogs;
                } else {
                    rowObj.status = 'No Data';
                    rowObj.remarks = targetSem ? 'Semester not found' : 'No results published';
                }
            }

            compiledSemResults.push(rowObj);
            
            const isError = rowObj.status !== 'Success';
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td style="font-family:monospace; font-weight:700;">${rowObj.roll}</td>
                <td><span style="color:${isError ? 'var(--danger)' : 'var(--success)'}; font-size:0.8rem; font-weight:800;">${rowObj.status}</span></td>
                <td style="font-weight:800;">${rowObj.sgpa}</td>
                <td style="font-weight:800;">${rowObj.cgpa}</td>
                <td><span style="color:${rowObj.backlogs > 0 ? 'var(--danger)' : 'var(--text-dim)'}">${rowObj.backlogs}</span></td>
                <td style="font-size:0.8rem; color:var(--text-dim);">${rowObj.remarks}</td>
            `;
            tbody.appendChild(tr);
            
            updateSemStats();

        } catch (err) {
            console.error("Fetch error for " + rollNumber, err);
            compiledSemResults.push({ roll: rollNumber, status: 'Network Error', sgpa: '-', cgpa: '-', backlogs: 0, remarks: err.message });
        }
    }
    
    document.getElementById('sem-progress-text').textContent = "Analytics Extraction Complete!";
    document.getElementById('sem-progress-pct').textContent = "100%";
    document.getElementById('sem-progress-bar').style.width = "100%";
    document.getElementById('sem-progress-bar').style.background = "var(--success)";
    
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-play"></i> Run Analytics';
    showToast("Analytics extraction complete!");
};

function updateSemStats() {
    let totalSgpa = 0;
    let sgpaCount = 0;
    let highestSgpa = 0;
    let passedCount = 0;
    let totalBacklogStudents = 0;
    let validStudents = 0;

    compiledSemResults.forEach(r => {
        if (r.status === 'Success' && r.sgpa !== '-' && r.sgpa !== '0.00') {
            const val = parseFloat(r.sgpa);
            if (!isNaN(val)) {
                totalSgpa += val;
                sgpaCount++;
                if (val > highestSgpa) highestSgpa = val;
            }
            if (r.backlogs === 0) passedCount++;
            if (r.backlogs > 0) totalBacklogStudents++;
            validStudents++;
        }
    });

    const avg = sgpaCount > 0 ? (totalSgpa / sgpaCount).toFixed(2) : '0.00';
    const passPct = validStudents > 0 ? Math.round((passedCount / validStudents) * 100) : 0;

    document.getElementById('stat-avg-sgpa').textContent = avg;
    document.getElementById('stat-pass-pct').textContent = `${passPct}%`;
    document.getElementById('stat-high-sgpa').textContent = highestSgpa > 0 ? highestSgpa.toFixed(2) : '0.00';
    document.getElementById('stat-backlogs').textContent = totalBacklogStudents;
}

window.exportSemResultsCSV = () => {
    if (compiledSemResults.length === 0) return showToast("No data to export", true);
    
    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Roll Number,Status,SGPA,CGPA,Backlogs,Remarks\n";
    
    compiledSemResults.forEach(r => {
        const row = [r.roll, r.status, r.sgpa, r.cgpa, r.backlogs, `"${r.remarks}"`].join(",");
        csvContent += row + "\n";
    });
    
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `mvsr_analytics_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
};

init();
