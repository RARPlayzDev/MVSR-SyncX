<div align="center">

# ⚡ MVSR Sync v4.0

**The modern academic companion for MVSR Engineering College — powered by CampX, Skolo, and Supabase.**

[![Version](https://img.shields.io/badge/version-v4.0-f59e0b)]()
[![Built with](https://img.shields.io/badge/built%20with-Vanilla%20JS%20%2B%20Vite-38bdf8)]()
[![Backend](https://img.shields.io/badge/backend-Vercel%20Serverless-09090d)]()
[![Database](https://img.shields.io/badge/database-Supabase%20Postgres-10b981)]()

</div>

---

## ✨ Overview

MVSR Sync v4.0 is a fast, obsidian-themed single-page web app (and companion Android wrapper) built for MVSR Engineering College students. It unifies live **CampX** attendance, timetables, internal marks, assignments, fee ledgers, and **Skolo** semester results into a clean, mobile-first workspace.

## 🚀 Features

| Area | Highlights |
|---|---|
| 🏠 **Home** | Live attendance ring, today's classes, next-class card, class average delta, event countdown, and quick jump shortcuts |
| 📅 **Timetable** | Live CampX sessions with ✅/❌ attendance marks, CampX Academic Calendar + Supabase holiday/exam overrides, **blue** exam days & **green** holidays in both the slider and calendar modal |
| 📊 **Attendance** | Strict latest-semester tracking, Overall / Subjects / Semester-wise selector (`Sem 1`–`Sem N`), 75% cutoff bars, predictions, and **Attendance Booster** |
| 🔥 **Bunk Meter** | Safe-skip calculator, subject breakdown, and **What-If Simulator** (including 65% medical condonation mode) |
| 🗓 **Holiday Planner** | 3-state per-class simulator (`Nil` / `Attend` / `Bunk`) with live projected attendance delta (`▲` / `▼`) |
| 🎓 **Results** | **Semester End Marks** from Skolo (all available semesters, SGPA, credits, grades) + **Internal Marks (CIE)** from CampX with semester selector, lab-aware grading, and eye-icon Quiz/Assignment/Mid breakdown |
| 📚 **Learning Management** | Semester-scoped courses with live attendance overlay, **Assignments & Assessments** (upload/submit/remove submissions, view question papers & uploaded PDFs via Android-compatible proxy download) |
| 💳 **Fee Ledger & Dues** | Live CampX fee ledger, total pending due, exam fee notices, and recent payment receipts |
| 🎫 **Exam Hall Tickets** | Coming soon in Tools |
| 🧮 **GPA Calculator** | Semester & cumulative SGPA/CGPA planner |
| 🛠 **Admin Console** | `/admin` dashboard for maintenance mode, countdowns, announcements, timetable/holiday/exam overrides, and user/tool access control |
| 📱 **Android App Bridge** | Syncs live attendance, next class, and CIE summary directly to MVSR Sync native home screen widgets (`window.AndroidBridge`) |

## 🏗 Architecture

```
┌─────────────┐     REST/JSON     ┌──────────────────┐
│  Vite SPA   │ ────────────────► │ Vercel Serverless│
│ (vanilla JS)│                   │  /api/* (11 fns) │
└─────────────┘                   └───────┬──────────┘
                                          │
                  ┌───────────────────────┼───────────────────────┐
                  ▼                       ▼                       ▼
             CampX API                Skolo API               Supabase
     (auth, attendance, marks,     (sem-end results)     (holidays, exams,
      timetable, LMS, fees)                              announcements, config)
```

## 📡 Serverless API Routes (`api/` — 11 / 12 Hobby Cap)

| Route | Purpose |
|---|---|
| `POST /api/login` | CampX login, normalized student profile, and access control |
| `GET /api/attendance` | Latest-semester or explicit `?semNo=` attendance + `semNos` list |
| `GET /api/timetable` | CampX timetable + Academic Calendar with Supabase backup overrides |
| `GET /api/holidays` | Merged CampX Academic Calendar + Supabase holidays & exam schedules |
| `GET /api/marks` | CampX Internal Marks (CIE-1, CIE-2, Quiz, Assignment, Labs) with `?semNo=` support |
| `POST /api/sem-results` | Official Semester End Results from Skolo |
| `GET/POST /api/learning` | Courses, assignments (`upload`/`submit`/`delete`/`detail`), `proxy-pdf`, `fees` ledger, and `halltickets` |
| `GET /api/app-config` | Maintenance mode, countdown, and whitelist configuration |
| `/api/profile`, `/api/workspace`, `/api/secondary-attendance` | Supporting CampX endpoints |

## 🛠 Local Development

```bash
npm install
npm run test:wiring   # verify frontend/backend contracts & 12-function limit
npm run dev           # Vite dev server
npm run build         # production build (dist/)
```

## 📁 Project Structure

```
├── index.html          # Main SPA shell (v4.0 login + dashboard)
├── main.js             # Frontend state, views, simulators & Android bridge
├── style.css           # Obsidian glassmorphic design system
├── admin.html/.js      # Admin console & login
├── public/             # App icons & SVG favicon
├── api/
│   ├── _lib/campx.js   # Shared CampX HTTP client (excluded from function count)
│   └── *.js            # 11 Vercel serverless functions
├── scratch/_check_wiring.mjs
├── supabase_schema.sql
└── vite.config.js
```

## 🔒 Security Notes

- Credentials are never stored server-side; "Remember me" stays strictly on-device.
- Access control (bans, maintenance mode, and Holiday Planner whitelist) is enforced via Supabase configuration.

---

<div align="center"><sub>Built for MVSR Engineering College students</sub></div>
