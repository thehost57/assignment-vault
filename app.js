/* Assignment Vault — all data stays in this browser (localStorage). */
(() => {
'use strict';

// ---------- Storage ----------
const KEY = 'assignmentVault.v1';
const DEFAULT_SETTINGS = {
  clientId: '',
  availability: [60, 90, 90, 90, 90, 60, 60], // minutes per day, Sun..Sat
  startTime: '16:00',
  sessionLen: 45,
  breakLen: 10,
  horizon: 14,
  showDone: false,
  theme: 'system',
  lookbackDays: 45
};
const PALETTE = ['#e2a53c','#7fb3dc','#8ccf98','#f07a68','#b99ad8','#d993b4','#5fb8ad','#c9b458','#93a0d8','#d8925e'];

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw) return { assignments: [], courses: {}, lastSync: null, ...raw, settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) } };
  } catch (e) { console.warn('load failed', e); }
  return { assignments: [], courses: {}, lastSync: null, settings: { ...DEFAULT_SETTINGS } };
}
let S = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save (storage full or blocked)'); }
}

// ---------- Utils ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const DAY = 864e5;
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayKey = d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);
const fmtMin = m => { m = Math.max(0, Math.round(m)); if (m < 60) return m + 'm'; const h = Math.floor(m / 60), r = m % 60; return r ? `${h}h ${r}m` : `${h}h`; };
const fmtTime = d => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
let toastTimer;
function toast(msg, ms = 2800) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, ms); }

function courseOf(a) { return S.courses[a.courseId] || { name: 'No class', color: '#e2a53c' }; }
function ensureCourse(id, name) {
  if (!S.courses[id]) {
    const used = Object.keys(S.courses).length;
    S.courses[id] = { name, color: PALETTE[used % PALETTE.length], ratios: [] };
  } else if (name) S.courses[id].name = name;
  return S.courses[id];
}
if (!S.courses.personal) ensureCourse('personal', 'Personal');

// ---------- Smart estimates ----------
const TYPE_RULES = [
  ['test', /\b(test|exam|midterm|final|assessment|unit test)\b/, 150],
  ['quiz', /\bquiz/, 60],
  ['project', /\b(project|presentation|poster|slides|portfolio|research)\b/, 180],
  ['essay', /\b(essay|paper|write|writing|report|draft|response|analysis|dbq|leq|saq)\b/, 120],
  ['lab', /\blab\b/, 60],
  ['reading', /\b(read|reading|chapter|ch\.|pages|article|novel)\b/, 40],
  ['discussion', /\b(discussion|post|reply|comment|forum)\b/, 20],
  ['video', /\b(video|watch|edpuzzle)\b/, 20],
  ['homework', /\b(worksheet|ws|practice|problems|homework|hw|assignment|packet|review|notes|vocab)\b/, 35]
];
const TYPE_BASE = { test: 150, quiz: 60, project: 180, essay: 120, lab: 60, reading: 40, discussion: 20, video: 20, homework: 35, other: 30 };
function guessType(title, desc) {
  const t = (title + ' ' + (desc || '')).toLowerCase();
  for (const [type, re] of TYPE_RULES) if (re.test(t)) return type;
  return 'homework';
}
function courseFactor(courseId) {
  const r = (S.courses[courseId]?.ratios || []).slice(-10);
  if (r.length < 2) return 1;
  return Math.min(2, Math.max(0.5, r.reduce((x, y) => x + y, 0) / r.length));
}
function estimate(a) {
  let m = TYPE_BASE[a.type] || 30;
  const p = Number(a.points) || 0;
  if (p >= 100) m *= 1.35; else if (p >= 50) m *= 1.15; else if (p > 0 && p <= 10) m *= 0.8;
  m *= [0, 0.75, 1, 1.4][a.difficulty || 2];
  m *= courseFactor(a.courseId);
  return Math.max(10, Math.round(m / 5) * 5);
}
function remaining(a) { return Math.max(0, (a.estMinutes || 0) - (a.minutesSpent || 0)); }

// ---------- Priority ----------
function dueDate(a) { return a.due ? new Date(a.due) : null; }
function priority(a) {
  if (a.status === 'done') return { score: -1, label: 'Done', cls: 'low' };
  const d = dueDate(a); let s;
  if (!d) s = 10;
  else {
    const h = (d - Date.now()) / 36e5;
    s = h < 0 ? 100 : h < 24 ? 85 : h < 48 ? 65 : h < 72 ? 50 : h < 168 ? 32 : 15;
    // big things due soon get bumped up because they need lead time
    const needDays = remaining(a) / 60;
    if (h > 0 && h / 24 < needDays + 1) s += 20;
  }
  s += Math.min(remaining(a) / 12, 15);
  if (a.type === 'test' || a.type === 'project') s += 8;
  s += ((a.difficulty || 2) - 2) * 4;
  const label = s >= 80 ? 'Urgent' : s >= 55 ? 'High' : s >= 35 ? 'Medium' : 'Low';
  return { score: s, label, cls: label.toLowerCase() };
}
function dueLabel(a) {
  const d = dueDate(a);
  if (!d) return { text: 'No due date', cls: 'ok' };
  const dd = daysBetween(new Date(), d);
  const time = fmtTime(d);
  if (d < Date.now()) return { text: dd === 0 ? `Overdue (${time})` : `Overdue ${-dd}d`, cls: 'over' };
  if (dd === 0) return { text: `Today ${time}`, cls: 'soon' };
  if (dd === 1) return { text: `Tomorrow ${time}`, cls: 'soon' };
  if (dd < 7) return { text: `${DOW[d.getDay()]} ${time}`, cls: 'ok' };
  return { text: d.toLocaleDateString([], { month: 'short', day: 'numeric' }), cls: 'ok' };
}

// ---------- Study planner ----------
function buildPlan() {
  const st = S.settings, today = startOfDay(new Date());
  const N = st.horizon;
  const now = new Date();
  const days = [];
  for (let i = 0; i < N; i++) {
    const date = new Date(today.getTime() + i * DAY);
    let cap = Number(st.availability[date.getDay()]) || 0;
    if (i === 0) { // only count time left today
      const [hh, mm] = st.startTime.split(':').map(Number);
      const start = new Date(date); start.setHours(hh, mm, 0, 0);
      const end = new Date(start.getTime() + cap * 6e4 * 1.3);
      if (now > start) cap = Math.max(0, Math.min(cap, Math.round((end - now) / 6e4 / 1.3)));
    }
    days.push({ date, cap, used: 0, items: [] });
  }
  const tasks = S.assignments.filter(a => a.status !== 'done' && remaining(a) > 0)
    .sort((a, b) => (dueDate(a) || Infinity) - (dueDate(b) || Infinity) || priority(b).score - priority(a).score);
  const overflow = [];
  const add = (di, a, m) => {
    const d = days[di]; d.used += m;
    const ex = d.items.find(x => x.a.id === a.id); if (ex) ex.m += m; else d.items.push({ a, m });
  };
  for (const a of tasks) {
    let rem = remaining(a);
    const d = dueDate(a);
    let last;
    if (!d) last = N - 1;
    else {
      const di = daysBetween(today, d);
      // work through the day before it's due; if due late today/tonight allow today
      last = di <= 0 ? 0 : (d.getHours() >= 20 ? di : di - 1);
      last = Math.min(N - 1, Math.max(0, last));
    }
    const isSpaced = a.type === 'test' || a.type === 'quiz';
    const first = isSpaced ? Math.max(0, last - (a.type === 'test' ? 5 : 2)) : 0;
    const perDayCap = isSpaced ? st.sessionLen : st.sessionLen * 2;
    // pass 1: spread politely
    for (let i = first; i <= last && rem > 0; i++) {
      const free = days[i].cap - days[i].used;
      if (rem <= st.sessionLen && free < rem) continue; // keep short tasks in one sitting
      const m = Math.min(rem, free, perDayCap);
      if (m >= 15 || (m > 0 && m === rem)) { add(i, a, m); rem -= m; }
    }
    // pass 2: cram anything left into any free time before due
    for (let i = 0; i <= last && rem > 0; i++) {
      const free = days[i].cap - days[i].used;
      const m = Math.min(rem, free);
      if (m >= 5) { add(i, a, m); rem -= m; }
    }
    if (rem > 0) overflow.push({ a, m: rem });
  }
  // assign clock times and split into sessions
  for (const day of days) {
    const [hh, mm] = st.startTime.split(':').map(Number);
    let t = new Date(day.date); t.setHours(hh, mm, 0, 0);
    if (dayKey(day.date) === dayKey(now) && now > t) { t = new Date(now); t.setMinutes(Math.ceil(t.getMinutes() / 5) * 5, 0, 0); }
    day.blocks = [];
    // hardest/most urgent first
    day.items.sort((x, y) => priority(y.a).score - priority(x.a).score);
    for (const { a, m } of day.items) {
      let left = m;
      while (left > 0) {
        const len = Math.min(left, st.sessionLen);
        day.blocks.push({ a, start: new Date(t), len });
        t = new Date(t.getTime() + (len + st.breakLen) * 6e4);
        left -= len;
      }
    }
    day.dueHere = S.assignments.filter(a => a.status !== 'done' && a.due && dayKey(a.due) === dayKey(day.date));
  }
  return { days, overflow };
}

