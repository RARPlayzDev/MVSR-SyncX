import axios from 'axios';
import https from 'https';
import { CAMPX_BASE, campxGet } from './_lib/campx.js';

const API_BASES = [
    'https://matrusri.skolo.in:8443/cms',
    'https://matrusri.skolo.in/cms'
];

export default async function(req, res) {
    res.setHeader('Access-Control-Allow-Credentials', true);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const { username, password } = req.body;
    const campxToken = req.headers['x-campx-token'] || null;
    const campxCookies = req.headers['x-campx-cookies'] || null;

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password required' });
    }

    // Helper to fetch external semester results from CampX (for semesters published on CampX)
    const fetchCampxExternal = async () => {
        if (!campxToken) return [];
        const out = [];
        try {
            const [ext1, ext2] = await Promise.all([
                campxGet(`${CAMPX_BASE}/student-api/student-results/external`, campxToken, { timeout: 9000, retries: 0, cookieString: campxCookies }).catch(() => null),
                campxGet(`${CAMPX_BASE}/exams/student-results/overall-external?rollNo=${encodeURIComponent(username)}`, campxToken, { timeout: 9000, retries: 0, cookieString: campxCookies }).catch(() => null)
            ]);
            const rawList = [];
            for (const src of [ext1?.data ?? ext1, ext2?.results ?? ext2?.data ?? ext2]) {
                if (Array.isArray(src)) rawList.push(...src);
                else if (src && Array.isArray(src.semesters)) rawList.push(...src.semesters);
                else if (src && Array.isArray(src.results)) rawList.push(...src.results);
            }
            for (const semObj of rawList) {
                if (!semObj || typeof semObj !== 'object') continue;
                const subjs = semObj.subjects || semObj.courses || semObj.externalResults || [];
                if (!Array.isArray(subjs) || !subjs.length) continue;
                const semNo = Number(semObj.semNo || semObj.semesterNo || 1);
                const yearNo = Math.ceil(semNo / 2);
                const yrRoman = yearNo === 1 ? 'I' : yearNo === 2 ? 'II' : yearNo === 3 ? 'III' : 'IV';
                const smRoman = (semNo % 2 === 1) ? 'I' : 'II';
                const semName = semObj.semesterName || semObj.name || `${yrRoman} YEAR ${smRoman} SEM`;

                let hasFailed = false;
                const subjectsProcessed = subjs.map(s => {
                    const grade = s.grade || s.letterGrade || '-';
                    const result = (s.result || s.status || (String(grade).toUpperCase() === 'F' ? 'Fail' : 'Pass')).toString();
                    if (result.toLowerCase().includes('fail') || String(grade).toUpperCase() === 'F') hasFailed = true;
                    return {
                        code: s.subjectCode || s.courseCode || s.code || 'N/A',
                        name: s.subjectName || s.courseName || s.name || 'Unknown Subject',
                        credits: parseFloat(s.credits || s.subjectCredits) || 0,
                        grade,
                        points: parseFloat(s.gradePoints || s.points) || 0,
                        result
                    };
                });
                out.push({
                    semester: semName.trim(),
                    yearNo,
                    semNo: semNo % 2 === 0 ? 2 : 1,
                    sgpa: semObj.sgpa != null ? String(semObj.sgpa) : '0.00',
                    cgpa: semObj.cgpa != null ? String(semObj.cgpa) : (semObj.sgpa != null ? String(semObj.sgpa) : '0.00'),
                    examMonth: semObj.examMonth || semObj.monthYear || '',
                    result: hasFailed ? 'Fail' : 'Pass',
                    status: hasFailed ? 'Fail' : 'Pass',
                    subjects: subjectsProcessed
                });
            }
        } catch (e) {
            console.warn('[campx-external] fetch warning:', e.message);
        }
        return out;
    };

    const campxPromise = fetchCampxExternal();

    // Create axios instance for Skolo
    const api = axios.create({
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            'Accept': 'application/json, text/plain, */*',
            'X-Requested-With': 'XMLHttpRequest',
            'Origin': 'https://matrusri.skolo.in',
            'Referer': 'https://matrusri.skolo.in/'
        },
        timeout: 25000
    });

    let token = null;
    let currentBase = API_BASES[0];

    try {
        // 1. Login to Skolo
        let loggedIn = false;
        for (const base of API_BASES) {
            try {
                const loginRes = await api.post(`${base}/api/auth/login`, {
                    usernameOrEmail: username,
                    password: password,
                    isMobile: false
                });

                if (loginRes.data.success && loginRes.data.data) {
                    currentBase = base;
                    token = loginRes.data.data;
                    loggedIn = true;
                    break;
                }
            } catch (e) {
                // Keep trying other bases
            }
        }

        if (!loggedIn || !token) {
            const campxResults = await campxPromise;
            if (campxResults.length > 0) {
                return res.status(200).json({ success: true, data: campxResults });
            }
            return res.status(401).json({ error: 'Invalid credentials or portal down' });
        }

        // 2. Get User ID
        const authRes = await api.get(`${currentBase}/api/authorization?isMobile=false`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const userId = authRes.data.data.userId;

        // 3. Get Student ID
        const studentDetailRes = await api.get(`${currentBase}/studentdetail?userId=${userId}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const studentData = studentDetailRes.data.data;
        const studentId = studentData.studentId;
        const courseId = studentData.courseId || (studentData.course ? studentData.course.courseId : 0);
        const collegeId = studentData.collegeId || (studentData.college ? studentData.college.collegeId : 0);

        if (!studentId || !courseId || !collegeId) {
            const campxResults = await campxPromise;
            if (campxResults.length > 0) {
                return res.status(200).json({ success: true, data: campxResults });
            }
            return res.status(404).json({ error: 'Could not identify your college or course from your profile.' });
        }

        // 4. Get ALL Semesters/CourseYears (without isActive==true restriction)
        let semesters = [];
        try {
            const courseYearRes = await api.get(`${currentBase}/domain/list/CourseYear?size=100&query=Course.courseId==${courseId}.order(sortOrder=ASC)`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            semesters = (courseYearRes.data && courseYearRes.data.data && courseYearRes.data.data.resultList ? courseYearRes.data.data.resultList : []).map(cy => ({
                id: cy.courseYearId,
                name: cy.courseYearName,
                semNo: cy.semNo,
                yearNo: cy.yearNo
            })).sort((a, b) => {
                if (a.yearNo !== b.yearNo) return a.yearNo - b.yearNo;
                return a.semNo - b.semNo;
            });
        } catch (cyErr) {
            console.warn('[skolo] CourseYear list failed:', cyErr.message);
        }

        function processSubjectGroup(semName, yearNo, semNo, subjects) {
            if (!Array.isArray(subjects) || !subjects.length) return null;
            let totalCredits = 0;
            let totalPoints = 0;
            let hasFailed = false;

            const subjectsProcessed = subjects.map(s => {
                const credits = parseFloat(s.credits) || parseFloat(s.subjectCredits) || 0;
                const gradePoints = parseFloat(s.grade_points) || parseFloat(s.gradePoints) || 0;
                const result = (s.subject_result || s.result || 'N/A').toString();
                if (result.toLowerCase().includes('fail')) {
                    hasFailed = true;
                }
                totalCredits += credits;
                totalPoints += (credits * gradePoints);

                return {
                    code: s.subject_code || s.subjectCode || 'N/A',
                    name: s.subject_name || s.subjectName || 'Unknown Subject',
                    credits: credits,
                    grade: s.grade || s.gradeName || '-',
                    points: gradePoints,
                    result: result
                };
            });

            const apiSgpa = subjects[0].sgpa;
            const apiCgpa = subjects[0].cgpa;
            const calculatedSgpa = totalCredits > 0 ? (totalPoints / totalCredits).toFixed(2) : '0.00';
            const sgpa = (apiSgpa !== undefined && apiSgpa !== null) ? apiSgpa.toString() : calculatedSgpa;
            const cgpa = (apiCgpa !== undefined && apiCgpa !== null) ? apiCgpa.toString() : sgpa;

            return {
                semester: semName.trim(),
                yearNo: yearNo || 1,
                semNo: semNo || 1,
                sgpa: sgpa,
                cgpa: cgpa,
                examMonth: subjects[0].exam_month_yr || subjects[0].examMonthYr || '',
                result: subjects[0].result || '',
                status: hasFailed ? 'Fail' : 'Pass',
                subjects: subjectsProcessed
            };
        }

        const allResults = [];
        const seenSemesters = new Set();

        // 5a. Fetch ALL semesters in PARALLEL (prevents Vercel timeout on multi-semester fetch)
        if (semesters.length > 0) {
            const semResponses = await Promise.allSettled(
                semesters.filter(s => s.id).map(async (sem) => {
                    const url = `${currentBase}/getAllRecords/s_get_exam_student_results?in_flag=exam_std_result_detail&in_exam_id=0&in_college_id=${collegeId}&in_course_id=0&in_course_group_id=0&in_course_year_id=${sem.id}&in_std_id=${studentId}&in_regulation_id=0&in_ispass=0&in_subject_id=0&in_above_fail_subjects=0&in_below_credits=0`;
                    const resultsRes = await api.get(url, { headers: { Authorization: `Bearer ${token}` } });
                    let subjects = resultsRes.data?.data?.result;
                    if (Array.isArray(subjects) && subjects.length > 0 && Array.isArray(subjects[0])) {
                        subjects = subjects[0];
                    }
                    return { sem, subjects };
                })
            );

            for (const r of semResponses) {
                if (r.status !== 'fulfilled') continue;
                const { sem, subjects } = r.value;
                if (subjects && Array.isArray(subjects) && subjects.length > 0) {
                    const norm = (sem.name || '').trim().toUpperCase();
                    if (!seenSemesters.has(norm)) {
                        seenSemesters.add(norm);
                        const processed = processSubjectGroup(sem.name, sem.yearNo, sem.semNo, subjects);
                        if (processed) allResults.push(processed);
                    }
                }
            }
        }

        // 5b. Also check universal query (in_course_year_id=0) in case any semester wasn't listed in CourseYear
        try {
            const allUrl = `${currentBase}/getAllRecords/s_get_exam_student_results?in_flag=exam_std_result_detail&in_exam_id=0&in_college_id=${collegeId}&in_course_id=0&in_course_group_id=0&in_course_year_id=0&in_std_id=${studentId}&in_regulation_id=0&in_ispass=0&in_subject_id=0&in_above_fail_subjects=0&in_below_credits=0`;
            const allRes = await api.get(allUrl, { headers: { Authorization: `Bearer ${token}` } });
            let allSubjs = allRes.data?.data?.result;
            if (Array.isArray(allSubjs) && allSubjs.length > 0 && Array.isArray(allSubjs[0])) {
                allSubjs = allSubjs[0];
            }
            if (Array.isArray(allSubjs) && allSubjs.length > 0) {
                const groups = {};
                for (const sub of allSubjs) {
                    const semName = sub.course_year_name || sub.courseYearName || sub.sem_name || sub.semName || (sub.exam_month_yr ? `Exam (${sub.exam_month_yr})` : 'Semester Results');
                    (groups[semName] = groups[semName] || []).push(sub);
                }
                for (const [name, subList] of Object.entries(groups)) {
                    const norm = name.trim().toUpperCase();
                    if (!seenSemesters.has(norm)) {
                        seenSemesters.add(norm);
                        const processed = processSubjectGroup(name, 1, 1, subList);
                        if (processed) allResults.push(processed);
                    }
                }
            }
        } catch (e) {
            console.warn('[skolo] in_course_year_id=0 fallback warning:', e.message);
        }

        // 6. Merge any external semester results from CampX (e.g. newer semesters migrated from Skolo to CampX)
        const campxResults = await campxPromise;
        for (const cr of campxResults) {
            const norm = (cr.semester || '').trim().toUpperCase();
            if (!seenSemesters.has(norm)) {
                seenSemesters.add(norm);
                allResults.push(cr);
            }
        }

        allResults.sort((a, b) => ((a.yearNo || 0) - (b.yearNo || 0)) || ((a.semNo || 0) - (b.semNo || 0)));

        return res.status(200).json({
            success: true,
            data: allResults
        });

    } catch (error) {
        console.error('Error fetching semester results:', error.message);
        const campxResults = await campxPromise.catch(() => []);
        if (campxResults.length > 0) {
            return res.status(200).json({ success: true, data: campxResults });
        }
        return res.status(500).json({ error: 'Failed to fetch results. Skolo API might be down or changed.' });
    }
}
