-- ============================================================
-- MVSR Sync (CampX Edition) — Supabase schema
-- Run this in the Supabase SQL editor once for the connected project.
-- v1.0
-- ============================================================

-- 1. Announcements (global push messages shown in the app)
CREATE TABLE IF NOT EXISTS public.announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    type VARCHAR(50) DEFAULT 'info', -- 'info', 'warning', 'alert'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    read_count INTEGER DEFAULT 0
);

-- 2. Almanac (holidays / exams / events shown in the calendar)
CREATE TABLE IF NOT EXISTS public.almanacs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    type VARCHAR(50) DEFAULT 'Holiday', -- 'Classroom', 'Holiday', 'Exam', 'Event'
    start_date DATE NOT NULL,
    end_date DATE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. App settings (single-row global config)
CREATE TABLE IF NOT EXISTS public.app_settings (
    id TEXT PRIMARY KEY DEFAULT 'global',
    whitelist_enabled BOOLEAN DEFAULT false,
    countdown_enabled BOOLEAN DEFAULT false,
    countdown_target TIMESTAMPTZ,
    countdown_title VARCHAR(255) DEFAULT 'Upcoming Event',
    final_working_day DATE,
    maintenance_enabled BOOLEAN DEFAULT false,
    maintenance_start TIMESTAMPTZ,
    maintenance_end TIMESTAMPTZ
);
INSERT INTO public.app_settings (id) VALUES ('global') ON CONFLICT DO NOTHING;

-- 4. User access control (whitelist / bans / timeouts)
CREATE TABLE IF NOT EXISTS public.users_access (
    roll_number VARCHAR(100) PRIMARY KEY,
    name VARCHAR(255),
    section VARCHAR(255),
    email VARCHAR(255),
    app_access BOOLEAN DEFAULT false,
    status VARCHAR(50) DEFAULT 'allowed', -- 'allowed', 'banned', 'restricted'
    timeout_until TIMESTAMPTZ,
    last_login TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.users_access ADD COLUMN IF NOT EXISTS email VARCHAR(255);
ALTER TABLE public.users_access ADD COLUMN IF NOT EXISTS app_access BOOLEAN DEFAULT false;

-- 4b. Invite-only Native App Access Requests
CREATE TABLE IF NOT EXISTS public.app_access_requests (
    roll_number VARCHAR(100) PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    name VARCHAR(255),
    status VARCHAR(50) DEFAULT 'pending', -- 'pending', 'allowed', 'rejected'
    created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.app_access_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "public insert app_access_requests" ON public.app_access_requests;
CREATE POLICY "public insert app_access_requests" ON public.app_access_requests FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "public read app_access_requests" ON public.app_access_requests;
CREATE POLICY "public read app_access_requests" ON public.app_access_requests FOR SELECT USING (true);
DROP POLICY IF EXISTS "public update app_access_requests" ON public.app_access_requests;
CREATE POLICY "public update app_access_requests" ON public.app_access_requests FOR UPDATE USING (true);

-- 5. Classes / sections (used by timetable + schedule exceptions)
CREATE TABLE IF NOT EXISTS public.classes (
    id VARCHAR(100) PRIMARY KEY,
    name VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Timetables (per section per day, periods stored as JSON)
CREATE TABLE IF NOT EXISTS public.timetables (
    id SERIAL PRIMARY KEY,
    class_id VARCHAR(100) REFERENCES public.classes(id),
    day_of_week VARCHAR(20),
    periods JSONB DEFAULT '{}',
    UNIQUE(class_id, day_of_week)
);

-- 7. Schedule exceptions (daily overrides: CANCEL / REPLACE / ADD)
CREATE TABLE IF NOT EXISTS public.schedule_exceptions (
    id SERIAL PRIMARY KEY,
    class_id VARCHAR(100) REFERENCES public.classes(id),
    specific_date DATE NOT NULL,
    action VARCHAR(20) DEFAULT 'REPLACE',
    time_slot VARCHAR(60),
    subject VARCHAR(255),
    room VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. Exam schedules (replace regular timetable on those days)
CREATE TABLE IF NOT EXISTS public.exam_schedules (
    id SERIAL PRIMARY KEY,
    exam_name VARCHAR(255),
    date DATE NOT NULL,
    subject VARCHAR(255),
    start_time TIME,
    end_time TIME,
    room VARCHAR(100),
    target_sections TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. Admin users (email + password — replace with Supabase Auth for production)
CREATE TABLE IF NOT EXISTS public.admin_users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. Feedback reports
CREATE TABLE IF NOT EXISTS public.feedback_reports (
    id SERIAL PRIMARY KEY,
    user_roll VARCHAR(100),
    type VARCHAR(50),
    message TEXT,
    status VARCHAR(50) DEFAULT 'open',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ---- RLS (open read for student-facing data; admin management relies on table policies) ----
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.almanacs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timetables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read announcements" ON public.announcements;
CREATE POLICY "public read announcements" ON public.announcements FOR SELECT USING (true);
DROP POLICY IF EXISTS "public read almanacs" ON public.almanacs;
CREATE POLICY "public read almanacs" ON public.almanacs FOR SELECT USING (true);
DROP POLICY IF EXISTS "public read timetables" ON public.timetables;
CREATE POLICY "public read timetables" ON public.timetables FOR SELECT USING (true);
DROP POLICY IF EXISTS "public read schedule_exceptions" ON public.schedule_exceptions;
CREATE POLICY "public read schedule_exceptions" ON public.schedule_exceptions FOR SELECT USING (true);
DROP POLICY IF EXISTS "public read exam_schedules" ON public.exam_schedules;
CREATE POLICY "public read exam_schedules" ON public.exam_schedules FOR SELECT USING (true);