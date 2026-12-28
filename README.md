<div align="center">

# ⚡ MVSR Sync v4.0

**The complete academic companion for MVSR Engineering College — unifying CampX, Skolo, and Supabase into one fast, obsidian-themed workspace.**

[![Version](https://img.shields.io/badge/version-v4.0-f59e0b)]()
[![Frontend](https://img.shields.io/badge/frontend-Vanilla%20JS%20%2B%20Vite-38bdf8)]()
[![Backend](https://img.shields.io/badge/backend-Vercel%20Serverless%20(11%20fns)-09090d)]()
[![Database](https://img.shields.io/badge/database-Supabase%20Postgres-10b981)]()
[![Android](https://img.shields.io/badge/Android-WebView%20%2B%203%20Widgets-34d399)]()

</div>

---

## 📖 Table of Contents

- [Overview](#-overview)
- [Features in Detail](#-features-in-detail)
- [System Architecture](#-system-architecture)
- [Serverless API Reference (`api/`)](#-serverless-api-reference-api)
- [Android App & Home Screen Widgets](#-android-app--home-screen-widgets)
- [Local Development & Testing](#-local-development--testing)
- [Deployment (Vercel + Supabase)](#-deployment-vercel--supabase)
- [Project Structure](#-project-structure)
- [Security & Session Lifecycle](#-security--session-lifecycle)

---

## ✨ Overview

MVSR Sync v4.0 replaces slow, fragmented college portals with a responsive single-page application (SPA) and native Android companion. On boot, it hydrates instantly from a local snapshot while refreshing live data in the background, silently recovers expired CampX sessions when "Remember me" is enabled, and retries transient upstream errors automatically.

---

## 🚀 Features in Detail

### 1. 🏠 Home Dashboard
- **Live Attendance Ring**: Circular progress indicator showing overall percentage, attended/held ratio, and class-average comparison delta.
- **Today's Classes**: Real-time class list with slot-aware status badges (`Present`, `Absent`, `Scheduled`) — multiple periods of the same subject on the same day are evaluated per time slot so upcoming afternoon sessions never inherit earlier morning marks.
- **Next Class Hero**: Automatically resolves the currently ongoing or next upcoming class (or shows Holiday / Examination / Done-for-today state).
- **Announcements & Event Countdown**: Admin-managed campus banners and live countdown timer.

### 2. 📅 Timetable & Academic Calendar
- **Primary Source**: Fetches live CampX classroom timetables and Academic Calendar events (`fromDate`–`toDate`), never falling back to stale weekday schedules when no classes exist.
- **Supabase Backup & Overrides**: Supports admin-pushed schedule overrides, sudden holidays, and exam schedules stored in Supabase.
- **Color-Coded Date Slider & Calendar Modal**:
  - **Exam Days**: Highlighted in **blue** (`#38bdf8`) with exam paper details.
  - **Holidays**: Highlighted in **green** (`#34d399`).
  - **Per-Slot Attendance**: Displays confirmed Present/Absent icons once a class slot has concluded.

### 3. 📊 Attendance & Target Booster
- **Strict Latest-Semester Scoping**: Tracks your current active semester accurately without merging older semesters.
- **3 Views**:
  - **Overall**: Conducted, Attended, Missed counts, 75% & 85% requirement predictions, and **Attendance Booster**.
  - **Subjects**: Per-subject progress bars with a visual **75% cutoff marker** and click-through session history.
  - **Semester**: Switch between `Semester 1` through `Semester N` with per-semester caching.
- **Attendance Booster + Target % Goal**:
  - Simulate attending upcoming classes or full days (`≈ 6 classes/day`).
  - Enter any **Target %** (or tap `75%`, `80%`, `85%`, `90%` presets) to calculate the exact number of consecutive classes needed to reach your goal (or safe skips remaining if already above target).

### 4. 🔥 Bunk Meter & 🗓 Holiday Planner
- **Bunk Meter**: Safe-skip calculator (`75%` regular and `65%` medical condonation mode) with subject-level impact simulation.
- **Holiday Planner (Whitelist-Gated)**: Interactive calendar with a **3-state per-class simulator** (`Nil` / `Attend` / `Bunk`), bulk day actions (`Attend All`, `Bunk All`, `Reset`), and live net percentage delta (`▲` gain / `▼` drop) matched strictly by subject type (Theory vs Lab).

### 5. 🎓 Results (Skolo + CampX)
- **Semester End Marks (Skolo)**: Parallel fetching across all available semesters showing SGPA, credits, grades, and Pass/Fail status.
- **Internal Marks / CIE (CampX)**:
  - Semester selector (`#internal-sem-select`) with automatic fallback on initial load to the latest semester containing published marks.
  - Clean table (`Code | Subject | CIE-1 | CIE-2 | Total | Details`) with `LAB` badges and lab-specific max-mark grading.
  - Eye-icon modal displaying full **Quiz**, **Assignment**, and **Internal Examination** breakdowns.

### 6. 📚 Learning Management & Assignments
- **Semester-Scoped Courses**: Live course cards with faculty names, credits, Theory/Practical tags, and live attendance overlays.
- **Assignments & Assessments**:
  - Separates **Question Paper** (faculty attachment) from **Your Submission** (student upload).
  - Supports in-app PDF preview and Android WebView-compatible **Download PDF** via `/api/learning?action=proxy-pdf&download=1`.
  - Direct file upload, submission, and submission deletion against CampX.

### 7. 💳 Fee Ledger, 🎫 Hall Tickets & 🧮 GPA Calculator
- **Fee Ledger & Pending Dues**: Live integration with CampX `/ledgers/total-due`, `/ledgers/my-ledgers`, `/payments/my-payments`, and `/exam-fee/*` endpoints showing total due (`₹`), fee heads, exam fees, and recent payment receipts.
- **Exam Hall Tickets**: Listed in Tools (`COMING SOON`).
- **SGPA / CGPA Calculator**: Weighted credit-grade planner with local persistence.

### 8. 🛠 Admin Console (`/admin`)
- Manage Maintenance Mode (with animated mobile-friendly maintenance overlay & whitelist), event count-downs, Holiday Planner whitelist (`bunk_meter_restricted_to`), announcements, timetable overrides, holidays, exam schedules, and user access control.

---

## 🏗 System Architecture

```
┌───────────────────┐     HTTPS / JSON      ┌──────────────────────────────┐
│   Vite SPA        │ ────────────────────► │  Vercel Serverless Functions │
│ (index / main.js) │                       │  /api/* (11 of 12 Hobby cap) │
└────────┬──────────┘                       └──────────────┬───────────────┘
         │                                                 │
         │ JS AndroidBridge               ┌────────────────┼────────────────┐
         ▼                                ▼                ▼                ▼
┌───────────────────┐                CampX API         Skolo API         Supabase
│ Android Wrapper   │             (Auth, Attend,    (Sem-End Results)  (Config, Holidays,
│ + 3 Home Widgets  │              TT, Marks, LMS,                      Exams, Overrides,
└───────────────────┘              Fees Ledger)                         Announcements)
```

---

## 📡 Serverless API Reference (`api/`)

> **Note:** Vercel Hobby plan limits deployments to **12** serverless functions. `api/` uses **11** function files (`api/_lib/campx.js` is excluded via the leading underscore).

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/login` | `POST` | CampX authentication, profile normalization, and ban/whitelist enforcement |
| `/api/attendance` | `GET` | Strict latest-semester or explicit `?semNo=` attendance + `semNos` list |
| `/api/timetable` | `GET` | CampX classroom timetable & academic calendar + Supabase overrides |
| `/api/holidays` | `GET` | Merged CampX Academic Calendar + Supabase holidays and exam dates |
| `/api/marks` | `GET` | CampX Internal Marks (CIE-1, CIE-2, Quiz, Assignment, Labs) with `?semNo=` |
| `/api/sem-results` | `POST` | Official Semester End Results fetched in parallel from Skolo |
| `/api/learning` | `GET/POST` | Courses, assignments (`upload`/`submit`/`delete`/`detail`), `proxy-pdf`, `fees`, `halltickets` |
| `/api/app-config` | `GET` | Maintenance mode, countdowns, and Holiday Planner whitelist config |
| `/api/profile` | `GET` | CampX student profile |
| `/api/workspace` | `GET` | CampX workspace metadata |
| `/api/secondary-attendance` | `GET` | Per-classroom attendance fallback |

---

## 📱 Android App & Home Screen Widgets

The companion Android app (`mvsrmapp`) wraps the deployed web app in a native WebView with:
- **File Chooser Support**: Upload assignment PDFs directly from Android storage.
- **`window.AndroidBridge`**: Pushes live attendance %, exact counts, safe bunks, next class, and CIE averages to SharedPreferences.
- **3 Customizable Home Screen Widgets**: `MVSR Dashboard` (switchable Attendance / Timetable / Internal Marks), `MVSR Timetable`, and `MVSR Attendance` with auto-refresh and `WidgetConfigActivity`.

---

## 🛠 Local Development & Testing

```bash
# Install dependencies
npm install

# Run frontend/backend wiring checks & verify the 12-function Vercel cap
npm run test:wiring

# Start Vite dev server (frontend with hot reload)
npm run dev

# Build production bundle into dist/
npm run build
```

---

## ☁️ Deployment (Vercel + Supabase)

1. Push to GitHub and import the repository in Vercel.
2. Execute `supabase_schema.sql` once in your Supabase SQL Editor.
3. Configure any environment overrides if needed (see `.env.example`).
4. Access the admin console at `/admin` to manage holidays, overrides, maintenance mode, and whitelists.

---

## 📁 Project Structure

```
├── index.html                 # Main SPA shell (v4.0 login + dashboard)
├── main.js                    # Application state, views, simulators, caching & Android bridge
├── style.css                  # Obsidian glassmorphic design system & responsive mobile rules
├── admin.html / admin.js      # Admin console
├── admin-login.html / .js     # Admin authentication
├── public/                    # App icons (192/512/apple-touch-icon) & SVG favicon
├── api/
│   ├── _lib/campx.js          # Shared CampX HTTP client & session helpers
│   └── *.js                   # 11 Vercel serverless functions
├── scratch/_check_wiring.mjs  # Automated contract & wiring verification script
├── supabase_schema.sql        # Supabase database schema
├── vercel.json                # Vercel routing & headers
└── vite.config.js             # Vite build configuration
```

---

## 🔒 Security & Session Lifecycle

- **Zero Server-Side Password Storage**: "Remember me" stores encoded credentials only on the user's own device (`localStorage`) for silent token refresh when CampX tokens expire.
- **Transient Error Resilience**: `api()` automatically retries transient `502–504` / network errors once and triggers single-flight `silentRelogin()` on `401` responses.
- **Clean Logout**: Manual logout clears session tokens and cached snapshots (`campx_cache_att`, `campx_cache_tt`) while preserving prefill convenience unless overwritten.

---

<div align="center"><sub>Built for MVSR Engineering College students</sub></div>
