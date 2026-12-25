// 專案頁（#/projects/<專案 id>，20261206 回饋 91d0f64e：「每個專案點進去應該要有自己獨立的頁面、甘特圖、任務清單和我的紀錄」）
// 全部讀現有資料、不另存：任務＝tasks.project_id、目標＝goals.project_id、筆記＝projects.notes（同專案編輯的「備註」）、
// 歷程＝這些任務的進度紀錄、計時、建立與完成（data.projectTimeline）。甘特圖一列一個目標（data.projectGanttData）。
import * as data from '../data.js?v=202612251852';
import { state, refreshProjects, refreshTasks } from '../store.js?v=202612251852';
import { $, esc, toast, areaChip } from '../ui.js?v=202612251852';
import { formatShort, formatHMS, formatTime, today, addDays, weekStart } from '../dates.js?v=202612251852';
import { taskItemHTML } from './task-item.js?v=202612251852';
import { bindTaskList } from './task-actions.js?v=202612251852';
import { openProjectDialog, openGoalDialog } from './projects.js?v=202612251852';
import { PAGE_SIZE, bindPager, pageOf, pagerHTML } from './pager.js?v=202612251852';

const SCALE_KEY = 'lifeos-pjp-scale';
const SCALES = { week: { label: '週', day: 32 }, month: { label: '月', day: 12 }, quarter: { label: '季', day: 5 } };
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const dowOf = (d) => new Date(`${d}T12:00:00+08:00`).getUTCDay();
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const TL_KIND = { created: '新增', done: '完成', memo: '進度', time: '計時' };
const TL_PAGE = 40;

