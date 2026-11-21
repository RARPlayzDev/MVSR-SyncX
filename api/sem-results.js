import axios from 'axios';
import https from 'https';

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

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password required' });
    }

    // Create axios instance
    const api = axios.create({
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            'Accept': 'application/json, text/plain, */*',
            'X-Requested-With': 'XMLHttpRequest',
            'Origin': 'https://matrusri.skolo.in',
            'Referer': 'https://matrusri.skolo.in/'
        },
        timeout: 45000
    });

    let token = null;
    let currentBase = API_BASES[0];

    try {
        // 1. Login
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
            return res.status(404).json({ error: 'Could not identify your college or course from your profile.' });
        }

        // 4. Get ALL Semesters/CourseYears (removed isActive==true restriction to fetch all past semesters)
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
            console.warn('[skolo] CourseYear list failed, trying fallback:', cyErr.message);
        }

        // Fallback: If no semesters found, seed with standard semesters
        if (!semesters.length) {
            for (let y = 1; y <= 4; y++) {
                for (let s = 1; s <= 2; s++) {
                    const roman = y === 1 ? 'I' : y === 2 ? 'II' : y === 3 ? 'III' : 'IV';
                    const semRoman = s === 1 ? 'I' : 'II';
                    semesters.push({
                        id: 0,
                        name: `${roman} YEAR ${semRoman} SEM`,
                        semNo: s,
                        yearNo: y
                    });
                }
            }
        }

        // Helper to process subjects list into unified semester object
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

        // 5a. Query universal student result (in_course_year_id=0) to catch all completed terms
        try {
            const allUrl = `${currentBase}/getAllRecords/s_get_exam_student_results?in_flag=exam_std_result_detail&in_exam_id=0&in_college_id=${collegeId}&in_course_id=0&in_course_group_id=0&in_course_year_id=0&in_std_id=${studentId}&in_regulation_id=0&in_ispass=0&in_subject_id=0&in_above_fail_subjects=0&in_below_credits=0`;
            const allRes = await api.get(allUrl, { headers: { Authorization: `Bearer ${token}` } });
            let allSubjs = allRes.data?.data?.result;
            if (Array.isArray(allSubjs) && allSubjs.length > 0 && Array.isArray(allSubjs[0])) {
                allSubjs = allSubjs[0];
            }
            if (Array.isArray(allSubjs) && allSubjs.length > 0) {
                // Group by course_year_name or sem
                const groups = {};
                for (const sub of allSubjs) {
                    const semName = sub.course_year_name || sub.courseYearName || sub.sem_name || sub.semName || 'Semester Results';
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
            console.warn('[skolo] in_course_year_id=0 query failed, continuing semester iteration:', e.message);
        }

        // 5b. Fetch results for each semester individually
        for (const sem of semesters) {
            if (!sem.id) continue;
            try {
                const url = `${currentBase}/getAllRecords/s_get_exam_student_results?in_flag=exam_std_result_detail&in_exam_id=0&in_college_id=${collegeId}&in_course_id=0&in_course_group_id=0&in_course_year_id=${sem.id}&in_std_id=${studentId}&in_regulation_id=0&in_ispass=0&in_subject_id=0&in_above_fail_subjects=0&in_below_credits=0`;
                const resultsRes = await api.get(url, { headers: { Authorization: `Bearer ${token}` } });
                let subjects = resultsRes.data?.data?.result;
                if (Array.isArray(subjects) && subjects.length > 0 && Array.isArray(subjects[0])) {
                    subjects = subjects[0];
                }
                if (subjects && Array.isArray(subjects) && subjects.length > 0) {
                    const norm = (sem.name || '').trim().toUpperCase();
                    if (!seenSemesters.has(norm)) {
                        seenSemesters.add(norm);
                        const processed = processSubjectGroup(sem.name, sem.yearNo, sem.semNo, subjects);
                        if (processed) allResults.push(processed);
                    }
                }
            } catch (err) {
                console.error(`Failed to fetch results for sem ${sem.name}:`, err.message);
            }
        }

        return res.status(200).json({
            success: true,
            data: allResults
        });

    } catch (error) {
        console.error('Error fetching semester results:', error.message);
        return res.status(500).json({ error: 'Failed to fetch results. Skolo API might be down or changed.' });
    }
}
