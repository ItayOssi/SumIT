'use strict';
// "מצב הלימודים" for Claude (macOS only, no C# counterpart): one readable Markdown page of where the student stands, put by
// the Drive sync (drive-sync.js) at the top of the "SumIT" folder in Google Drive, where Claude and Claude Duet read it through
// the Google Drive connector. It is written here only and never brought down. It holds study data only: no keys, no
// folders, no recordings. The skill that tells Claude how to read it is in macos/claude-skill/sumit-progress/.

const crypto = require('crypto');
const { Str, Trunc } = require('../util');

const StatusName = 'מצב הלימודים.md';
const RefreshMs = 6 * 60 * 60 * 1000;   // even with nothing new, the date at the top is renewed this often
const Days = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const KindNames = { cancel: 'ביטול', change: 'שינוי', exam: 'מבחן או הגשה', general: 'כללי' };
const LevelNames = { 1: 'קל', 2: 'בינוני', 3: 'קשה' };
const NewsDays = 14, TaskDays = 7, MaxTopics = 8;

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return localDate(d); };
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const he = (s) => { const [y, m, d] = String(s).split('-'); return Number(d) + '.' + Number(m) + '.' + y; };
const dayName = (s) => 'יום ' + Days[parseDate(s).getDay()];
const weekStartOf = (s) => addDays(s, -parseDate(s).getDay());   // the week starts on Sunday, as in study-track.js
const arr = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
// One line of the page: no line breaks or table bars from what the student or a lecturer typed.
const line = (s, n = 200) => Trunc(String(s || '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim(), n);
const inDays = (n) => n === 0 ? 'היום' : n === 1 ? 'מחר' : n === -1 ? 'אתמול' : n < 0 ? 'עבר לפני ' + (-n) + ' ימים' : 'בעוד ' + n + ' ימים';

// The page, from data the host collected (StudyStatusData). A pure function of its input and the time, so it can be tested.
function StatusMarkdown(data, now) {
  const today = localDate(now), out = [];
  const profile = obj(data.profile), courses = arr(profile.courses), stats = obj(data.stats), streak = obj(stats.streakInfo), sparks = obj(data.sparks);
  const reviews = obj(data.reviews);
  out.push('# מצב הלימודים ב-SumIT', '');
  out.push('עודכן: ' + dayName(today) + ', ' + he(today) + ' בשעה ' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + '.' + (data.name ? ' הסטודנט: ' + line(data.name, 60) + '.' : ''));
  out.push('', 'נכתב על ידי SumIT בכל סנכרון עם Google Drive. הוא לקריאה בלבד: שינוי כאן לא משנה את האפליקציה.', '');

  out.push('## בקצרה', '');
  if (!courses.length) out.push('- מסלול הלמידה עוד לא הוגדר באפליקציה (אין קורסים בפרופיל).');
  else {
    const s = Number(streak.current) || 0;
    out.push('- רצף: ' + s + (s === 1 ? ' יום' : ' ימים') + (streak.todayDone ? ', והיום כבר נספר.' : s > 0 ? '. היום עוד לא נספר: בלוק או נושא שיסתיים היום ישמרו עליו.' : '.')
      + (streak.freezes ? ' הקפאות שמורות: ' + streak.freezes + '.' : '') + (streak.best ? ' השיא: ' + streak.best + '.' : ''));
    if (sparks.week) out.push('- ניצוצות השבוע: ' + (sparks.week.earned || 0) + ' מתוך יעד של ' + (sparks.week.goal || 0) + '. סך הכל ' + (sparks.total || 0) + ', רמה ' + (obj(sparks.level).level || 1) + (obj(sparks.level).name ? ' (' + sparks.level.name + ')' : '') + '.');
    out.push(stats.plannedBlocks ? '- השבוע: ' + (stats.doneBlocks || 0) + ' מתוך ' + stats.plannedBlocks + ' בלוקים בוצעו, ' + (stats.weekMinutes || 0) + ' דקות למידה.'
      : '- לשבוע הזה עוד לא נבנו בלוקים באפליקציה' + (stats.weekMinutes ? ' (' + stats.weekMinutes + ' דקות למידה נרשמו).' : '.'));
  }
  out.push('- כרטיסי זיכרון לחזרה היום: ' + (reviews.due || 0) + (reviews.overdueDays ? ' (הוותיק מחכה ' + reviews.overdueDays + ' ימים)' : '') + (reviews.fresh ? ', ועוד ' + reviews.fresh + ' חדשים שלא נראו.' : '.'));

  // Exams: the nearest first, with the topics still red or yellow by name.
  const lights = arr(stats.lights).filter(l => l.examDate);
  if (lights.length) {
    out.push('', '## מבחנים קרובים', '', '| קורס | תאריך | מתי | ירוק | צהוב | אדום | לא דורג |', '|---|---|---|---|---|---|---|');
    for (const l of lights) out.push('| ' + line(l.course, 80) + ' | ' + he(l.examDate) + ' | ' + inDays(l.examDays) + ' | '
      + (l.topics ? [l.green, l.yellow, l.red, l.none].join(' | ') : '— | — | — | —') + ' |');
    if (lights.some(l => !l.topics)) out.push('', '"—": לקורס הזה עוד אין רשימת נושאים מדורגת ברמזור.');
    for (const l of lights) {
      const topics = arr(obj(obj(profile.progress)[l.course]).topics);
      const red = topics.filter(t => t.light === 'red'), yellow = topics.filter(t => t.light === 'yellow');
      if (!red.length && !yellow.length && !l.better && !l.round) continue;
      out.push('', '### ' + line(l.course, 80));
      if (red.length) out.push('- אדום (לא יודע): ' + red.slice(0, MaxTopics).map(t => line(t.title, 80)).join('; ') + (red.length > MaxTopics ? ' ועוד ' + (red.length - MaxTopics) : '') + '.');
      if (yellow.length) out.push('- צהוב (צריך עבודה): ' + yellow.slice(0, MaxTopics).map(t => line(t.title, 80)).join('; ') + (yellow.length > MaxTopics ? ' ועוד ' + (yellow.length - MaxTopics) : '') + '.');
      if (l.better) out.push('- ' + l.better + ' נושאים השתפרו בשבוע האחרון.');
      if (l.round) out.push('- הגיע הזמן לסבב דירוג מהיר של הנושאים לפני המבחן (' + l.stale + ' לא דורגו השבוע).');
    }
  }

  // This week's blocks, by day; the date of each comes from the week's Sunday.
  const plan = obj(profile.plan), blocks = arr(plan.blocks);
  if (isDate(plan.weekStart) && plan.weekStart === weekStartOf(today) && blocks.length) {
    out.push('', '## הבלוקים של השבוע (מ-' + he(plan.weekStart) + ')', '');
    for (const b of blocks.slice().sort((a, c) => (a.day - c.day) || String(a.start).localeCompare(String(c.start)))) {
      const date = addDays(plan.weekStart, Number(b.day) || 0);
      const mark = b.done ? '✅' : date < today ? '❌ לא בוצע' : date === today ? '⏳ היום' : '⬜';
      out.push('- ' + mark + ' ' + dayName(date) + ' ' + he(date) + ' ' + line(b.start, 5) + ', ' + (Number(b.minutes) || 0) + ' דק׳ · ' + line(b.course, 80) + ' · ' + line(b.goal, 220));
    }
  }

  // The student's tasks: late, or due within a week.
  const tasks = arr(data.tasks).filter(t => t && !t.done && isDate(t.due) && t.due <= addDays(today, TaskDays)).sort((a, b) => a.due.localeCompare(b.due));
  if (tasks.length) {
    out.push('', '## משימות קרובות', '');
    for (const t of tasks.slice(0, 25)) out.push('- ' + (t.due < today ? '⚠️ באיחור, ' : '') + he(t.due) + ' (' + inDays(daysBetween(today, t.due)) + ') · ' + (t.course ? line(t.course, 80) + ' · ' : '') + line(t.title, 160));
  }

  // The lecturers' announcements of the last two weeks.
  const since = now.getTime() - NewsDays * 86400000;
  const news = arr(data.news).filter(n => Number(n.when) >= since).sort((a, b) => b.when - a.when);
  if (news.length) {
    out.push('', '## הודעות מהמרצים (שבועיים אחרונים)', '');
    for (const n of news.slice(0, 15)) out.push('- ' + he(localDate(new Date(n.when))) + ' · ' + line(n.course, 80) + ' · ' + (KindNames[n.kind] || 'כללי') + ' · ' + line(n.subject, 120) + (n.text ? ': ' + line(n.text, 260) : ''));
  }

  if (courses.length) {
    out.push('', '## הקורסים', '');
    const per = obj(stats.perCourse);
    for (const c of courses) {
      const p = obj(per[c.name]);
      out.push('- ' + line(c.name, 80) + ': קושי ' + (LevelNames[c.level] || '?') + ', ' + (Number(c.hoursPerWeek) === 1 ? 'שעה אחת' : (Number(c.hoursPerWeek) || 0) + ' שעות') + ' בשבוע מתוכננות, '
        + (p.week || 0) + ' דקות השבוע ו-' + (p.total || 0) + ' בסך הכל, ' + (p.topicsDone || 0) + ' מתוך ' + (p.topics || 0) + ' נושאים הושלמו'
        + (isDate(c.examDate) ? ', מבחן ב-' + he(c.examDate) : '') + '.');
    }
  }

  out.push('', '## איך לקרוא', '',
    '- ירוק: הנושא ידוע. צהוב: צריך עוד עבודה. אדום: לא ידוע עדיין. הסטודנט מדרג בעצמו.',
    '- בלוק הוא זמן לימוד מתוכנן עם מטרה (שיטת פיינמן, תרגול, בוחן, שליפה או כרטיסים). בלוק שסומן כבוצע שומר על הרצף.',
    '- הכרטיסים לחזרה הם חזרה מרווחת: מה שלא נעשה היום נדחה ומצטבר.', '');
  return out.join('\n');
}

// What the page says, without the time it was written: a change in it is what makes a new upload.
const StatusSig = (text) => crypto.createHash('sha1').update(String(text).split('\n').filter(l => !l.startsWith('עודכן: ')).join('\n')).digest('hex');

module.exports = {
  StatusMarkdown,
  StatusSig,
  StatusName,
  methods: {
    StudyStatusMarkdown(data, now) { return StatusMarkdown(data, now); },
    StudyStatusSig(text) { return StatusSig(text); },
    StudyStatusName() { return StatusName; },

    // The data of the page, from what the app already keeps. A part that can't be read is left out.
    StudyStatusData(now) {
      const today = localDate(now), data = { name: Str(this.settings, 'displayName'), tasks: arr(this.settings.tasks) };
      try { data.profile = this.TrackLoad(); data.stats = this.TrackStats(data.profile, today); data.sparks = this.TrackSparks(data.profile, today); } catch { }
      try { data.reviews = this.ReviewSummary(today); } catch { }
      try { data.news = this.NewsItems(); } catch { }
      return data;
    },

    // Whether the page should go up now: its content changed, or the date on it is older than RefreshMs.
    StudyStatusDue(sig, nowMs) {
      const d = obj(this.settings.drive);
      return d.statusSig !== sig || !d.statusAt || nowMs - Date.parse(d.statusAt) >= RefreshMs;
    },
  },
};
