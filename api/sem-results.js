import { CAMPX_BASE, campxGet } from './_lib/campx.js';

export default async function(req, res) {
    res.setHeader('Access-Control-Allow-Credentials', true);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    const token = req.headers['x-campx-token'] || req.body?.token || req.query?.token;
    const cookieString = req.headers['x-campx-cookies'] || null;
    if (!token) {
        return res.status(401).json({ error: 'No CampX session token provided. Please sign in again.' });
    }

    const rollNo = req.body?.username || req.query?.rollNo || '';

    try {
        // Fetch external semester results + profile in parallel from CampX ONLY
        const [ext1, ext2, prof] = await Promise.all([
            campxGet(`${CAMPX_BASE}/student-api/student-results/external`, token, { timeout: 10000, retries: 0, cookieString }).catch(() => null),
            rollNo
                ? campxGet(`${CAMPX_BASE}/exams/student-results/overall-external?rollNo=${encodeURIComponent(rollNo)}`, token, { timeout: 10000, retries: 0, cookieString }).catch(() => null)
                : Promise.resolve(null),
            campxGet(`${CAMPX_BASE}/student-api/students/my-profile`, token, { timeout: 8000, retries: 0, cookieString }).catch(() => null)
        ]);

        const rawList = [];
        const pushList = (src) => {
            if (!src) return;
            if (Array.isArray(src)) rawList.push(...src);
            else if (Array.isArray(src.semesters)) rawList.push(...src.semesters);
            else if (Array.isArray(src.results)) rawList.push(...src.results);
            else if (Array.isArray(src.externalResults)) rawList.push(...src.externalResults);
        };

        pushList(ext1?.data ?? ext1);
        pushList(ext2?.results ?? ext2?.data ?? ext2);
        pushList(prof?.data?.externalResults ?? prof?.externalResults);

        const seenBySemKey = new Map();
        const allResults = [];

        for (const semObj of rawList) {
            if (!semObj || typeof semObj !== 'object') continue;
            const subjs = semObj.subjects || semObj.courses || semObj.externalResults || semObj.subjectResults || [];
            if (!Array.isArray(subjs) || !subjs.length) continue;

            const rawSemNo = Number(semObj.semNo || semObj.semesterNo || semObj.semester || 0);
            const yearNo = semObj.yearNo ? Number(semObj.yearNo) : (rawSemNo > 0 ? Math.ceil(rawSemNo / 2) : 1);
            const semInYear = rawSemNo > 0 ? (rawSemNo % 2 === 0 ? 2 : 1) : (semObj.semInYear || 1);
            const yrRoman = yearNo === 1 ? 'I' : yearNo === 2 ? 'II' : yearNo === 3 ? 'III' : 'IV';
            const smRoman = semInYear === 1 ? 'I' : 'II';
            const semName = (semObj.semesterName || semObj.name || `${yrRoman} YEAR ${smRoman} SEM`).trim();

            // Strict deduplication key so one semester NEVER renders twice
            const dedupKey = rawSemNo > 0 ? `SEM_${rawSemNo}` : semName.toUpperCase().replace(/\s+/g, ' ');
            if (seenBySemKey.has(dedupKey)) continue;

            let hasFailed = false;
            let totalCredits = 0;
            let totalPoints = 0;

            const subjectsProcessed = subjs.map(s => {
                const grade = String(s.grade || s.letterGrade || s.gradeName || '-');
                const credits = parseFloat(s.credits || s.subjectCredits) || 0;
                const points = parseFloat(s.gradePoints || s.grade_points || s.points) || 0;
                const result = String(s.result || s.subjectResult || s.status || (grade.toUpperCase() === 'F' ? 'Fail' : 'Pass'));
                if (result.toLowerCase().includes('fail') || grade.toUpperCase() === 'F') {
                    hasFailed = true;
                }
                totalCredits += credits;
                totalPoints += (credits * points);

                return {
                    code: String(s.subjectCode || s.subject_code || s.courseCode || s.code || 'N/A'),
                    name: String(s.subjectName || s.subject_name || s.courseName || s.name || 'Unknown Subject'),
                    credits,
                    grade,
                    points,
                    result
                };
            });

            const calcSgpa = totalCredits > 0 ? (totalPoints / totalCredits).toFixed(2) : '0.00';
            const sgpa = semObj.sgpa != null ? String(semObj.sgpa) : calcSgpa;
            const cgpa = semObj.cgpa != null ? String(semObj.cgpa) : sgpa;

            const entry = {
                semester: semName,
                yearNo,
                semNo: rawSemNo || ((yearNo - 1) * 2 + semInYear),
                sgpa,
                cgpa,
                examMonth: semObj.examMonth || semObj.monthYear || '',
                result: hasFailed ? 'Fail' : 'Pass',
                status: hasFailed ? 'Fail' : 'Pass',
                subjects: subjectsProcessed
            };

            seenBySemKey.set(dedupKey, entry);
            allResults.push(entry);
        }

        allResults.sort((a, b) => (a.semNo || 0) - (b.semNo || 0));

        return res.status(200).json({
            success: true,
            data: allResults
        });
    } catch (error) {
        console.error('[sem-results] CampX fetch error:', error.message);
        return res.status(500).json({ error: 'Failed to fetch semester results from CampX.' });
    }
}
