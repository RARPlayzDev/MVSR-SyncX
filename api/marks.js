import { CAMPX_BASE, campxGet, pick } from './_lib/campx.js';

// Internal Marks & Continuous Internal Evaluation (CIE) endpoint
// Uses official CampX endpoints discovered from the CampX app:
// - /student-api/student-results/my-internal-marks
// - /student-api/student-results/assessments/overall-marks?semNo=...
// - /student-api/student-results/assessments?semNo=...
// - /student-api/students/my-profile
// - /student-api/student-results/external & /student-api/student-results/backlogs
const INTERNAL_MARKS_PATHS = [
  '/student-api/student-results/my-internal-marks',
  '/student-api/student-results/assessments/overall-marks',
  '/student-api/student-results/assessments',
  '/student-api/student-marks/my-sessional-marks',
  '/student-api/student-marks/my-marks'
];

export default async function (req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.headers['x-campx-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No CampX session token provided' });

  const semesterQuery = req.query.semester || req.query.semNo || '';
  const explicitSem = req.query.explicit === '1' || req.query.explicit === 'true';
  const cookieString = req.headers['x-campx-cookies'] || req.headers['x-campx-cookie'] || null;

  // 1. Fetch Student Profile, Internal Marks (all-sem + sem-specific + overall-marks), External Results, and Backlogs in parallel
  const [profileRes, internalAllRes, internalSemRes, overallMarksRes, externalRes, backlogsRes] = await Promise.all([
    campxGet(`${CAMPX_BASE}/student-api/students/my-profile`, token, { timeout: 10000, retries: 0, cookieString })
      .catch(() => campxGet(`${CAMPX_BASE}/students/my-profile`, token, { timeout: 10000, retries: 0, cookieString }))
      .catch(() => null),
    campxGet(`${CAMPX_BASE}/student-api/student-results/my-internal-marks`, token, { timeout: 12000, retries: 0, cookieString }).catch(() => null),
    semesterQuery
      ? campxGet(`${CAMPX_BASE}/student-api/student-results/my-internal-marks?semNo=${encodeURIComponent(semesterQuery)}`, token, { timeout: 10000, retries: 0, cookieString }).catch(() => null)
      : Promise.resolve(null),
    campxGet(`${CAMPX_BASE}/student-api/student-results/assessments/overall-marks${semesterQuery ? `?semNo=${encodeURIComponent(semesterQuery)}` : ''}`, token, { timeout: 10000, retries: 0, cookieString }).catch(() => null),
    campxGet(`${CAMPX_BASE}/student-api/student-results/external`, token, { timeout: 10000, retries: 0, cookieString }).catch(() => null),
    campxGet(`${CAMPX_BASE}/student-api/student-results/backlogs`, token, { timeout: 8000, retries: 0, cookieString })
      .catch(() => campxGet(`${CAMPX_BASE}/student-api/memos/my-backlogs`, token, { timeout: 8000, retries: 0, cookieString }))
      .catch(() => null)
  ]);

  const pickBody = (r) => {
    const b = r?.data !== undefined ? r.data : r;
    if (!b) return null;
    if (Array.isArray(b)) return b.length > 0 ? b : null;
    if (typeof b === 'object' && Object.keys(b).length > 0) return b;
    return null;
  };
  const internalRes = pickBody(internalSemRes) || pickBody(internalAllRes) || pickBody(overallMarksRes);

  const studentProfile = profileRes?.data || profileRes || null;
  const profileSemNo = Number(pick(studentProfile, ['semNo', 'semester'], null) ?? pick(studentProfile?.student, ['semNo', 'semester'], null)) || null;
  const backlogsRaw = backlogsRes?.data || backlogsRes;
  const backlogs = Array.isArray(backlogsRaw) ? backlogsRaw : (Array.isArray(backlogsRaw?.backlogs) ? backlogsRaw.backlogs : []);

  const extBody = externalRes?.data || externalRes;
  const stats = {
    cgpa: pick(studentProfile, ['cgpa', 'currentCgpa'], null)
      ?? pick(studentProfile?.student, ['cgpa', 'currentCgpa'], null)
      ?? pick(extBody, ['cgpa', 'currentCgpa'], null)
      ?? '—',
    sgpa: pick(studentProfile, ['sgpa', 'latestSgpa'], null)
      ?? pick(studentProfile?.student, ['sgpa', 'latestSgpa'], null)
      ?? pick(extBody, ['sgpa', 'latestSgpa'], null)
      ?? '—',
    creditsEarned: pick(studentProfile, ['creditsEarned', 'totalCredits'], null)
      ?? pick(extBody, ['creditsEarned', 'totalCredits'], 0),
    totalBacklogs: backlogs.length || pick(studentProfile, ['totalBacklogs'], 0)
  };

  const coursesMap = {};
  const addCourseAssessment = (subName, subCode, type, assessmentName, obtained, max, meta = {}) => {
    const key = (subName || subCode || 'Course').trim();
    if (!coursesMap[key]) {
      coursesMap[key] = {
        code: subCode || '',
        name: key,
        grade: meta.grade || '-',
        credits: meta.credits || '-',
        status: meta.status || '-',
        internals: meta.internals || '-',
        assessments: []
      };
    }
    if (subCode && !coursesMap[key].code) coursesMap[key].code = subCode;
    if (meta.internals != null && meta.internals !== '-') coursesMap[key].internals = meta.internals;
    if (meta.credits != null && meta.credits !== '-') coursesMap[key].credits = meta.credits;
    if (meta.grade != null && meta.grade !== '-') coursesMap[key].grade = meta.grade;
    if (meta.status != null && meta.status !== '-') coursesMap[key].status = meta.status;

    coursesMap[key].assessments.push({
      type: type || 'Assessment',
      assessment: assessmentName || type || 'Assessment',
      marks: (obtained != null && max != null) ? `${obtained} / ${max}` : (obtained != null ? String(obtained) : '—'),
      obtainedMarks: obtained != null ? Number(obtained) : null,
      maxMarks: max != null ? Number(max) : null
    });
  };

  const parseInternalSource = (src) => {
    if (!src) return;
    // Case 1: Array of semester objects [{ semNo, assessments: [{ assessmentType, internalAssessments: [...] }] }]
    //      OR Array of subject objects [{ subjectName, subjectCode, assessments: [...] }]
    //      OR Flat array of assessment rows [{ subjectName, assessmentType, internalAssessmentName, marks, maxMarks }]
    const list = Array.isArray(src)
      ? src
      : Array.isArray(src.internalMarks) ? src.internalMarks
        : Array.isArray(src.subjects) ? src.subjects
          : Array.isArray(src.marks) ? src.marks
            : Array.isArray(src.assessments) ? src.assessments
              : Array.isArray(src.results) ? src.results
                : [];

    if (!list.length) return;

    // Check if semester-grouped array
    const isSemGrouped = list.some(x => x && (x.semNo !== undefined || x.semester !== undefined) && Array.isArray(x.assessments));
    if (isSemGrouped) {
      for (const s of list) {
        const sn = Number(s?.semNo ?? s?.semester);
        if (Number.isFinite(sn) && sn > 0) discoveredSems.add(sn);
      }

      const hasMarksData = (s) => Array.isArray(s?.assessments) && s.assessments.some(ag =>
        Array.isArray(ag?.internalAssessments) ? ag.internalAssessments.length > 0 : Boolean(ag)
      );

      let targetSem = null;
      if (semesterQuery) {
        targetSem = list.find(s => String(s.semNo) === String(semesterQuery) || String(s.semester) === String(semesterQuery)) || null;
        // If explicit semester requested and not found (e.g. Sem 4 has no marks yet), stay empty for Sem 4
        if (!targetSem && !explicitSem) {
          targetSem = [...list].reverse().find(hasMarksData) || list[list.length - 1] || null;
        }
      } else {
        targetSem = [...list].reverse().find(hasMarksData) || list[list.length - 1] || null;
      }

      if (targetSem) {
        const resolved = Number(targetSem.semNo ?? targetSem.semester);
        if (Number.isFinite(resolved) && resolved > 0) resolvedSemNo = resolved;
      }

      if (targetSem && Array.isArray(targetSem.assessments)) {
        for (const aGroup of targetSem.assessments) {
          const type = aGroup.assessmentType || 'Assessment';
          const items = Array.isArray(aGroup.internalAssessments) ? aGroup.internalAssessments : [];
          for (const it of items) {
            addCourseAssessment(
              it.subjectName || it.subject?.name || it.subject || 'Course',
              it.subjectCode || it.subject?.code || it.code || '',
              type,
              it.internalAssessmentName || it.assessmentName || it.name || type,
              it.marks ?? it.obtainedMarks ?? it.score ?? null,
              it.maxMarks ?? it.maximumMarks ?? it.totalMarks ?? null,
              { grade: it.grade, credits: it.credits, status: it.status, internals: it.internals }
            );
          }
        }
      }
      return;
    }

    // Check if flat assessment rows or per-subject records
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      if (semesterQuery && item.semNo != null && String(item.semNo) !== String(semesterQuery)) continue;

      const subName = pick(item, ['subjectName', 'courseName', 'subject'], '') || item.subject?.name || item.course?.name || '';
      const subCode = pick(item, ['subjectCode', 'subject_code', 'courseCode', 'code'], '') || item.subject?.code || item.course?.code || '';
      if (!subName && !subCode) continue;

      if (Array.isArray(item.assessments) || Array.isArray(item.internalAssessments)) {
        const subAssessments = item.assessments || item.internalAssessments;
        for (const a of subAssessments) {
          if (Array.isArray(a.internalAssessments)) {
            for (const subA of a.internalAssessments) {
              addCourseAssessment(
                subName, subCode,
                a.assessmentType || a.type || 'Assessment',
                subA.internalAssessmentName || subA.name || a.assessmentType,
                subA.marks ?? subA.obtainedMarks ?? null,
                subA.maxMarks ?? subA.maximumMarks ?? null,
                { grade: item.grade, credits: item.credits, status: item.status, internals: item.totalMarks ?? item.internals }
              );
            }
          } else {
            addCourseAssessment(
              subName, subCode,
              a.assessmentType || a.type || 'Assessment',
              a.internalAssessmentName || a.assessmentName || a.name || a.assessmentType || 'Assessment',
              a.marks ?? a.obtainedMarks ?? a.score ?? null,
              a.maxMarks ?? a.maximumMarks ?? a.totalMarks ?? null,
              { grade: item.grade, credits: item.credits, status: item.status, internals: item.totalMarks ?? item.internals }
            );
          }
        }
        continue;
      }

      // Flat assessment row (e.g. { subjectName, assessmentType, internalAssessmentName, marks, maxMarks })
      if (item.internalAssessmentName || item.assessmentName || item.assessmentType) {
        addCourseAssessment(
          subName, subCode,
          item.assessmentType || item.type || 'Assessment',
          item.internalAssessmentName || item.assessmentName || item.name || item.assessmentType,
          item.marks ?? item.obtainedMarks ?? item.score ?? null,
          item.maxMarks ?? item.maximumMarks ?? item.totalMarks ?? null,
          { grade: item.grade, credits: item.credits, status: item.status, internals: item.internals }
        );
        continue;
      }

      // Legacy flat sessional fields
      const s1 = pick(item, ['sessional1', 'sessional_1', 'internal1', 'cie1', 'mid1'], null);
      const s2 = pick(item, ['sessional2', 'sessional_2', 'internal2', 'cie2', 'mid2'], null);
      const qz = pick(item, ['quiz', 'quiz1', 'quizMarks'], null);
      const asg = pick(item, ['assignment', 'assignmentMarks'], null);
      const tot = pick(item, ['total', 'totalMarks', 'obtainedMarks', 'marks', 'internals'], null);
      const max = pick(item, ['maxMarks', 'maximumMarks'], 40);

      if (qz != null) addCourseAssessment(subName, subCode, 'Quiz', 'Quiz 1', qz, 5);
      if (asg != null) addCourseAssessment(subName, subCode, 'Assignment', 'Assignment 1', asg, 5);
      if (s1 != null) addCourseAssessment(subName, subCode, 'Internal Examination', 'Internal Examination 1', s1, 30);
      if (s2 != null) addCourseAssessment(subName, subCode, 'Internal Examination', 'Internal Examination 2', s2, 30);
      if (qz == null && asg == null && s1 == null && s2 == null && tot != null) {
        addCourseAssessment(subName, subCode, 'Internal Marks', 'Total Internals', tot, max);
      }
    }
  };

  const discoveredSems = new Set();
  if (profileSemNo && profileSemNo > 0) {
    for (let i = 1; i <= profileSemNo; i++) discoveredSems.add(i);
  }
  let resolvedSemNo = semesterQuery ? Number(semesterQuery) : profileSemNo;

  // Parse primary /my-internal-marks first, then fallback to overall-marks / all-sems / profile.internalMarks
  parseInternalSource(internalRes);
  if (Object.keys(coursesMap).length === 0 && internalAllRes && internalRes !== pickBody(internalAllRes)) {
    parseInternalSource(pickBody(internalAllRes));
  }
  if (Object.keys(coursesMap).length === 0 && overallMarksRes && internalRes !== pickBody(overallMarksRes)) {
    parseInternalSource(pickBody(overallMarksRes));
  }
  if (Object.keys(coursesMap).length === 0 && !explicitSem && studentProfile?.internalMarks) {
    parseInternalSource(studentProfile.internalMarks);
  }
  const availableSemesters = [...discoveredSems].sort((a, b) => a - b);

    const performanceCourses = Object.values(coursesMap);
    const marks = [];

    for (const c of performanceCourses) {
      const isLab = /\b(?:lab|practical|workshop)\b/i.test(c.name || '') ||
        c.assessments.some(a => /\b(?:lab|practical|record|viva|observation)\b/i.test(`${a.type || ''} ${a.assessment || ''}`));

      const isExamType = (a) => {
        const t = `${a.type || ''} ${a.assessment || ''}`.toLowerCase();
        return t.includes('internal') || t.includes('exam') || t.includes('cie') || t.includes('mid') || t.includes('sessional');
      };
      const s1Obj = c.assessments.find(a => {
        const n = (a.assessment || '').toLowerCase();
        return isExamType(a) && (/\b(?:1|i)\b/.test(n) || n.includes('1') || n.includes('mid-i') || n.includes('cie-i'));
      });
      const s2Obj = c.assessments.find(a => {
        const n = (a.assessment || '').toLowerCase();
        return isExamType(a) && (/\b(?:2|ii)\b/.test(n) || n.includes('2') || n.includes('mid-ii') || n.includes('cie-ii'));
      });
      const qObjs = c.assessments.filter(a => (a.type || a.assessment || '').toLowerCase().includes('quiz'));
      const aObjs = c.assessments.filter(a => (a.type || a.assessment || '').toLowerCase().includes('assignment'));

      const qSum = qObjs.some(q => q.obtainedMarks != null)
        ? qObjs.reduce((acc, q) => acc + Number(q.obtainedMarks || 0), 0)
        : null;
      const aSum = aObjs.some(a => a.obtainedMarks != null)
        ? aObjs.reduce((acc, a) => acc + Number(a.obtainedMarks || 0), 0)
        : null;

      const s1 = s1Obj?.obtainedMarks ?? null;
      const s1Max = s1Obj?.maxMarks ?? (s1 != null ? 30 : null);
      const s2 = s2Obj?.obtainedMarks ?? null;
      const s2Max = s2Obj?.maxMarks ?? (s2 != null ? 30 : null);

      let total = null;
      let totalMax = isLab ? 25 : 40;

      if (isLab) {
        const scored = c.assessments.filter(a => a.obtainedMarks != null);
        if (scored.length > 0) {
          total = scored.reduce((acc, a) => acc + Number(a.obtainedMarks || 0), 0);
          const sumMax = scored.reduce((acc, a) => acc + Number(a.maxMarks || 0), 0);
          if (sumMax > 0) totalMax = sumMax;
        } else if (c.internals !== '-' && !isNaN(Number(c.internals))) {
          total = Number(c.internals);
        }
      } else if (c.internals !== '-' && !isNaN(Number(c.internals))) {
        total = Number(c.internals);
      } else {
        if (s1 != null && s2 != null) {
          total = Math.round((s1 + s2) / 2) + (qSum || 0) + (aSum || 0);
        } else if (s1 != null) {
          total = s1 + (qSum || 0) + (aSum || 0);
        } else if (s2 != null) {
          total = s2 + (qSum || 0) + (aSum || 0);
        } else if (c.assessments.length === 1 && c.assessments[0].obtainedMarks != null) {
          total = c.assessments[0].obtainedMarks;
          if (c.assessments[0].maxMarks) totalMax = c.assessments[0].maxMarks;
        }
      }

      c.isLab = isLab;
      c.cie1 = s1;
      c.cie1Max = s1Max;
      c.cie2 = s2;
      c.cie2Max = s2Max;
      c.total = total;
      c.totalMax = totalMax;
      if (c.internals === '-' && total != null) c.internals = String(total);

      c.isLab = isLab;
      c.cie1 = s1;
      c.cie1Max = s1Max;
      c.cie2 = s2;
      c.cie2Max = s2Max;
      c.total = total;
      c.totalMax = totalMax;

      marks.push({
        code: c.code,
        subject: c.name,
        isLab,
        sessional1: s1,
        sessional1Max: s1Max,
        sessional2: s2,
        sessional2Max: s2Max,
        assignment: aSum,
        quiz: qSum,
        total,
        maxMarks: totalMax,
        assessments: c.assessments
      });
    }

    return res.status(200).json({
      success: true,
      academicPerformance: {
        stats,
        backlogs,
        semester: resolvedSemNo || (semesterQuery ? Number(semesterQuery) : null),
        availableSemesters,
        courses: performanceCourses
      },
      subjects: marks,
      availableSemesters,
      semester: resolvedSemNo || (semesterQuery ? Number(semesterQuery) : null),
      totalCount: marks.length
    });
  }
