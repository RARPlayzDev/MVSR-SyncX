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
                // Skolo expects usernameOrEmail and isMobile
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

        // 4. Get Semesters
        const courseYearRes = await api.get(`${currentBase}/domain/list/CourseYear?size=100&query=Course.courseId==${courseId}.and.isActive==true.order(sortOrder=ASC)`, {
            headers: { Authorization: `Bearer ${token}` }
        });

        const semesters = (courseYearRes.data && courseYearRes.data.data && courseYearRes.data.data.resultList ? courseYearRes.data.data.resultList : []).map(cy => ({
            id: cy.courseYearId,
            name: cy.courseYearName,
            semNo: cy.semNo,
            yearNo: cy.yearNo
        })).sort((a, b) => {
            if (a.yearNo !== b.yearNo) return a.yearNo - b.yearNo;
            return a.semNo - b.semNo;
        });

        // 5. Fetch results for each semester
        const allResults = [];

        for (const sem of semesters) {
            try {
                const url = `${currentBase}/getAllRecords/s_get_exam_student_results?in_flag=exam_std_result_detail&in_exam_id=0&in_college_id=${collegeId}&in_course_id=0&in_course_group_id=0&in_course_year_id=${sem.id}&in_std_id=${studentId}&in_regulation_id=0&in_ispass=0&in_subject_id=0&in_above_fail_subjects=0&in_below_credits=0`;
                const resultsRes = await api.get(url, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                const resData = resultsRes.data;
                if (!resData || !resData.data || !resData.data.result) {
                    continue;
                }
                // API returns result as [[...subjects...]] - a nested array
                let subjects = resData.data.result;
                if (Array.isArray(subjects) && subjects.length > 0 && Array.isArray(subjects[0])) {
                    subjects = subjects[0]; // Flatten: [[subj1, subj2]] -> [subj1, subj2]
                }
                if (subjects && Array.isArray(subjects) && subjects.length > 0) {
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

                    if (subjects && Array.isArray(subjects) && subjects.length > 0) {
                        // Use API SGPA/CGPA if available, otherwise calculate
                        const apiSgpa = subjects[0].sgpa;
                        const apiCgpa = subjects[0].cgpa;
                        const calculatedSgpa = totalCredits > 0 ? (totalPoints / totalCredits).toFixed(2) : '0.00';
                        const sgpa = (apiSgpa !== undefined && apiSgpa !== null) ? apiSgpa.toString() : calculatedSgpa;
                        const cgpa = (apiCgpa !== undefined && apiCgpa !== null) ? apiCgpa.toString() : sgpa;

                        allResults.push({
                            semester: (sem.name || '').trim(),
                            yearNo: sem.yearNo,
                            semNo: sem.semNo,
                            sgpa: sgpa,
                            cgpa: cgpa,
                            examMonth: subjects[0].exam_month_yr || '',
                            result: subjects[0].result || '',
                            status: hasFailed ? 'Fail' : 'Pass',
                            subjects: subjectsProcessed
                        });
                    }
                }
            } catch (err) {
                console.error(`Failed to fetch results for sem ${sem.name}:`, err.message);
                // Continue fetching other semesters even if one fails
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