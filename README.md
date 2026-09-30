<div align="center">

# ⚡ MVSR Sync — CampX Edition

**The premium academic companion for MVSR Engineering College — powered by the CampX platform.**

[![Status](https://img.shields.io/badge/status-live-success)]()
[![Built with](https://img.shields.io/badge/built%20with-Vanilla%20JS%20%2B%20Vite-blue)]()
[![Backend](https://img.shields.io/badge/backend-Vercel%20Serverless-black)]()
[![Database](https://img.shields.io/badge/database-Supabase%20Postgres-green)]()

</div>

---

## ✨ What is this?

A fast, glassmorphic single-page web app that gives MVSR students everything the official portals don't:
real-time attendance analytics, a live timetable with holidays/exams/schedule overrides, official
semester results, a smart bunk planner, and a full admin console — all in one place, on desktop and mobile.

## 🚀 Features

| Area | What you get |
|---|---|
| 🏠 **Home** | Attendance ring, classes today, next class, class average, today's schedule, event countdown |
| 📅 **Timetable** | Live CampX sessions per date, ✅/❌ per-class attendance marks, holidays (from admin), exam-day mode (classes suspended), schedule exceptions, whole-month instant caching |
| 📊 **Attendance** | Per-subject gauges, 75%/85% predictions, **Attendance Booster** simulator (classes/days → projected %) |
| 🔥 **Bunk Meter** | Safe-skip calculator, subject breakdown with colored bars, **What-If Calculator** (classes/days, medical condonation 65% mode) |
| 🎓 **Results** | Official semester results via the Skolo portal — per-subject grades, credits, SGPA, pass/fail badges |
| 📚 **Learning Management** | More Tools entry with course cards (+ attendance), assessments & course content — CampX LMS routes are auto-discovered at runtime, with attendance-derived courses as the fallback |
| 🧮 **CGPA/SGPA Calculator** | Weighted GPA planning with local persistence |
| 📣 **Announcements** | Admin-pushed banner notifications with dismiss |
| 🛠 **Admin Console** | Classes, timetables, schedule exceptions, holidays, exam schedules, announcements, user access control, global settings (maintenance mode, event countdown, final working day) |
| 🔐 **Remember Me** | Sessions auto-restore & silently re-login when CampX tokens expire; proper logout with prefilled credentials |
| 📱 **Mobile-first** | Bottom navigation, pinned calendar button, responsive glass UI, dark/light themes, full-page motion design |

## 🏗 Architecture

```
┌─────────────┐     REST/JSON     ┌──────────────────┐
│  Vite SPA   │ ────────────────► │ Vercel Serverless│
│ (vanilla JS)│                   │  /api/* routes   │
└─────────────┘                   └───────┬──────────┘
                                          │  ▼
                            ┌─────────────┼─────────────┐
                            ▼             ▼             ▼
                       CampX API      Skolo API     Supabase
                       (auth, attn,   (results)     (timetables, holidays,
                        timetable)                   exams, settings, users)
```

**Why the proxy?** CampX authenticates via signed session headers; the serverless layer handles
login, token lifecycle, and request attestation so the browser never touches raw credentials.

## 📡 API Routes

| Route | Purpose |
|---|---|
| `POST /api/login` | CampX JSON login → session token + normalized profile + access control |
| `GET /api/attendance` | Semester attendance (overall + per-subject) |
| `GET /api/timetable` | Date timetable: CampX sessions → admin exceptions → Supabase fallback, with holidays/exams & attendance marks |
| `GET /api/holidays` | Merged holiday + exam calendar data |
| `GET /api/app-config` | Admin-managed settings (maintenance, countdown, gates) |
| `POST /api/sem-results` | Official results via Skolo portal |
| `GET /api/learning` | Learning Management: probes CampX LMS course/assessment/content routes (404 = wrong guess, 200 = contract found) and falls back to attendance-derived courses |
| `/api/profile`, `/api/workspace`, `/api/marks`, `/api/secondary-attendance` | Supporting CampX endpoints |

## 🛠 Local Development

```bash
npm install
npm run dev        # frontend with hot reload
vercel dev         # full stack incl. /api routes
```

## ☁️ Deployment (Vercel)

1. Push to GitHub and import the repo in Vercel
2. No environment variables required — configuration is baked into the serverless layer
3. Run `supabase_schema.sql` once in your Supabase SQL editor
4. Manage content from `/admin` (login with an admin account from the `admin_users` table)

## 📁 Project Structure

```
├── index.html          # SPA shell (login + dashboard)
├── main.js             # app logic (views, caching, easter eggs)
├── style.css           # glassmorphic design system + motion design
├── admin.html/.js      # admin console
├── api/                # Vercel serverless routes
│   ├── _lib/campx.js   # shared CampX client (underscore = not deployed as a function)
│   └── *.js            # one route per data domain — max 12 (Vercel Hobby cap)
├── supabase_schema.sql # database schema
└── vite.config.js
```

## 🔒 Security Notes

- Passwords are **never stored** — Remember me keeps credentials only on your own device
- CampX session tokens auto-expire and are re-obtained transparently
- User access control (whitelist / ban / timeout) is enforced server-side at login

---

<div align="center"><sub>Built with 💜 for MVSR Engineering College students</sub></div>
