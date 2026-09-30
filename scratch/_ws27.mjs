/* TEMP: params for handouts/recordings/courses-tab/quiz-portal */
import fs from 'node:fs';
const d = 'scratch/_smfe/';
const s539 = fs.readFileSync(d + 'static_js_async_53951.2dfc073a.js', 'utf8');

function win(s, needle, before, after, label) {
  const i = s.indexOf(needle);
  if (i < 0) return console.log('MISS', label);
  console.log('\n== ' + label);
  console.log(s.slice(Math.max(0, i - before), i + after).replace(/\s+/g, ' '));
}

win(s539, '"/handouts"', 400, 500, 'handouts impl');
win(s539, '"/session-recordings"', 300, 500, 'session-recordings impl');
win(s539, '"/quiz-portal/my-active-quizzes"', 500, 1600, 'quiz-portal module');
win(s539, 'path:"courses"', 200, 900, 'courses route (53951)');

const s612 = fs.readFileSync(d + 'static_js_async_61296.836ac8d0.js', 'utf8');
win(s612, 'path:"courses"', 300, 1200, 'courses route (61296)');
for (const n of ['outline', 'getSubject', 'with-topics', 'course-configuration']) {
  win(s612, n, 350, 600, '61296: ' + n);
}

const s508 = fs.readFileSync(d + 'static_js_async_50817.81b3a450.js', 'utf8');
win(s508, '"/course-content/outline"', 600, 700, 'outline impl (50817)');
win(s508, '"/subjects/"', 400, 700, 'subject impl (50817)');