// ---------- Rendering ----------
let view = 'today', firstPaint = true;
let filter = { status: 'active', course: 'all', sort: 'priority', type: 'all' };
let calMonth = new Date(); calMonth.setDate(1);
const titles = {
  today: ['Today', () => new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })],
  assignments: ['Assignments', () => `${S.assignments.filter(a => a.status !== 'done').length} open`],
  planner: ['Study Plan', () => 'Built automatically from your due dates and free time'],
  calendar: ['Calendar', () => 'Due dates at a glance'],
  focus: ['Focus Timer', () => 'Work in focused sessions; time is logged to the assignment'],
  classes: ['Classes', () => 'Colors and workload by class'],
  settings: ['Settings', () => 'Google Classroom, schedule, backups']
};
function render() {
  document.querySelectorAll('#nav button, .bottom-nav button[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  closeMenu();
  $('#viewTitle').textContent = titles[view][0];
  $('#viewSub').textContent = titles[view][1]();
  $('#syncStatus').textContent = S.lastSync ? 'Synced ' + timeAgo(S.lastSync) : 'Not synced yet';
  const fn = { today: renderToday, assignments: renderAssignments, planner: renderPlanner, calendar: renderCalendar, focus: renderFocus, classes: renderClasses, settings: renderSettings }[view];
  const v = $('#view'); v.innerHTML = fn(); if (firstPaint) { v.classList.add('first'); firstPaint = false; setTimeout(() => v.classList.remove('first'), 600); }
  if (view === 'focus') updateTimerUI();
}
function timeAgo(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago';
}
function hl(text) {
  const q = $('#searchBox').value.trim();
  const safe = esc(text);
  if (!q) return safe;
  const re = new RegExp('(' + esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
  return safe.replace(re, '<mark>$1</mark>');
}
function searchMatch(a) {
  const q = $('#searchBox').value.trim().toLowerCase();
  if (!q) return true;
  return (a.title + ' ' + courseOf(a).name + ' ' + (a.notes || '')).toLowerCase().includes(q);
}
function rowHTML(a) {
  const c = courseOf(a), p = priority(a), d = dueLabel(a);
  const pct = a.estMinutes ? Math.min(100, Math.round((a.minutesSpent || 0) / a.estMinutes * 100)) : 0;
  const subs = a.subtasks?.length ? ` · ${a.subtasks.filter(s => s.done).length}/${a.subtasks.length} steps` : '';
  return `<div class="arow ${a.status === 'done' ? 'done' : ''}" style="--cc:${c.color}" data-open="${a.id}">
    <button class="check ${a.status === 'done' ? 'on' : ''}" data-toggle="${a.id}" title="Mark done" aria-label="${a.status === 'done' ? 'Mark not done' : 'Mark done'}: ${esc(a.title)}">${a.status === 'done' ? '✓' : ''}</button>
    <div class="amain">
      <div class="atitle">${hl(a.title)}</div>
      <div class="ameta"><span><i class="dot"></i>${esc(c.name)}</span><span class="tag">${esc(a.type)}</span><span>${fmtMin(remaining(a))} left${subs}</span>${a.status === 'doing' ? '<span>• In progress</span>' : ''}${a.source === 'classroom' ? '<span class="src">Classroom</span>' : ''}</div>
    </div>
    <div class="aright">
      <span class="due ${d.cls}">${d.text}</span>
      ${a.status !== 'done' ? `<span class="pill p-${p.cls}">${p.label}</span>` : ''}
      ${a.status !== 'done' && pct ? `<div class="progress"><div style="width:${pct}%"></div></div>` : ''}
    </div>
  </div>`;
}
function renderToday() {
  const open = S.assignments.filter(a => a.status !== 'done');
  const now = new Date();
  const overdue = open.filter(a => a.due && new Date(a.due) < now);
  const dueToday = open.filter(a => a.due && new Date(a.due) >= now && daysBetween(now, a.due) === 0);
  const week = open.filter(a => a.due && new Date(a.due) >= now && daysBetween(now, a.due) <= 7);
  const plan = buildPlan();
  const todayBlocks = plan.days[0].blocks;
  const todayMin = todayBlocks.reduce((s, b) => s + b.len, 0);
  const top = open.filter(searchMatch).sort((a, b) => priority(b).score - priority(a).score).slice(0, 8);
  if (syncing && !S.assignments.length) return skeletonHTML();
  if (!S.assignments.length) return onboardingHTML();
  // this week's progress (Mon-Sun)
  const wk = startOfDay(now); wk.setDate(wk.getDate() - ((wk.getDay() + 6) % 7));
  const wkEnd = new Date(wk.getTime() + 7 * DAY);
  const wkItems = S.assignments.filter(a => a.due && new Date(a.due) >= wk && new Date(a.due) < wkEnd);
  const wkDone = wkItems.filter(a => a.status === 'done').length;
  const wkPct = wkItems.length ? Math.round(wkDone / wkItems.length * 100) : 0;
  const workTotal = S.assignments.filter(a => a.due && new Date(a.due) >= wk && new Date(a.due) < wkEnd).reduce((s, a) => s + (a.estMinutes || 0), 0);
  const workDone = S.assignments.filter(a => a.due && new Date(a.due) >= wk && new Date(a.due) < wkEnd).reduce((s, a) => s + (a.status === 'done' ? (a.estMinutes || 0) : Math.min(a.minutesSpent || 0, a.estMinutes || 0)), 0);
  const workPct = workTotal ? Math.round(workDone / workTotal * 100) : 0;
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  const parts = [];
  if (overdue.length) parts.push(`<a href="#" data-goto-filter="overdue"><b class="over">${n(overdue.length, 'assignment', 'assignments')} overdue</b></a>`);
  parts.push(dueToday.length ? `<b>${n(dueToday.length, 'thing', 'things')} due today</b>` : 'nothing due today');
  parts.push(`<b>${week.length}</b> due in the next 7 days`);
  const list = parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0];
  return `
  <p class="summary">You have ${list}. ${todayMin ? `Your plan for today is <b>${fmtMin(todayMin)}</b> of study, starting at <b>${fmtTime(todayBlocks[0].start)}</b>.` : 'No study time is planned for the rest of today.'}</p>
  ${plan.overflow.length ? overflowHTML(plan.overflow) : ''}
  <div class="card mt"><h3>This week's progress</h3>
    <div class="prog-row"><span>Assignments done</span><span><b>${wkDone}</b> / ${wkItems.length}</span></div>
    <div class="bar" role="progressbar" aria-valuenow="${wkPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Assignments done this week"><div style="width:${wkPct}%"></div></div>
    <div class="prog-row"><span>Work time completed</span><span><b>${fmtMin(workDone)}</b> / ${fmtMin(workTotal)}</span></div>
    <div class="bar" role="progressbar" aria-valuenow="${workPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Work time completed this week"><div style="width:${workPct}%"></div></div>
  </div>
  <div class="grid two mt">
    <div class="card"><h3>Do these first <span class="count">by priority</span></h3>
      <div class="alist">${top.length ? top.map(rowHTML).join('') : '<div class="empty">Nothing open. You\'re all caught up.</div>'}</div>
    </div>
    <div class="card"><h3>Today's study plan</h3>
      ${todayBlocks.length ? `<div class="alist">${todayBlocks.map(blockHTML).join('')}</div>` : '<div class="empty">No study time planned today.' + (plan.days[0].cap === 0 ? ' (Your free time for today is used up or set to 0 in Settings.)' : '') + '</div>'}
      ${plan.days[0].dueHere.length ? `<div class="group-h">Due today</div><div class="alist">${plan.days[0].dueHere.map(rowHTML).join('')}</div>` : ''}
    </div>
  </div>`;
}
function skeletonHTML() {
  return `<div class="grid stats">${'<div class="card"><div class="skel sm"></div><div class="skel" style="height:30px;width:50%"></div></div>'.repeat(4)}</div>
  <div class="card mt"><div class="skel sm"></div>${'<div class="skel" style="margin-top:8px"></div>'.repeat(5)}</div>`;
}
function onboardingHTML() {
  const hasId = !!clientId();
  return `<div class="card" style="max-width:720px">
    <h3>Welcome to Assignment Vault</h3>
    <p style="color:var(--muted);margin-top:0">Pull your assignments from Google Classroom (or add them yourself). The Vault estimates how long each one will take, ranks what to do first, and builds a day-by-day study plan around the free time you set.</p>
    <div class="btn-row">
      <button class="btn primary" data-action="sync">${hasId ? 'Sync Google Classroom' : 'Connect Google Classroom'}</button>
      <button class="btn" data-action="add">Add an assignment</button>
      <button class="btn ghost" data-action="demo">Try with demo data</button>
    </div>
    ${hasId ? '' : '<p class="hint" style="margin-top:14px">To sync Classroom, add your Google Client ID in Settings first (one-time setup).</p>'}
  </div>`;
}
function overflowHTML(list) {
  return `<div class="warn"><strong>Heads up:</strong> not enough free time before these are due. Add more study time in Settings, start early, or lower the estimates:<br>
  ${list.map(o => `• ${esc(o.a.title)} needs <b>${fmtMin(o.m)}</b> more`).join('<br>')}</div>`;
}
function blockHTML(b) {
  const c = courseOf(b.a);
  return `<div class="block" style="--cc:${c.color}" data-focus="${b.a.id}" title="Start a focus session">
    <div class="t">${fmtTime(b.start)}<br>${fmtMin(b.len)}</div>
    <div><div class="n">${esc(b.a.title)}</div><div class="c"><i class="dot"></i>${esc(c.name)} · ${b.a.type === 'test' || b.a.type === 'quiz' ? 'study / review' : 'work on it'}</div></div>
  </div>`;
}
function renderAssignments() {
  const courses = Object.entries(S.courses);
  let list = S.assignments.filter(searchMatch);
  if (filter.status === 'active') list = list.filter(a => a.status !== 'done');
  if (filter.status === 'done') list = list.filter(a => a.status === 'done');
  if (filter.status === 'overdue') list = list.filter(a => a.status !== 'done' && a.due && new Date(a.due) < Date.now());
  if (filter.course !== 'all') list = list.filter(a => a.courseId === filter.course);
  if (filter.type !== 'all') list = list.filter(a => a.type === filter.type);
  const sorters = {
    priority: (a, b) => priority(b).score - priority(a).score,
    due: (a, b) => (dueDate(a) || Infinity) - (dueDate(b) || Infinity),
    time: (a, b) => remaining(b) - remaining(a),
    class: (a, b) => courseOf(a).name.localeCompare(courseOf(b).name)
  };
  list.sort(sorters[filter.sort]);
  const chips = [['active', 'Open'], ['overdue', 'Overdue'], ['done', 'Done'], ['all', 'All']]
    .map(([k, l]) => `<button class="chip ${filter.status === k ? 'on' : ''}" data-fstatus="${k}">${l}</button>`).join('');
  const total = list.filter(a => a.status !== 'done').reduce((s, a) => s + remaining(a), 0);
  let body;
  if (!list.length) body = `<div class="empty">${$('#searchBox').value ? 'Nothing matches that search. Press Esc to clear it.' : filter.status === 'done' ? 'Finished assignments show up here. Tick the circle next to one to mark it done.' : filter.status === 'overdue' ? 'Nothing overdue. Nice.' : 'No assignments here yet. Sync Google Classroom or press N to add one.'}</div>`;
  else if (filter.sort === 'due') {
    const groups = {};
    const now = new Date();
    for (const a of list) {
      const d = dueDate(a); let g;
      if (!d) g = '9|No due date';
      else if (d < now && a.status !== 'done') g = '0|Overdue';
      else { const dd = daysBetween(now, d); g = dd <= 0 ? '1|Today' : dd === 1 ? '2|Tomorrow' : dd <= 7 ? '3|This week' : dd <= 14 ? '4|Next week' : '5|Later'; }
      (groups[g] ||= []).push(a);
    }
    body = Object.keys(groups).sort().map(g => `<div class="group-h">${g.split('|')[1]}</div><div class="alist">${groups[g].map(rowHTML).join('')}</div>`).join('');
  } else body = `<div class="alist">${list.map(rowHTML).join('')}</div>`;
  return `<div class="filters">${chips}
    <select class="inline" data-fcourse><option value="all">All classes</option>${courses.map(([id, c]) => `<option value="${esc(id)}" ${filter.course === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <select class="inline" data-ftype><option value="all">All types</option>${Object.keys(TYPE_BASE).map(t => `<option ${filter.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select class="inline" data-fsort>${[['priority', 'Sort: Priority'], ['due', 'Sort: Due date'], ['time', 'Sort: Time needed'], ['class', 'Sort: Class']].map(([k, l]) => `<option value="${k}" ${filter.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <span class="hint" style="margin-left:auto">${list.length} shown · ${fmtMin(total)} of work left</span>
  </div>${body}`;
}
function renderPlanner() {
  const { days, overflow } = buildPlan();
  const totalCap = days.reduce((s, d) => s + d.cap, 0), totalUsed = days.reduce((s, d) => s + d.used, 0);
  return `${overflow.length ? overflowHTML(overflow) : ''}
  <div class="info">The plan spreads work out so nothing piles up the night before. Tests and quizzes get short review sessions spaced over the days before them (spaced practice beats cramming). Next ${days.length} days: <b>${fmtMin(totalUsed)}</b> planned of <b>${fmtMin(totalCap)}</b> free. Click any block to start a focus session. Change your free time in <a href="#" data-goto="settings" style="color:var(--accent2)">Settings</a>.</div>
  <div class="days">${days.map((d, i) => {
    const pct = d.cap ? Math.min(100, d.used / d.cap * 100) : 0;
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.date.toLocaleDateString([], { weekday: 'long' });
    return `<div class="day ${i === 0 ? 'today' : ''}">
      <div class="day-h"><strong>${label}</strong><span>${d.date.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${fmtMin(d.used)} / ${fmtMin(d.cap)}</span></div>
      <div class="load ${pct > 90 ? 'full' : pct > 60 ? 'mid' : ''}"><div style="width:${pct}%"></div></div>
      ${d.blocks.length ? d.blocks.map(blockHTML).join('') : `<div class="hint">${d.cap ? 'Nothing planned' : 'No study time set'}</div>`}
      ${d.dueHere.map(a => `<div class="duemark" data-open="${a.id}" style="cursor:pointer">Due: ${esc(a.title)}</div>`).join('')}
    </div>`;
  }).join('')}</div>`;
}
function renderCalendar() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay());
  const byDay = {};
  for (const a of S.assignments) if (a.due) (byDay[dayKey(a.due)] ||= []).push(a);
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const items = (byDay[dayKey(d)] || []).sort((a, b) => (a.status === 'done') - (b.status === 'done'));
    const shown = items.slice(0, 3);
    cells += `<div class="cell ${d.getMonth() !== m ? 'other' : ''} ${dayKey(d) === dayKey(new Date()) ? 'today' : ''}">
      <div class="d">${d.getDate()}</div>
      ${shown.map(a => `<div class="ev ${a.status === 'done' ? 'done' : ''}" style="--cc:${courseOf(a).color}" data-open="${a.id}" title="${esc(a.title)}"><i class="dot"></i>${esc(a.title)}</div>`).join('')}
      ${items.length > 3 ? `<div class="more">+${items.length - 3} more</div>` : ''}
    </div>`;
  }
  return `<div class="card"><div class="cal-head">
      <button class="icon-btn" data-cal="-1" aria-label="Previous month"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <h3>${calMonth.toLocaleDateString([], { month: 'long', year: 'numeric' })}</h3>
      <button class="icon-btn" data-cal="1" aria-label="Next month"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
      <button class="btn sm" data-cal="0">Today</button>
    </div>
    <div class="cal">${DOW.map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div></div>`;
}
function renderClasses() {
  const entries = Object.entries(S.courses);
  return `<div class="classes">${entries.map(([id, c]) => {
    const list = S.assignments.filter(a => a.courseId === id);
    const open = list.filter(a => a.status !== 'done');
    const f = courseFactor(id);
    return `<div class="card class-card" style="--cc:${c.color}">
      <div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0"><i class="dot"></i>${esc(c.name)}</h3><input type="color" class="color-in" value="${c.color}" data-color="${esc(id)}"></div>
      <div class="grid" style="grid-template-columns:1fr 1fr;margin-top:12px">
        <div><div class="big">${open.length}</div><div class="hint">open</div></div>
        <div><div class="big">${fmtMin(open.reduce((s, a) => s + remaining(a), 0))}</div><div class="hint">work left</div></div>
      </div>
      <div class="hint mt">${f === 1 ? 'Estimates will learn from your tracked time after a couple of finished assignments.' : `You usually take <b>${Math.round(f * 100)}%</b> of the estimated time in this class, so estimates are adjusted.`}</div>
    </div>`;
  }).join('')}</div>`;
}
function renderSettings() {
  const st = S.settings;
  return `<div class="settings">
    <div class="card">
      <h3>Google Classroom</h3>
      <label>Google OAuth Client ID<span class="secret"><input id="sClient" type="password" autocomplete="off" spellcheck="false" value="${esc(st.clientId || '')}" placeholder="${esc(window.AV_CONFIG?.GOOGLE_CLIENT_ID ? 'Using built-in Client ID' : 'xxxxxxxx.apps.googleusercontent.com')}"><button type="button" data-action="toggleSecret" aria-label="Show Client ID">Show</button></span></label>
      <p class="hint">${window.AV_CONFIG?.GOOGLE_CLIENT_ID ? 'A Client ID is already built into this site. Only fill this in to override it.' : 'One-time setup, about 5 minutes:'}</p>
      ${window.AV_CONFIG?.GOOGLE_CLIENT_ID ? '' : `<ol class="steps">
        <li>Go to <b>console.cloud.google.com</b> and create a project (e.g. "Assignment Vault").</li>
        <li>APIs &amp; Services → Library → enable <b>Google Classroom API</b>.</li>
        <li>OAuth consent screen → External → add your email as a <b>test user</b>.</li>
        <li>Credentials → Create credentials → <b>OAuth client ID</b> → Web application.</li>
        <li>Authorized JavaScript origins: <code>${esc(location.origin)}</code></li>
        <li>Copy the Client ID and paste it above.</li></ol>`}
      <label class="mt">Pull assignments from the last (days)<input type="number" id="sLook" min="7" max="365" value="${st.lookbackDays}"></label>
      <div class="btn-row mt"><button class="btn primary" data-action="saveSettings">Save</button><button class="btn" data-action="sync">Sync now</button><button class="btn ghost" data-action="signout">Sign out of Google</button></div>
    </div>
    <div class="card">
      <h3>My study time</h3>
      <p class="hint" style="margin-top:0">Minutes you can study each day. The planner fills these.</p>
      <div class="avail">${DOW.map((d, i) => `<label>${d}<input type="number" min="0" max="720" step="15" data-avail="${i}" value="${st.availability[i]}"></label>`).join('')}</div>
      <div class="row mt">
        <label>Start studying at<input type="time" id="sStart" value="${st.startTime}"></label>
        <label>Session length (min)<input type="number" id="sSess" min="10" max="120" step="5" value="${st.sessionLen}"></label>
        <label>Break (min)<input type="number" id="sBreak" min="0" max="30" value="${st.breakLen}"></label>
      </div>
      <label class="mt">Theme<select id="sTheme"><option value="system" ${st.theme === 'system' ? 'selected' : ''}>Match my device</option><option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${st.theme === 'light' ? 'selected' : ''}>Light</option></select></label>
      <label class="mt">Plan ahead (days)<input type="number" id="sHorizon" min="3" max="30" value="${st.horizon}"></label>
      <div class="btn-row mt"><button class="btn primary" data-action="saveSettings">Save</button></div>
    </div>
    <div class="card">
      <h3>Backup &amp; data</h3>
      <p class="hint" style="margin-top:0">Everything is saved only in this browser. Export a backup to move it to another device.</p>
      <div class="btn-row"><button class="btn" data-action="export">Export backup</button><label class="btn" style="display:inline-block">Import backup<input type="file" id="importFile" accept=".json" hidden></label><button class="btn" data-action="ics">Export to calendar (.ics)</button></div>
      <div class="btn-row mt"><button class="btn ghost" data-action="demo">Load demo data</button><button class="btn danger" data-action="wipe">Delete all data</button></div>
    </div>
    <div class="card">
      <h3>Reminders</h3>
      <p class="hint" style="margin-top:0">Get a browser notification when you open the Vault and something is due within 24 hours.</p>
      <button class="btn" data-action="notify">${typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'Reminders are on' : 'Turn on reminders'}</button>
    </div>
  </div>`;
}

// ---------- Focus timer ----------
const T = { mode: 'focus', total: 0, left: 0, running: false, id: null, assignId: null, startedAt: null, logged: 0 };
function renderFocus() {
  const open = S.assignments.filter(a => a.status !== 'done').sort((a, b) => priority(b).score - priority(a).score);
  if (!T.running && !T.left) { T.total = T.left = S.settings.sessionLen * 60; }
  const a = S.assignments.find(x => x.id === T.assignId);
  return `<div class="focus-wrap">
    <div class="card timer">
      <select class="inline" id="focusPick" style="width:100%;max-width:380px"><option value="">— pick an assignment —</option>${open.map(x => `<option value="${x.id}" ${x.id === T.assignId ? 'selected' : ''}>${esc(x.title)} (${fmtMin(remaining(x))} left)</option>`).join('')}</select>
      <div class="ring"><svg width="240" height="240"><circle class="bg" cx="120" cy="120" r="106" fill="none" stroke-width="12"/><circle class="fg" id="ringFg" cx="120" cy="120" r="106" fill="none" stroke-width="12" stroke-linecap="round" stroke-dasharray="666" stroke-dashoffset="0"/></svg>
        <div class="time" id="timerText">--:--</div><div class="mode" id="timerMode">${T.mode === 'focus' ? 'Focus' : 'Break'}</div></div>
      <div class="timer-actions">
        <button class="btn primary" data-timer="toggle" id="timerToggle">${T.running ? 'Pause' : 'Start'}</button>
        <button class="btn" data-timer="reset">Reset</button>
        <button class="btn" data-timer="skip">${T.mode === 'focus' ? 'Skip to break' : 'Skip break'}</button>
      </div>
      <div class="btn-row">${[15, 25, 45, 60].map(m => `<button class="chip" data-len="${m}">${m}m</button>`).join('')}</div>
    </div>
    <div class="card">
      <h3>Working on</h3>
      ${a ? `${rowHTML(a)}
        <p class="hint">Focus time is added to this assignment's "time spent", so the planner knows what's left.</p>
        ${a.subtasks?.length ? `<div class="group-h">Checklist</div>${a.subtasks.map((s, i) => `<label class="st"><input type="checkbox" data-sub="${a.id}|${i}" ${s.done ? 'checked' : ''}> ${esc(s.text)}</label>`).join('')}` : ''}
        <div class="btn-row mt"><button class="btn" data-action="markDoneFocus">Mark done</button></div>`
        : '<div class="empty">Pick an assignment (or click a block in your Study Plan) to log time to it.</div>'}
      <div class="group-h">Tips</div>
      <ol class="steps"><li>Phone in another room, one tab open.</li><li>Before starting, write the one thing you'll finish this session.</li><li>On breaks, stand up and look away from the screen.</li></ol>
    </div>
  </div>`;
}
function updateTimerUI() {
  const tt = $('#timerText'); if (!tt) return;
  const m = Math.floor(T.left / 60), s = T.left % 60;
  tt.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  const fg = $('#ringFg'); if (fg) { fg.style.strokeDashoffset = 666 * (1 - T.left / (T.total || 1)); fg.style.stroke = T.mode === 'focus' ? 'var(--accent)' : 'var(--green)'; }
  $('#timerMode').textContent = T.mode === 'focus' ? 'Focus' : 'Break';
  const tg = $('#timerToggle'); if (tg) tg.textContent = T.running ? 'Pause' : 'Start';
  document.title = T.running ? `${tt.textContent} · ${T.mode === 'focus' ? 'Focus' : 'Break'} — Assignment Vault` : 'Assignment Vault';
}
function logFocus() {
  if (T.mode !== 'focus' || !T.assignId) return;
  const worked = Math.floor((T.total - T.left) / 60) - T.logged;
  if (worked <= 0) return;
  const a = S.assignments.find(x => x.id === T.assignId);
  if (a) { a.minutesSpent = (a.minutesSpent || 0) + worked; if (a.status === 'todo') a.status = 'doing'; T.logged += worked; save(); }
}
function tick() {
  if (!T.running) return;
  T.left--;
  if (T.mode === 'focus' && (T.total - T.left) % 60 === 0) logFocus();
  if (T.left <= 0) {
    logFocus(); beep();
    if (T.mode === 'focus') { T.mode = 'break'; T.total = T.left = S.settings.breakLen * 60 || 300; notify('Focus session done!', 'Take a short break.'); }
    else { T.mode = 'focus'; T.total = T.left = S.settings.sessionLen * 60; T.running = false; clearInterval(T.id); notify('Break over', 'Ready for another session?'); }
    T.logged = 0;
    if (view === 'focus') render();
  }
  updateTimerUI();
}
function timerToggle() {
  if (T.running) { T.running = false; clearInterval(T.id); logFocus(); }
  else { T.running = true; T.id = setInterval(tick, 1000); }
  updateTimerUI();
}
function timerReset() { logFocus(); T.running = false; clearInterval(T.id); T.mode = 'focus'; T.total = T.left = S.settings.sessionLen * 60; T.logged = 0; render(); }
function beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(); const o = c.createOscillator(), g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.setValueAtTime(.2, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + 1); o.start(); o.stop(c.currentTime + 1); } catch (e) { } }
function notify(title, body) { try { if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body }); } catch (e) { } }

// ---------- Editor ----------
let editing = null, editSubs = [];
function openEditor(id) {
  const a = id ? S.assignments.find(x => x.id === id) : null;
  editing = a;
  const f = $('#editForm');
  $('#modalTitle').innerHTML = a ? (a.link ? `Edit assignment <a class="open-link" href="${esc(a.link)}" target="_blank" rel="noopener">Open in Classroom ↗</a>` : 'Edit assignment') : 'New assignment';
  $('#courseSelect').innerHTML = Object.entries(S.courses).map(([cid, c]) => `<option value="${esc(cid)}">${esc(c.name)}</option>`).join('') + '<option value="__new">＋ New class…</option>';
  const d = a?.due ? new Date(a.due) : null;
  f.title.value = a?.title || '';
  f.courseId.value = a?.courseId || (filter.course !== 'all' ? filter.course : Object.keys(S.courses)[0]);
  f.type.value = a?.type || 'homework';
  f.dueDate.value = d ? dayKey(d) : '';
  f.dueTime.value = d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '23:59';
  f.estMinutes.value = a?.estMinutes || '';
  f.minutesSpent.value = a?.minutesSpent || 0;
  f.difficulty.value = a?.difficulty || 2;
  f.status.value = a?.status || 'todo';
  f.points.value = a?.points ?? '';
  f.notes.value = a?.notes || '';
  editSubs = (a?.subtasks || []).map(s => ({ ...s }));
  renderSubs();
  $('#deleteBtn').style.display = a ? '' : 'none';
  updateEstHint();
  clearTimeout(closeTimer); $('#modalBack').classList.remove('closing'); $('#modalBack').hidden = false;
  setTimeout(() => f.title.focus(), 30);
}
function renderSubs() {
  $('#subtaskList').innerHTML = editSubs.map((s, i) => `<div class="st"><input type="checkbox" data-esub="${i}" ${s.done ? 'checked' : ''}><input type="text" data-etext="${i}" value="${esc(s.text)}" placeholder="Step…"><button type="button" class="icon-btn" data-edel="${i}" style="width:30px;height:30px" aria-label="Remove step"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`).join('') || '<div class="hint">Break big assignments into small steps.</div>';
}
function formDraft() {
  const f = $('#editForm');
  return { type: f.type.value, points: f.points.value, difficulty: Number(f.difficulty.value), courseId: f.courseId.value };
}
function updateEstHint() {
  $('#estHint').textContent = `Suggested estimate: ${fmtMin(estimate(formDraft()))} (based on type, points, difficulty${courseFactor(formDraft().courseId) !== 1 ? ' and your history in this class' : ''}). Leave blank to use it.`;
}
function closeEditor() { const m = $('#modalBack'); if (m.hidden) return; editing = null; m.classList.add('closing'); closeTimer = setTimeout(() => { m.hidden = true; m.classList.remove('closing'); }, 150); }
let closeTimer;
function saveEditor(e) {
  e.preventDefault();
  const f = $('#editForm');
  let courseId = f.courseId.value;
  if (courseId === '__new') {
    const name = prompt('Class name?'); if (!name) return;
    courseId = 'c_' + uid(); ensureCourse(courseId, name.slice(0, 80));
  }
  const due = f.dueDate.value ? new Date(`${f.dueDate.value}T${f.dueTime.value || '23:59'}`).toISOString() : null;
  const a = editing || { id: uid(), source: 'manual', created: Date.now() };
  const wasDone = a.status === 'done';
  Object.assign(a, {
    title: f.title.value.trim(), courseId, type: f.type.value, due,
    difficulty: Number(f.difficulty.value), status: f.status.value,
    points: f.points.value === '' ? null : Number(f.points.value),
    minutesSpent: Number(f.minutesSpent.value) || 0, notes: f.notes.value,
    subtasks: editSubs.filter(s => s.text.trim())
  });
  a.estMinutes = Number(f.estMinutes.value) || estimate(a);
  a.estEdited = !!f.estMinutes.value;
  if (!wasDone && a.status === 'done') onCompleted(a);
  if (!editing) S.assignments.push(a);
  save(); closeEditor(); render(); toast('Saved');
}
function onCompleted(a) {
  a.completedAt = Date.now();
  if (a.minutesSpent > 0 && a.estMinutes > 0) {
    // learn how long you really take in this class (based on the un-adjusted estimate)
    const base = a.estMinutes / courseFactor(a.courseId);
    const c = S.courses[a.courseId]; if (c) { (c.ratios ||= []).push(Math.min(3, Math.max(0.3, a.minutesSpent / base))); c.ratios = c.ratios.slice(-15); }
  }
}
function toggleDone(id) {
  const a = S.assignments.find(x => x.id === id); if (!a) return;
  if (a.status === 'done') { a.status = a.minutesSpent ? 'doing' : 'todo'; a.manualDone = false; }
  else { a.status = 'done'; a.manualDone = true; onCompleted(a); toast('Done: ' + a.title.slice(0, 50)); }
  save(); render();
}

// ---------- Google Classroom ----------
const SCOPES = 'https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.coursework.me.readonly';
let token = null, tokenExp = 0, tokenClient = null, syncing = false;
function topload(pct) { const t = $('#topload'); if (pct === null) { t.classList.remove('on', 'indet'); setTimeout(() => t.firstElementChild.style.width = '0', 300); return; } t.classList.add('on'); t.classList.toggle('indet', pct < 0); if (pct >= 0) t.firstElementChild.style.width = pct + '%'; }
function clientId() { return (S.settings.clientId || window.AV_CONFIG?.GOOGLE_CLIENT_ID || '').trim(); }
function getToken() {
  return new Promise((resolve, reject) => {
    if (token && Date.now() < tokenExp - 60000) return resolve(token);
    if (!window.google?.accounts?.oauth2) return reject(new Error('Google sign-in did not load. Check your connection or ad blocker and reload.'));
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId(), scope: SCOPES,
      callback: r => { if (r.error) return reject(new Error(r.error_description || r.error)); token = r.access_token; tokenExp = Date.now() + (r.expires_in || 3600) * 1000; resolve(token); },
      error_callback: e => reject(new Error(e?.message || e?.type || 'Sign-in was closed'))
    });
    tokenClient.requestAccessToken({ prompt: token ? '' : 'consent' });
  });
}
async function gapi(path, params = {}) {
  const out = []; let pageToken;
  do {
    const u = new URL('https://classroom.googleapis.com/v1/' + path);
    for (const [k, v] of Object.entries(params)) [].concat(v).forEach(x => u.searchParams.append(k, x));
    if (pageToken) u.searchParams.set('pageToken', pageToken);
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) {
      let msg = r.status + ''; try { msg = (await r.json()).error?.message || msg; } catch (e) { }
      throw new Error(msg);
    }
    const j = await r.json();
    const key = Object.keys(j).find(k => Array.isArray(j[k]));
    if (key) out.push(...j[key]);
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}
async function sync() {
  if (!clientId()) { view = 'settings'; render(); toast('Add your Google Client ID first (steps are on this page)', 4500); return; }
  const btn = $('#syncBtn'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Syncing…'; syncing = true; topload(-1); if (!S.assignments.length) render();
  try {
    await getToken();
    const courses = await gapi('courses', { studentId: 'me', courseStates: 'ACTIVE', pageSize: 100 });
    const cutoff = Date.now() - S.settings.lookbackDays * DAY;
    let added = 0, updated = 0;
    const seen = new Set();
    let done = 0; topload(5);
    for (const c of courses) {
      topload(5 + Math.round(done++ / Math.max(1, courses.length) * 90)); btn.innerHTML = `<span class="spinner"></span>Syncing ${done}/${courses.length}…`;
      ensureCourse('g_' + c.id, c.name + (c.section ? ' · ' + c.section : ''));
      let work = [], subs = [];
      try {
        [work, subs] = await Promise.all([
          gapi(`courses/${c.id}/courseWork`, { courseWorkStates: 'PUBLISHED', pageSize: 100 }),
          gapi(`courses/${c.id}/courseWork/-/studentSubmissions`, { userId: 'me', pageSize: 100 })
        ]);
      } catch (e) { console.warn('course failed', c.name, e); continue; }
      const subBy = Object.fromEntries(subs.map(s => [s.courseWorkId, s]));
      for (const w of work) {
        let due = null;
        if (w.dueDate) {
          const t = w.dueTime || {};
          due = new Date(Date.UTC(w.dueDate.year, w.dueDate.month - 1, w.dueDate.day, t.hours ?? 23, t.minutes ?? 59)).toISOString();
        }
        const created = Date.parse(w.creationTime || 0);
        const ref = due ? Date.parse(due) : created;
        if (ref < cutoff) continue;
        const id = 'g_' + w.id; seen.add(id);
        const sub = subBy[w.id];
        const turnedIn = sub && (sub.state === 'TURNED_IN' || sub.state === 'RETURNED');
        let a = S.assignments.find(x => x.id === id);
        const type = w.workType === 'SHORT_ANSWER_QUESTION' || w.workType === 'MULTIPLE_CHOICE_QUESTION' ? 'discussion' : guessType(w.title || '', w.description || '');
        if (!a) {
          a = { id, source: 'classroom', created: Date.now(), status: 'todo', minutesSpent: 0, difficulty: 2, notes: '', subtasks: [], type };
          S.assignments.push(a); added++;
        } else updated++;
        Object.assign(a, {
          title: w.title || 'Untitled', courseId: 'g_' + c.id, due, points: w.maxPoints ?? null,
          link: w.alternateLink, description: (w.description || '').slice(0, 2000),
          late: !!sub?.late, grade: sub?.assignedGrade ?? null
        });
        if (!a.estEdited) a.estMinutes = estimate(a);
        if (turnedIn && a.status !== 'done') { a.status = 'done'; onCompleted(a); }
        if (!turnedIn && a.status === 'done' && !a.manualDone) a.status = a.minutesSpent ? 'doing' : 'todo';
      }
    }
    S.lastSync = Date.now(); save();
    toast(`Synced ${courses.length} classes · ${added} new, ${updated} updated`, 4000);
    if (view === 'settings') view = 'today';
    render(); checkReminders();
  } catch (e) {
    console.error(e);
    let m = e.message || String(e);
    if (/disabled|not been used|SERVICE_DISABLED/i.test(m)) m = 'The Classroom API is not enabled in your Google Cloud project.';
    else if (/admin|domain|policy|access_denied|not allowed/i.test(m)) m = 'Google blocked access. If this is a school account, your school may not allow outside apps. ' + m;
    toast('Sync failed: ' + m, 7000);
  } finally { syncing = false; topload(100); setTimeout(() => topload(null), 400); btn.disabled = false; btn.textContent = 'Sync Google Classroom'; if (!S.assignments.length) render(); }
}
function signOut() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => { });
  token = null; tokenExp = 0; toast('Signed out of Google');
}

// ---------- Backup / ICS ----------
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportICS() {
  const fmt = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const escI = s => String(s).replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Assignment Vault//EN'];
  const { days } = buildPlan();
  for (const a of S.assignments) if (a.due && a.status !== 'done') lines.push('BEGIN:VEVENT', `UID:due-${a.id}@assignmentvault`, `DTSTAMP:${fmt(Date.now())}`, `DTSTART:${fmt(a.due)}`, `DTEND:${fmt(a.due)}`, `SUMMARY:${escI('DUE: ' + a.title)}`, `DESCRIPTION:${escI(courseOf(a).name)}`, 'END:VEVENT');
  days.forEach(d => d.blocks.forEach((b, i) => lines.push('BEGIN:VEVENT', `UID:study-${b.a.id}-${dayKey(d.date)}-${i}@assignmentvault`, `DTSTAMP:${fmt(Date.now())}`, `DTSTART:${fmt(b.start)}`, `DTEND:${fmt(b.start.getTime() + b.len * 6e4)}`, `SUMMARY:${escI('Study: ' + b.a.title)}`, 'END:VEVENT')));
  lines.push('END:VCALENDAR');
  download('assignment-vault.ics', lines.join('\r\n'), 'text/calendar');
}
function loadDemo() {
  const now = Date.now(), at = (days, h = 23, m = 59) => { const d = new Date(now + days * DAY); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const C = { bio: ['g_demo_bio', 'AP Biology'], eng: ['g_demo_eng', 'English 10'], alg: ['g_demo_alg', 'Algebra II'], his: ['g_demo_his', 'World History'], sp: ['g_demo_sp', 'Spanish II'] };
  Object.values(C).forEach(([id, n]) => ensureCourse(id, n));
  const items = [
    ['bio', 'Unit 4 Test: Cell Respiration', 5, 'test', 100, 2], ['bio', 'Lab Report: Enzyme Activity', 3, 'essay', 50, 2],
    ['eng', 'Of Mice and Men Ch. 4-5 Reading', 1, 'reading', 10, 1], ['eng', 'Argumentative Essay Draft', 6, 'essay', 100, 2],
    ['alg', 'Worksheet 5.3 Logarithms', 0, 'homework', 20, 2], ['alg', 'Quiz: Exponential Functions', 2, 'quiz', 30, 2],
    ['his', 'Industrial Revolution Project', 9, 'project', 150, 2], ['his', 'Discussion post: Imperialism', -1, 'discussion', 10, 1],
    ['sp', 'Vocab Practice Unit 6', 1, 'homework', 15, 1], ['sp', 'Oral Presentation', 11, 'project', 50, 2]
  ];
  for (const [c, title, d, type, points, diff] of items) {
    const a = { id: 'demo_' + uid(), source: 'manual', title, courseId: C[c][0], due: at(d, d === 0 ? 22 : 23, d === 0 ? 0 : 59), type, points, difficulty: diff, status: 'todo', minutesSpent: 0, notes: '', subtasks: [] };
    a.estMinutes = estimate(a);
    if (type === 'project') a.subtasks = [{ text: 'Pick topic', done: true }, { text: 'Research / gather sources', done: false }, { text: 'Build it', done: false }, { text: 'Practice / proofread', done: false }];
    S.assignments.push(a);
  }
  save(); view = 'today'; render(); toast('Demo data loaded. Delete it any time in Settings.');
}
function checkReminders() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const soon = S.assignments.filter(a => a.status !== 'done' && a.due && new Date(a.due) > Date.now() && new Date(a.due) - Date.now() < DAY);
  const key = 'av.lastRemind.' + dayKey(new Date());
  if (soon.length && !sessionStorage.getItem(key)) {
    notify(`${soon.length} due in the next 24 hours`, soon.slice(0, 4).map(a => '• ' + a.title).join('\n'));
    sessionStorage.setItem(key, '1');
  }
}

// ---------- Events ----------
document.addEventListener('click', e => {
  const t = e.target.closest('[data-toggle],[data-open],[data-focus],[data-view],[data-action],[data-fstatus],[data-cal],[data-timer],[data-len],[data-edel],[data-goto],[data-goto-filter]');
  if (!t) return;
  if (t.dataset.toggle) { e.stopPropagation(); return toggleDone(t.dataset.toggle); }
  if (t.dataset.open) return openEditor(t.dataset.open);
  if (t.dataset.focus) { if (T.assignId !== t.dataset.focus && !T.running) { T.assignId = t.dataset.focus; T.logged = 0; } else if (!T.running) T.assignId = t.dataset.focus; view = 'focus'; return render(); }
  if (t.dataset.view) { view = t.dataset.view; $('.sidebar').classList.remove('open'); return render(); }
  if (t.dataset.goto) { e.preventDefault(); view = t.dataset.goto; return render(); }
  if (t.dataset.gotoFilter) { e.preventDefault(); filter.status = t.dataset.gotoFilter; view = 'assignments'; return render(); }
  if (t.dataset.fstatus) { filter.status = t.dataset.fstatus; return render(); }
  if (t.dataset.cal) { const v = Number(t.dataset.cal); if (v === 0) { calMonth = new Date(); calMonth.setDate(1); } else calMonth.setMonth(calMonth.getMonth() + v); return render(); }
  if (t.dataset.timer) { ({ toggle: timerToggle, reset: timerReset, skip: () => { logFocus(); T.left = 1; if (!T.running) { T.running = true; T.id = setInterval(tick, 1000); } } })[t.dataset.timer](); return; }
  if (t.dataset.len) { if (T.running) return toast('Pause first to change length'); S.settings.sessionLen = Number(t.dataset.len); save(); T.mode = 'focus'; T.total = T.left = S.settings.sessionLen * 60; return render(); }
  if (t.dataset.edel) { editSubs.splice(Number(t.dataset.edel), 1); return renderSubs(); }
  const act = t.dataset.action;
  if (act === 'sync') sync();
  else if (act === 'toggleSecret') { const i = t.parentElement.querySelector('input'); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; t.textContent = show ? 'Hide' : 'Show'; t.setAttribute('aria-label', show ? 'Hide Client ID' : 'Show Client ID'); }
  else if (act === 'add') openEditor();
  else if (act === 'demo') loadDemo();
  else if (act === 'signout') signOut();
  else if (act === 'export') download(`assignment-vault-backup-${dayKey(new Date())}.json`, JSON.stringify(S, null, 2), 'application/json');
  else if (act === 'ics') exportICS();
  else if (act === 'wipe') { if (confirm('Delete ALL assignments, classes and settings in this browser? This cannot be undone.')) { localStorage.removeItem(KEY); S = load(); ensureCourse('personal', 'Personal'); save(); render(); toast('All data deleted'); } }
  else if (act === 'notify') { if (typeof Notification === 'undefined') return toast('This browser does not support notifications'); Notification.requestPermission().then(p => { toast(p === 'granted' ? 'Reminders on' : 'Notifications were blocked'); render(); checkReminders(); }); }
  else if (act === 'markDoneFocus') { if (T.assignId) { logFocus(); const a = S.assignments.find(x => x.id === T.assignId); if (a && a.status !== 'done') toggleDone(a.id); T.assignId = null; render(); } }
  else if (act === 'saveSettings') {
    const st = S.settings;
    const v = (id, def) => { const el = $(id); return el ? el.value : def; };
    st.clientId = v('#sClient', st.clientId).trim();
    st.lookbackDays = Number(v('#sLook', st.lookbackDays)) || 45;
    document.querySelectorAll('[data-avail]').forEach(i => st.availability[Number(i.dataset.avail)] = Math.max(0, Number(i.value) || 0));
    st.startTime = v('#sStart', st.startTime) || '16:00';
    st.sessionLen = Math.min(120, Math.max(10, Number(v('#sSess', st.sessionLen)) || 45));
    st.breakLen = Math.min(30, Math.max(0, Number(v('#sBreak', st.breakLen)) || 0));
    st.horizon = Math.min(30, Math.max(3, Number(v('#sHorizon', st.horizon)) || 14));
    st.theme = v('#sTheme', st.theme); applyTheme(true);
    if (!T.running) { T.total = T.left = st.sessionLen * 60; }
    save(); render(); toast('Settings saved');
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('[data-fcourse]')) { filter.course = t.value; render(); }
  else if (t.matches('[data-ftype]')) { filter.type = t.value; render(); }
  else if (t.matches('[data-fsort]')) { filter.sort = t.value; render(); }
  else if (t.matches('[data-color]')) { S.courses[t.dataset.color].color = t.value; save(); render(); }
  else if (t.id === 'focusPick') { if (T.running) { logFocus(); } T.assignId = t.value || null; T.logged = Math.floor((T.total - T.left) / 60); render(); }
  else if (t.matches('[data-sub]')) { const [id, i] = t.dataset.sub.split('|'); const a = S.assignments.find(x => x.id === id); if (a) { a.subtasks[i].done = t.checked; save(); } }
  else if (t.matches('[data-esub]')) editSubs[Number(t.dataset.esub)].done = t.checked;
  else if (t.id === 'importFile' && t.files[0]) {
    t.files[0].text().then(txt => {
      const d = JSON.parse(txt);
      if (!Array.isArray(d.assignments)) throw new Error('Not an Assignment Vault backup');
      S = { ...load(), ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) } }; save(); render(); toast('Backup imported');
    }).catch(err => toast('Import failed: ' + err.message, 5000));
  }
  else if (t.closest('#editForm') && ['type', 'points', 'difficulty', 'courseId'].includes(t.name)) updateEstHint();
});
document.addEventListener('input', e => { if (e.target.matches('[data-etext]')) editSubs[Number(e.target.dataset.etext)].text = e.target.value; });
$('#searchBox').addEventListener('input', () => { if (!['today', 'assignments'].includes(view)) view = 'assignments'; render(); const s = $('#searchBox'); s.focus(); });
$('#syncBtn').onclick = sync;
$('#addBtn').onclick = () => openEditor();
$('#editForm').addEventListener('submit', saveEditor);
$('#modalClose').onclick = $('#cancelBtn').onclick = closeEditor;
$('#modalBack').addEventListener('mousedown', e => { if (e.target.id === 'modalBack') closeEditor(); });
$('#deleteBtn').onclick = () => { if (editing && confirm('Delete this assignment?')) { S.assignments = S.assignments.filter(a => a !== editing); save(); closeEditor(); render(); toast('Deleted'); } };
$('#addSubtask').onclick = () => { editSubs.push({ text: '', done: false }); renderSubs(); const ins = document.querySelectorAll('[data-etext]'); ins[ins.length - 1]?.focus(); };
function openMenu() { $('.sidebar').classList.add('open'); const b = $('#backdrop'); b.hidden = false; requestAnimationFrame(() => b.classList.add('show')); $('#menuToggle').setAttribute('aria-expanded', 'true'); }
function closeMenu() { const sb = $('.sidebar'); if (!sb || !sb.classList.contains('open')) return; sb.classList.remove('open'); const b = $('#backdrop'); b.classList.remove('show'); setTimeout(() => b.hidden = true, 200); $('#menuToggle').setAttribute('aria-expanded', 'false'); }
$('#menuToggle').onclick = () => $('.sidebar').classList.contains('open') ? closeMenu() : openMenu();
$('#moreBtn').onclick = openMenu;
$('#backdrop').onclick = closeMenu;
let touchX = null;
$('.sidebar').addEventListener('touchstart', e => touchX = e.touches[0].clientX, { passive: true });
$('.sidebar').addEventListener('touchend', e => { if (touchX !== null && touchX - e.changedTouches[0].clientX > 60) closeMenu(); touchX = null; }, { passive: true });
// sticky header shadow
window.addEventListener('scroll', () => $('.topbar').classList.toggle('scrolled', window.scrollY > 4), { passive: true });
// privacy / cookie notice
if (!localStorage.getItem('av.noticeSeen')) $('#cookieBanner').hidden = false;
$('#cookieOk').onclick = () => { try { localStorage.setItem('av.noticeSeen', '1'); } catch (e) { } $('#cookieBanner').hidden = true; };
function applyTheme(animate) {
  const sys = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  const t = S.settings.theme === 'system' ? sys : S.settings.theme;
  if (animate) { document.body.classList.add('theme-anim'); setTimeout(() => document.body.classList.remove('theme-anim'), 350); }
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'light' ? '#f5f1e8' : '#141311');
}
$('#themeBtn').onclick = () => { S.settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; applyTheme(true); save(); if (view === 'settings') render(); };
window.matchMedia && matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (S.settings.theme === 'system') applyTheme(true); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#modalBack').hidden) closeEditor();
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) && $('#modalBack').hidden) { e.preventDefault(); $('#searchBox').focus(); $('#searchBox').select(); return; }
  if (e.key === 'Escape' && document.activeElement.id === 'searchBox') { $('#searchBox').value = ''; $('#searchBox').blur(); render(); }
  if (e.key === 'Escape' && $('.sidebar').classList.contains('open')) closeMenu();
  if (e.key === 'n' && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && $('#modalBack').hidden) { e.preventDefault(); openEditor(); }
});
window.addEventListener('beforeunload', () => logFocus());

// ---------- Errors & offline ----------
window.addEventListener('error', e => { console.error(e.error || e.message); toast('Something went wrong. Try reloading. If it keeps happening, report it (link at the bottom).', 6000); });
window.addEventListener('unhandledrejection', e => { console.error(e.reason); });
window.addEventListener('offline', () => toast('You\'re offline. Everything still works, but syncing needs internet.', 5000));
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });

// ---------- Boot ----------
applyTheme(false);
save();
render();
checkReminders();
setInterval(() => { if (!['focus','settings'].includes(view) && $('#modalBack').hidden) render(); }, 60000);
})();