export function mountProjectPage(root, projectId) {
  let scale = 'month';
  try { scale = SCALES[localStorage.getItem(SCALE_KEY)] ? localStorage.getItem(SCALE_KEY) : 'month'; } catch { /* 忽略 */ }
  let entries = [];
  let entriesKey = '';
  let tlShown = TL_PAGE;
  let notesTimer = null;
  let notesSaving = Promise.resolve();
  let scrolled = false;
  let taskTab = ''; // 目前看哪一組（data.TASK_GROUPS 的鍵）；空的＝第一個有任務的
  let taskPage = 0;

  root.innerHTML = `
    <header class="page-head pjp-head">
      <div class="pjp-title">
        <a class="sub pjp-back" href="#/projects">‹ 專案與目標</a>
        <h1 id="pjp-name"></h1>
        <div class="task-meta" id="pjp-meta"></div>
      </div>
      <div class="cal-tools"><button class="btn-ghost" id="pjp-edit">編輯專案</button></div>
    </header>
    <div id="pjp-body">
      <section class="card pjp-stats" id="pjp-stats"></section>
      <section class="card gantt-card">
        <div class="day-head">
          <h2>甘特圖</h2>
          <div class="pjp-gt-tools">
            <div class="seg" id="pjp-scale" role="group" aria-label="時間縮放">
              ${Object.entries(SCALES).map(([k, v]) => `<button type="button" data-scale="${k}">${v.label}</button>`).join('')}
            </div>
            <button class="btn-timer" id="pjp-today">回到今天</button>
          </div>
        </div>
        <div class="gantt-wrap" id="pjp-gantt"></div>
        <p class="sub gantt-legend">
          <span><i class="lg-bar"></i>目標的期間（第一件到最後一件任務）</span>
          <span><i class="lg-dot"></i>任務（實心＝完成）</span><span><i class="lg-ms"></i>目標期限</span><span><i class="lg-today"></i>今天</span>
        </p>
      </section>
      <div class="pjp-cols">
        <section class="card pjp-tasks">
          <div class="day-head"><h2>任務</h2><span class="sub" id="pjp-task-count"></span></div>
          <form class="pj-add" id="pjp-add">
            <input name="title" placeholder="新增任務到這個專案" aria-label="新增任務到這個專案" required maxlength="200">
            <input type="date" name="due_date" aria-label="到期日（可留白）" title="到期日（可留白）">
            <button class="btn-timer">新增</button>
          </form>
          <div class="pjp-tabs" id="pjp-tabs" role="group" aria-label="看哪些任務"></div>
          <div id="pjp-task-groups"></div>
        </section>
        <section class="card pjp-log">
          <div class="day-head"><h2>我的紀錄</h2><span class="sub" id="pjp-notes-state"></span></div>
          <textarea id="pjp-notes" rows="5" maxlength="20000" placeholder="這個專案的想法、會議重點、決定……（和「編輯專案」的備註是同一份，自動儲存）"></textarea>
          <h3 class="pjp-sub">歷程</h3>
          <ol class="pjp-timeline" id="pjp-timeline"></ol>
        </section>
      </div>
      <section class="card">
        <div class="day-head"><h2>目標</h2><button class="btn-timer" id="pjp-new-goal">＋ 目標</button></div>
        <ul class="goal-list" id="pjp-goals"></ul>
      </section>
    </div>`;

  const project = () => state.projects.find((p) => p.id === projectId);

  $('#pjp-edit', root).onclick = () => { const p = project(); if (p) openProjectDialog(p); };
  $('#pjp-new-goal', root).onclick = () => { const p = project(); if (p) openGoalDialog(null, { project_id: p.id, area_id: p.area_id }); };
  $('#pjp-scale', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-scale]');
    if (!b) return;
    scale = b.dataset.scale;
    try { localStorage.setItem(SCALE_KEY, scale); } catch { /* 忽略 */ }
    renderGantt();
    scrollToToday();
  });
  $('#pjp-today', root).onclick = () => scrollToToday(true);
  $('#pjp-gantt', root).addEventListener('click', (e) => {
    const ms = e.target.closest('[data-goal]');
    if (ms) { const g = state.goals.find((x) => x.id === ms.dataset.goal); if (g) openGoalDialog(g); return; }
    const dot = e.target.closest('[data-task]');
    if (dot) { const t = state.tasks.find((x) => x.id === dot.dataset.task); if (t) import('./task-actions.js?v=202612251852').then((m) => m.openTaskEditor(t)); }
  });
  $('#pjp-goals', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-goal]');
    const g = b && state.goals.find((x) => x.id === b.dataset.goal);
    if (g) openGoalDialog(g);
  });

  // 任務：和任務管理同一套勾完成、計時、星標、編輯
  bindTaskList($('#pjp-task-groups', root));
  bindPager($('#pjp-task-groups', root), (_, page) => { taskPage = page; renderTasks(projectTasks()); }, () => $('#pjp-tabs', root));
  $('#pjp-tabs', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    taskTab = b.dataset.tab;
    taskPage = 0;
    renderTasks(projectTasks());
    $(`[data-tab="${taskTab}"]`, root)?.focus({ preventScroll: true });
  });
  $('#pjp-add', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = project();
    const f = e.target;
    try {
      const created = await data.createTaskAtProjectEnd({ title: f.title.value, area_id: p.area_id, project_id: p.id, due_date: f.due_date.value || null }, state.tasks);
      f.title.value = '';
      await refreshTasks();
      // 切到新任務所在的分頁，才看得到剛新增的
      const group = taskGroups(projectTasks()).find((g) => g.tasks.some((t) => t.id === created.id));
      if (group) {
        taskTab = group.key;
        taskPage = Math.floor(group.tasks.findIndex((t) => t.id === created.id) / PAGE_SIZE);
        renderTasks(projectTasks());
      }
      toast(group ? `已新增到「${group.label}」` : '已新增任務');
      f.title.focus();
    } catch (err) { toast(err.message, true); }
  });

  // 筆記：停止輸入 0.8 秒存（同靈感）；離開欄位時馬上存；只寫 notes
  const notesEl = $('#pjp-notes', root);
  const saveNotes = () => {
    clearTimeout(notesTimer);
    const p = project();
    const v = notesEl.value;
    if (!p || (p.notes || '') === v) return notesSaving;
    $('#pjp-notes-state', root).textContent = '儲存中…';
    notesSaving = notesSaving.then(() => data.saveProject({ ...p, notes: v }))
      .then(async () => { await refreshProjects(); $('#pjp-notes-state', root).textContent = '已儲存'; })
      .catch((err) => { $('#pjp-notes-state', root).textContent = '沒有存到'; toast(err.message, true); });
    return notesSaving;
  };
  notesEl.addEventListener('input', () => { clearTimeout(notesTimer); notesTimer = setTimeout(saveNotes, 800); $('#pjp-notes-state', root).textContent = ''; });
  notesEl.addEventListener('blur', saveNotes);
  window.addEventListener('hashchange', saveNotes, { once: true });

  $('#pjp-timeline', root).addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) { tlShown += TL_PAGE; renderTimeline(); }
  });

  function scrollToToday(smooth = false) {
    const wrap = $('#pjp-gantt', root);
    const line = wrap.querySelector('.gt-row:not(.gt-head) .gt-today');
    if (line) wrap.scrollTo({ left: Math.max(0, line.offsetLeft - 3 * SCALES[scale].day), behavior: smooth ? 'smooth' : 'auto' });
  }

  function projectTasks() {
    return state.tasks.filter((t) => t.project_id === projectId);
  }

  /** 計時紀錄不在 store（store 只有近期的），任務或累計秒數有變才重讀 */
  function loadEntries(ts) {
    const key = ts.map((t) => `${t.id}:${t.actual_sec || 0}`).join(',');
    if (key === entriesKey) return;
    entriesKey = key;
    data.listEntriesForTasks(ts.map((t) => t.id)).then((rows) => { entries = rows; renderTimeline(); })
      .catch((err) => toast(`讀取計時紀錄失敗：${err.message}`, true));
  }

  function render() {
    const p = project();
    if (!p) {
      $('#pjp-name', root).textContent = '找不到這個專案';
      $('#pjp-meta', root).innerHTML = '<span class="sub">可能已經刪除（30 天內可在「數據與備份」的垃圾桶還原）。</span>';
      $('#pjp-body', root).hidden = true;
      $('#pjp-edit', root).hidden = true;
      return;
    }
    $('#pjp-body', root).hidden = false;
    $('#pjp-edit', root).hidden = false;
    $('#pjp-name', root).textContent = p.name;
    $('#pjp-meta', root).innerHTML = `${areaChip(state.areasById[p.area_id])}<span>${data.PROJECT_STATUS[p.status]}</span>
      ${p.start_date || p.end_date ? `<span>${p.start_date ? formatShort(p.start_date) : '？'}–${p.end_date ? formatShort(p.end_date) : '？'}</span>` : ''}`;
    if (document.activeElement !== notesEl && notesEl.value !== (p.notes || '')) notesEl.value = p.notes || '';

    const ts = projectTasks();
    renderStats(p, ts);
    renderGantt();
    if (!scrolled) { scrolled = true; setTimeout(() => scrollToToday(), 0); }
    renderTasks(ts);
    renderGoals(p);
    loadEntries(ts);
    renderTimeline();
  }

  function renderStats(p, ts) {
    const pr = data.progressOf(state.tasks, 'project_id', p.id);
    const open = ts.filter(data.isOpen);
    const t = today();
    const overdue = open.filter((x) => { const d = data.taskDay(x); return d && d < t; }).length;
    const sec = ts.reduce((s, x) => s + (x.actual_sec || 0), 0);
    const step = data.nextStepOf(p, state.tasks);
    const stepText = step ? (step.kind === 'task' ? step.task.title : step.text) : '';
    $('#pjp-stats', root).innerHTML = `
      <div class="pjp-stat"><span class="sub">進度</span><b>${pr.done}／${pr.total}</b>
        <span class="progress-bar" role="img" aria-label="完成 ${pr.pct}%"><span style="width:${pr.pct}%"></span></span></div>
      <div class="pjp-stat"><span class="sub">未完成</span><b>${open.length}</b>${overdue ? `<span class="overdue">過期 ${overdue}</span>` : ''}</div>
      <div class="pjp-stat"><span class="sub">累計投入</span><b>${sec ? formatHMS(sec) : '—'}</b></div>
      <div class="pjp-stat pjp-next"><span class="sub">下一步</span><b>${stepText ? esc(stepText) : '還沒有'}</b></div>`;
  }

  const taskGroups = (ts) => data.taskDateGroups([...ts].sort(data.compareTasksByDate));

  // 20261225 回饋 ae5245d0：原本所有分組一路往下排，要滑到最底才看得到「沒有日期」。改成分頁，一次只看一組，超過 20 件再翻頁
  function renderTasks(ts) {
    const groups = taskGroups(ts);
    $('#pjp-task-count', root).textContent = `未完成 ${ts.filter(data.isOpen).length}・完成 ${ts.filter((t) => t.status === 'done').length}`;
    const now = groups.find((g) => g.key === taskTab) || groups[0]; // 這一組做完清空了就回到第一組
    $('#pjp-tabs', root).innerHTML = groups.map((g) => `<button type="button" class="${g.key === 'overdue' ? 'late' : ''}" data-tab="${g.key}" aria-pressed="${g === now}">${g.label} <span class="seg-n">${g.tasks.length}</span></button>`).join('');
    if (!now) {
      $('#pjp-task-groups', root).innerHTML = '<p class="sub">還沒有任務，在上面新增第一件。</p>';
      return;
    }
    const pg = pageOf(now.tasks, now.key === taskTab ? taskPage : 0);
    taskTab = now.key;
    taskPage = pg.page;
    $('#pjp-task-groups', root).innerHTML = `<ul class="task-list">${pg.items.map((t) => taskItemHTML(t, state.areasById, { memos: state.memosByTask[t.id], running: state.running })).join('')}</ul>${pagerHTML('tasks', pg)}`;
  }

  function renderGoals(p) {
    const goals = data.projectGoals(state.goals, p.id);
    $('#pjp-goals', root).innerHTML = goals.length ? goals.map((g) => {
      const pr = data.progressOf(state.tasks, 'goal_id', g.id);
      const overdue = g.status === 'active' && g.due_date && g.due_date < today();
      return `<li class="${g.status !== 'active' ? 'muted' : ''}"><button type="button" class="goal-row" data-goal="${g.id}">
        <span class="goal-title">${g.status === 'done' ? '✓ ' : ''}${esc(g.title)}${g.mainline ? ' <span class="ml-tag" title="身分主線">★主線</span>' : ''}</span>
        ${g.period ? `<span class="sub">${data.periodLabel(g.period)}</span>` : ''}
        ${g.due_date ? `<span class="${overdue ? 'overdue' : 'sub'}">${overdue ? '已過期 ' : '期限 '}${formatShort(g.due_date)}</span>` : ''}
        <span class="sub">${data.GOAL_STATUS[g.status]}</span>
        <span class="pj-goal-pr"><span class="progress-bar"><span style="width:${pr.pct}%"></span></span>${pr.total ? `${pr.done}/${pr.total}` : '還沒掛任務'}</span>
      </button></li>`;
    }).join('') : '<li class="empty">還沒有目標。按「＋ 目標」新增，任務可以在編輯時掛到目標上，甘特圖就會一個目標一列。</li>';
  }

  function renderTimeline() {
    const p = project();
    if (!p) return;
    const all = data.projectTimeline(projectTasks(), state.memosByTask, entries);
    const shown = all.slice(0, tlShown);
    let lastDay = '';
    const rows = shown.map((x) => {
      const d = new Date(x.at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }); // 台北日期 YYYY-MM-DD
      const head = d !== lastDay ? `<li class="pjp-tl-day">${formatShort(d)}${d === today() ? '（今天）' : ''}</li>` : '';
      lastDay = d;
      const what = x.kind === 'memo' ? `<span class="pjp-tl-text">${esc(x.text)}</span>`
        : x.kind === 'time' ? `<span class="sub">${formatHMS(x.sec)}</span>` : '';
      return `${head}<li class="pjp-tl pjp-tl-${x.kind}"><span class="pjp-tl-kind">${TL_KIND[x.kind]}</span>
        <span class="pjp-tl-time sub">${formatTime(x.at)}</span><span class="pjp-tl-task">${esc(x.task.title)}</span>${what}</li>`;
    }).join('');
    $('#pjp-timeline', root).innerHTML = rows
      ? rows + (all.length > shown.length ? `<li><button type="button" class="btn-ghost" data-more>再看 ${Math.min(TL_PAGE, all.length - shown.length)} 筆（共 ${all.length}）</button></li>` : '')
      : '<li class="sub">還沒有紀錄。任務的進度紀錄、計時、完成都會出現在這裡。</li>';
  }

  function renderGantt() {
    const p = project();
    if (!p) return;
    root.querySelectorAll('#pjp-scale [data-scale]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scale === scale)));
    const dayW = SCALES[scale].day;
    const t = today();
    const g = data.projectGanttData(p, state.goals, state.tasks, t);
    let start = [g.min, addDays(t, -7)].sort()[0];
    let end = [g.max, addDays(t, scale === 'week' ? 28 : 90)].sort().at(-1);
    start = weekStart(addDays(start, -3));
    end = addDays(weekStart(addDays(end, 7)), 6);
    const n = daysBetween(start, end) + 1;
    const x = (d) => daysBetween(start, d) * dayW;
    const days = Array.from({ length: n }, (_, i) => addDays(start, i));
    const months = [];
    for (const d of days) {
      const key = d.slice(0, 7);
      if (months.at(-1)?.key !== key) months.push({ key, count: 0 });
      months.at(-1).count++;
    }
    const monthHead = months.map((m) => `<div class="gt-month" style="width:${m.count * dayW}px"><span>${Number(m.key.slice(0, 4))}/${Number(m.key.slice(5))}</span></div>`).join('');
    const tickHead = scale === 'week'
      ? days.map((d) => `<div class="gt-tick ${d === t ? 'is-today' : ''} ${[0, 6].includes(dowOf(d)) ? 'wkend' : ''}" style="width:${dayW}px"><span>${Number(d.slice(8))}</span><small>${WEEKDAYS[dowOf(d)]}</small></div>`).join('')
      : days.filter((d) => dowOf(d) === 1).map((d) => `<div class="gt-tick" style="width:${7 * dayW}px"><span>${formatShort(d)}</span></div>`).join('');
    const color = esc(state.areasById[p.area_id]?.color || '#888');
    const track = (inner) => `<div class="gt-track" style="width:${n * dayW}px;--dw:${dayW}px">${inner}<div class="gt-today" style="left:${x(t) + dayW / 2}px"></div></div>`;
    const bar = (s, e, pr, label, extra = '') => `<span class="gt-bar ${extra}" style="left:${x(s)}px;width:${(daysBetween(s, e) + 1) * dayW}px;--c:${color}"
        title="${esc(label)}（${formatShort(s)}–${formatShort(e)}）"><span class="gt-fill" style="width:${pr.pct}%"></span><span class="gt-text">${esc(label)}${pr.total ? `・${pr.done}/${pr.total}` : ''}</span></span>`;
    const dots = (marks) => marks.map((m) => `<button type="button" class="gt-dot ${m.task.status === 'done' ? 'done' : ''} ${m.task.status !== 'done' && data.isOpen(m.task) && m.day < t ? 'late' : ''}" data-task="${m.task.id}"
        style="left:${x(m.day) + dayW / 2}px;--c:${color}" aria-label="${esc(m.task.title)}，${formatShort(m.day)}" title="${esc(m.task.title)}（${formatShort(m.day)}${m.task.status === 'done' ? '・完成' : ''}）"></button>`).join('');
    const ms = (goal) => goal.due_date ? `<button type="button" class="gt-ms ${goal.status === 'done' ? 'done' : ''}" data-goal="${goal.id}" style="left:${x(goal.due_date) + dayW / 2}px;--c:${color}"
        aria-label="目標期限：${esc(goal.title)}，${formatShort(goal.due_date)}" title="${esc(goal.title)}（期限 ${formatShort(goal.due_date)}）"></button>` : '';
    const o = g.overall;
    const top = `<div class="gt-row pjp-gt-overall"><div class="gt-label"><b>整個專案</b></div>${track(o.start
      ? bar(o.start, o.end, o.progress, p.name, o.inferred ? 'inferred' : '')
      : '<span class="gt-empty">還沒有日期：在「編輯專案」填開始／結束日，或幫任務設日期</span>')}</div>`;
    const rows = g.rows.map((r) => {
      const label = r.kind === 'goal' ? esc(r.goal.title) : '其他任務';
      const inner = (r.start && r.marks.length ? bar(r.marks[0].day, r.marks.at(-1).day, r.progress, r.kind === 'goal' ? r.goal.title : '其他任務', 'inferred') : '')
        + dots(r.marks) + (r.kind === 'goal' ? ms(r.goal) : '')
        + (!r.marks.length && !(r.kind === 'goal' && r.goal.due_date) ? '<span class="gt-empty">還沒有有日期的任務</span>' : '');
      return `<div class="gt-row"><div class="gt-label">${r.kind === 'goal' ? '<span class="gt-ms-icon" aria-hidden="true">◆</span>' : ''}<span>${label}</span></div>${track(inner)}</div>`;
    }).join('');
    $('#pjp-gantt', root).innerHTML = `
      <div class="gantt ${scale}" style="width:calc(var(--gt-label) + ${n * dayW}px)">
        <div class="gt-row gt-head"><div class="gt-label gt-corner">目標</div><div class="gt-track gt-head-track" style="width:${n * dayW}px">
          <div class="gt-months">${monthHead}</div><div class="gt-ticks">${tickHead}</div></div></div>
        ${top}${rows}
      </div>`;
  }

  return render;
}
