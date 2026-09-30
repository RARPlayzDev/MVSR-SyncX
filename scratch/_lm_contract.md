# CampX Learning Management — endpoint contract

All routes below were **extracted from the production Micro-Federation bundles**
(never guessed). Anonymous probes return 401 for *any* path under
`/student-api/*` (auth middleware runs before routing), so 401 proves nothing
about existence — existence evidence is the minified source only.

Base: `https://api.campx.in` + prefix `/student-api`
Auth: HMAC client header `x-campx-client`, tenant headers
`x-tenant-id: mvsr`, `x-institution-code: mvsr`, `x-platform-id: campx`,
cookie `campx_session_key=<token>` (see `api/_lib/campx.js :: authHeaders`).

## Learning list (`api/learning.js`)

| Route | Source | Notes |
|---|---|---|
| `GET /student-api/subjects[?semNo=]` | chunk `73241`, module `86048` | `.data` = subject rows. Row: `{id, name, semNo, branchCode, subjectType:{type}, faculties:[{fullName}], credits, classroomId}`. No-`semNo` call returns all subjects. |
| `GET /student-api/student-assignments/active-assignments?assignmentType=Integrated` | chunk `53951`, module `93436` (`W9`) | → `{assignments:[row]}` |
| `GET /student-api/student-assignments/completed-assignments?assignmentType=Integrated` | chunk `53951`, module `93436` (`P5`) | second "assessments" source |
| `GET /student-api/handouts?subjectId=&classroomId=` | chunk `53951`, resources tab (`O`) | row: `{title, units, topics, resource:{url}, links:[url]}`; `subjectId` is `parseInt` |
| `GET /student-api/student-attendance/my-all-semester-attendance` | long-verified | % overlay + semester + overall |

Assignment row shape (fetchers `93436`, card renderer in `92258`):

```jsonc
{
  "assignmentId": 55,                 // also the path id for /student-assignments/{id}
  "assignment": {
    "title": "...", "status": "Active|Completed|Resubmission",
    "submissionType": "...", "maxMarks": 20,
    "hasTimeLimit": true, "hasSubmissionLimit": false, "hasGrading": true
  },
  "isSubmitted": false,
  "marks": null,                      // score when graded
  "submissionStartDate": "...", "submissionEndDate": "...",   // due date
  "submissionsLeft": 1, "submittedAt": "...", "file": {"createdAt": "..."}
}
```

Course tab (`50817`) companion routes (not wired yet):
`/subjects/{id}/details`, `/subject-units/with-topics?masterCourseId`,
`/course-configuration?masterCourseId`, `/course-content/outline?topicIds=csv`,
`/topic-resources?subjectTopicId[&masterCourseId]`, student-progress start/end/
complete, `GET /quiz-portal/my-active-quizzes?subjectId&status=PUBLISHED`,
`GET /student-attendance/subject-attendance-web/{subjectId}`,
`POST /lms/lti-deployments/launch`.

## Submission (`api/learning.js` — `?action=upload|submit|delete|detail`)

| Route | Body | Source |
|---|---|---|
| `POST /student-api/student-assignments/upload-submission-file` | multipart `file` + `assignmentId` (FormData → **string**) | chunk `53951` (`vU` / `v`); response JSON — UI reads only `data.key` |
| `POST /student-api/student-assignments` | `{assignmentId, fileKey, isSubmitted: true}` | same chunk (`gh` / `l`); caller passes route-id string |
| `POST /student-api/student-assignments/delete-submission` | `{assignmentId}` | same chunk (`qB` / `c`) |
| `GET /student-api/student-assignments/{id}` | — | same chunk (`wR` / `a`) |

Detail response = same row shape as the list row (`assignment`, `isSubmitted`,
`marks`, `file`, `submittedAt` …).

Upload channel (this app): browser → base64 JSON → `POST /api/learning?action=upload`
→ in-memory `FormData` → CampX. **No `fs` anywhere in the path** (asserted by
`test:learning`). Cap 3.2 MB (base64 inflation + ~4.5 MB serverless body limit;
CampX's own client warns at 10 MB).

Submission lives inside `api/learning.js` (not its own file) because Vercel Hobby
caps deployments at 12 Serverless Functions and every `api/*.js` counts — shared
code therefore lives in `api/_lib/` (underscore-prefixed paths aren't deployed).
Current count: **11 functions** (app-config, attendance, holidays, learning, login,
marks, profile, secondary-attendance, sem-results, timetable, workspace).

## Files
- Server: `api/learning.js` (LM list + submission actions), `api/_lib/campx.js` (`campxGet`, `campxPost`, `campxPostForm`)
- Frontend: `index.html` (#view-learning, #lm-submit-modal), `main.js` (renderLearning, device-draft IndexedDB `campx-lm/drafts`, lms* submit flow; boot-loads via `bootDashboard`)
- Evidence: `scratch/_smfe/` (1581 chunks), extract scripts `scratch/_ws*.mjs`
