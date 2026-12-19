// 任務列上的操作（完成、星標、編輯、刪除），任務管理與總覽共用
import * as data from '../data.js?v=202612191752';
import { state, refreshTasks } from '../store.js?v=202612191752';
import { $, esc, toast, confirmDialog, linkify, formatDateTime, pastedLink } from '../ui.js?v=202612191752';
import { toLocalInput, fromLocalInput, today, formatShort, localDate, formatHMS, formatClock } from '../dates.js?v=202612191752';

async function run(fn, okMsg) {
  try {
    await fn();
    await refreshTasks();
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast(e.message, true);
  }
}

// 完成動畫的時間軸（毫秒）：畫刪除線（CSS 0.5 秒）→ 停留 → 淡出 → 收合 → 重新讀取
const FADE_AT = 1800;
const COLLAPSE_AT = 2400;
const DONE_AT = 3000;
const pending = new Map(); // taskId → 計時器，動畫期間再點一次勾勾可取消

const rowsOf = (id) => [...document.querySelectorAll(`.task[data-id="${CSS.escape(id)}"]`)];

/**
 * 打勾完成：資料立刻寫入，但畫面先播「畫線 → 淡出 → 收合」動畫（約 3 秒）才重新整理，
 * 讓使用者看得到自己完成了什麼。動畫期間再點一次勾勾＝取消完成。
 */
async function completeWithAnimation(id) {
  const rows = rowsOf(id);
  rows.forEach((li) => {
    li.classList.add('completing');
    li.querySelector('.task-done').checked = true;
  });
  const timers = [
    setTimeout(() => rowsOf(id).forEach((li) => li.classList.add('leaving')), FADE_AT),
    setTimeout(() => rowsOf(id).forEach((li) => {
      li.style.height = `${li.offsetHeight}px`;
      void li.offsetHeight; // 先固定高度，下一格才有收合動畫
      li.classList.add('collapsing');
    }), COLLAPSE_AT),
    setTimeout(() => {
      pending.delete(id);
      refreshTasks();
    }, DONE_AT),
  ];
  pending.set(id, timers);
  try {
    await data.setTaskDone(id, true, state.running);
    toast('已完成 ✓');
  } catch (e) {
    cancelAnimation(id);
    toast(e.message, true);
    refreshTasks();
  }
}

function cancelAnimation(id) {
  (pending.get(id) || []).forEach(clearTimeout);
  pending.delete(id);
  rowsOf(id).forEach((li) => {
    li.classList.remove('completing', 'leaving', 'collapsing');
    li.style.height = '';
    li.querySelector('.task-done').checked = false;
  });
}

/**
 * 綁在 <ul> 上的事件委派
 * @param {{ animateDone?: () => boolean }} opts animateDone＝完成後任務會從這個清單消失時回傳 true
 */
export function bindTaskList(ul, { animateDone = () => true } = {}) {
  ul.addEventListener('change', (e) => {
    if (!e.target.matches('.task-done')) return;
    const id = e.target.closest('.task').dataset.id;
    if (pending.has(id)) { // 動畫中再點一次：取消完成
      cancelAnimation(id);
      run(() => data.setTaskDone(id, false), '已取消完成');
      return;
    }
    if (e.target.checked && animateDone()) return completeWithAnimation(id);
    run(() => data.setTaskDone(id, e.target.checked, state.running), e.target.checked ? '已完成 ✓' : '已改回未完成');
  });
  ul.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('.task').dataset.id;
    const task = state.tasks.find((t) => t.id === id);
    if (!task) return;
    if (btn.dataset.act === 'star') run(() => data.updateTask(id, { starred: !task.starred }));
    if (btn.dataset.act === 'edit') openTaskEditor(task);
    if (btn.dataset.act === 'memo') openMemoDialog(task.id);
    if (btn.dataset.act === 'start') startTimer(task);
    if (btn.dataset.act === 'pause') run(() => data.stopTimer(state.running), '已暫停，用時已記錄');
    if (btn.dataset.act === 'delete') {
      if (state.running?.task_id === id) return toast('這個任務正在計時，請先暫停再刪除', true);
      if (await confirmDialog(`確定刪除「${task.title}」？此操作無法復原。`)) {
        run(() => data.deleteTask(id), '已刪除');
      }
    }
  });
}

/** 開始計時；若別的任務正在計時，先問要不要切換（同時只能有一個計時） */
export async function startTimer(task) {
  const running = state.running;
  if (running) {
    const other = state.tasks.find((t) => t.id === running.task_id);
    const ok = await confirmDialog(`目前正在計時「${other?.title || '其他任務'}」。要先結束它，改計時「${task.title}」嗎？`, '切換計時');
    if (!ok) return;
  }
  run(async () => {
    if (running) await data.stopTimer(running);
    await data.startTimer(task);
  }, '開始計時');
}

// ===== 工作看板 20261106：工作種類與專案標籤（work_tags，kind='type'／'project'），可選既有的或直接打新名稱 =====
const tagKind = (w) => w.kind || 'type';
/** 某一類、還在用的標籤（keepId：目前任務正在用的，即使停用也列出） */
export const workTagsOf = (kind, keepId = null) =>
  state.workTags.filter((w) => tagKind(w) === kind && (w.active !== false || w.id === keepId));

/**
 * 把輸入的名稱換成 work_tags 的 id：留白＝null；同名的沿用，沒有就建立（data.ensureWorkTag）。
 * 專案標籤只是看板上的標籤，不建立 projects 的專案（使用者決定 2026-11-06）。
 */
export async function resolveWorkTags({ type, project }) {
  const t = await data.ensureWorkTag(type, 'type');
  const p = await data.ensureWorkTag(project, 'project');
  if ([t, p].some((x) => x && !state.workTags.some((w) => w.id === x.id))) {
    state.workTags = await data.listWorkTags(); // 有新建的標籤：重讀，下一次重畫的選單就有它
  }
  return { work_type_id: t?.id || null, work_project_tag_id: p?.id || null };
}

/**
 * 20261216 回饋 e96b1450、5bef4c0a：編輯視窗裡的計時——開始／暫停，並列出這件任務的計時紀錄，每筆可修改開始與結束
 * （忘記關的，把結束時間改成實際停下的時間）。改完都走 data.updateEntry，用時由資料庫觸發器重算。
 */
function mountEditorTimer(box, task, form) {
  if (!box) return;
  let entries = null;
  let editing = null;
  const hm = (iso) => new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const render = () => {
    if (!box.isConnected) return;
    const run = state.running?.task_id === task.id ? state.running : null;
    const open = data.isOpen(task);
    const list = entries || [];
    const total = list.filter((e) => e.ended_at).reduce((n, e) => n + data.entrySeconds(e), 0);
    const row = (e) => {
      if (editing === e.id) {
        return `<li class="te-entry editing" data-entry="${e.id}">
          <label>開始<input type="datetime-local" data-f="start" value="${toLocalInput(e.started_at)}"></label>
          <label>結束<input type="datetime-local" data-f="end" value="${e.ended_at ? toLocalInput(e.ended_at) : ''}"></label>
          ${e.ended_at ? '' : '<p class="sub">還在計時：填結束時間＝在那個時間停下（例如忘記關的，填實際做完的時間）；留白＝繼續計時。</p>'}
          <span class="te-entry-act"><button type="button" class="btn-ghost" data-te="cancel">取消</button><button type="button" class="btn-primary" data-te="save">儲存</button></span></li>`;
      }
      return `<li class="te-entry" data-entry="${e.id}">
        <span class="te-entry-t">${hm(e.started_at)}–${e.ended_at ? hm(e.ended_at).replace(/^.*?\s/, '') : '計時中'}</span>
        <span class="sub">${e.ended_at ? formatHMS(data.entrySeconds(e)) : ''}${e.source === 'manual' ? '・補記' : ''}</span>
        <span class="te-entry-act"><button type="button" class="btn-ghost" data-te="edit">修改</button>${e.ended_at ? '<button type="button" class="btn-ghost danger" data-te="del">刪除</button>' : ''}</span></li>`;
    };
    box.innerHTML = `
      <div class="te-timer-row">
        ${run ? `<span class="clock" data-since="${run.started_at}">${formatClock((Date.now() - new Date(run.started_at)) / 1000)}</span>
          <button type="button" class="btn-timer on" data-te="pause">⏸ 暫停</button>`
          : open ? '<button type="button" class="btn-timer" data-te="start">▶ 開始計時</button>' : ''}
        <span class="sub">${entries == null ? '讀取計時紀錄…' : list.length ? `計時 ${list.length} 筆・合計 ${formatHMS(total)}` : '還沒有計時紀錄'}</span>
      </div>
      ${list.length ? `<details class="td-history te-entries" ${run || editing ? 'open' : ''}><summary>計時紀錄（忘記關可以按「修改」）</summary>
        <ul>${list.map(row).join('')}</ul></details>` : ''}`;
  };
  const load = async () => {
    try { entries = await data.listEntriesForTask(task.id); } catch { entries = []; }
    render();
  };
  // 改了計時之後：重讀資料，任務狀態（待辦 → 進行中）同步到表單，免得按儲存時被改回去
  const after = async (msg) => {
    await refreshTasks();
    const fresh = state.tasks.find((t) => t.id === task.id);
    if (fresh) { task = fresh; if (form.status && form.status.value === 'todo' && fresh.status === 'doing') form.status.value = 'doing'; }
    editing = null;
    await load();
    if (msg) toast(msg);
  };
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault(); });
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-te]');
    if (!b) return;
    const act = b.dataset.te;
    const li = b.closest('[data-entry]');
    const entry = li && entries?.find((x) => x.id === li.dataset.entry);
    try {
      if (act === 'start') {
        const running = state.running;
        if (running) {
          const other = state.tasks.find((t) => t.id === running.task_id);
          if (!(await confirmDialog(`目前正在計時「${other?.title || '其他任務'}」。要先結束它，改計時「${task.title}」嗎？`, '切換計時'))) return;
          await data.stopTimer(running);
        }
        await data.startTimer(task);
        await after('開始計時');
      } else if (act === 'pause') {
        await data.stopTimer(state.running);
        await after('已暫停，用時已記錄');
      } else if (act === 'edit') { editing = entry.id; render(); li.parentElement.querySelector('.editing input')?.focus(); }
      else if (act === 'cancel') { editing = null; render(); }
      else if (act === 'save') {
        const start = fromLocalInput(li.querySelector('[data-f=start]').value);
        const end = fromLocalInput(li.querySelector('[data-f=end]').value);
        await data.updateEntry(entry, start, end);
        await after(!entry.ended_at && end ? '已在那個時間停止計時' : '已修改計時');
      } else if (act === 'del') {
        if (!(await confirmDialog('把這筆計時移到垃圾桶？用時會從任務扣掉，30 天內可在「數據與備份」還原。'))) return;
        await data.deleteEntry(entry.id);
        await after('已刪除這筆計時');
      }
    } catch (err) { toast(err.message, true); }
  });
  render();
  load();
}

/** 20261121 改期歷程：原本哪天、每次改到哪天、原因（只讀） */
function historyHTML(rows) {
  if (!rows?.length) return '';
  return `<details class="td-history"><summary>延過 ${rows.length} 次・原本 ${formatShort(rows[0].from_day)}</summary><ol>${rows.map((r) =>
    `<li>${formatShort(r.from_day)} → ${r.to_day ? formatShort(r.to_day) : '沒有日期'}${r.reason ? `・${data.RESCHEDULE_REASONS[r.reason] || ''}` : ''}<span class="sub">（${formatShort(localDate(r.created_at))} 改）</span></li>`).join('')}</ol></details>`;
}

/** 20261122 AI 改過這件任務的紀錄（MCP update_task）：只讀，打開編輯視窗後再補上 */
const aiVal = (k, v) => {
  if (v == null || v === '') return '（空）';
  if (k === 'priority') return ['', '高', '中', '低'][v] || v;
  if (k === 'status') return { todo: '待辦', doing: '進行中', done: '完成', dropped: '放棄' }[v] || v;
  if (k === 'starred') return v ? '★' : '☆';
  if (k === 'scheduled_start') return formatDateTime(v);
  if (k === 'due_date') return formatShort(v);
  return String(v);
};
async function fillAiEdits(box, taskId) {
  try {
    const rows = await data.listAiTaskEdits(taskId);
    if (!rows.length || !box.isConnected) return;
    box.innerHTML = `<details class="td-history"><summary>AI 改過 ${rows.length} 次</summary><ol>${rows.map((r) => `<li>${Object.entries(r.changes || {}).map(([k, [a, b]]) =>
      `${esc(data.AI_EDIT_FIELDS[k] || k)}：${esc(aiVal(k, a))} → ${esc(aiVal(k, b))}`).join('；')}${r.reason ? `<span class="sub">・${esc(r.reason)}</span>` : ''}<span class="sub">（${esc(formatDateTime(r.created_at))}）</span></li>`).join('')}</ol></details>`;
    box.hidden = false;
  } catch { /* 讀不到就不顯示 */ }
}

export function openTaskEditor(task) {
  const dlg = $('#task-dialog');
  const form = $('form', dlg);
  // 工作（列入工作看板的領域）或已有工作標籤的任務：顯示工作種類與專案標籤；專案選單只在已掛 projects 時保留
  const isWork = data.isWorkTask(task, state.areasById) || !!task.work_type_id || !!task.work_project_tag_id;
  const tagLabel = (id) => state.workTags.find((w) => w.id === id)?.label || '';
  const tagOptions = (kind, keepId) => workTagsOf(kind, keepId).map((w) => `<option value="${esc(w.label)}"></option>`).join('');
  const showProject = !isWork || !!task.project_id;
  form.innerHTML = `
    <h2>編輯任務${task.case_no ? ` <span class="wb-case">${esc(task.case_no)}</span>` : ''}</h2>
    <label>任務名稱<input name="title" required value="${esc(task.title)}"></label>
    <div class="te-timer" data-timer></div>
    <div class="row">
      <label>領域<select name="area_id">${state.areas.map((a) =>
        `<option value="${a.id}" ${a.id === task.area_id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label>優先級<select name="priority">
        ${[1, 2, 3].map((p) => `<option value="${p}" ${p === task.priority ? 'selected' : ''}>${['', '高', '中', '低'][p]}</option>`).join('')}
      </select></label>
    </div>
    <div class="row">
      <label>到期日<input type="date" name="due_date" value="${task.due_date || ''}"></label>
      <label>排程開始<input type="datetime-local" name="scheduled_start" value="${toLocalInput(task.scheduled_start)}"></label>
    </div>
    ${historyHTML(state.reschedulesByTask?.[task.id])}
    <div class="td-ai" data-ai-edits hidden></div>
    <div class="row">
      <label>預計分鐘<input type="number" min="0" step="5" name="estimate_min" value="${task.estimate_min ?? ''}"></label>
      <label>狀態<select name="status">
        ${[['todo', '待辦'], ['doing', '進行中'], ['done', '已完成'], ['dropped', '放棄']]
          .map(([v, l]) => `<option value="${v}" ${v === task.status ? 'selected' : ''}>${l}</option>`).join('')}
      </select></label>
    </div>
    <div class="row">
      ${showProject ? `<label>專案<select name="project_id"><option value="">（無）</option>
        ${state.projects.filter((p) => p.status !== 'done' || p.id === task.project_id)
          .map((p) => `<option value="${p.id}" ${p.id === task.project_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></label>` : ''}
      <label>目標<select name="goal_id"><option value="">（無）</option>
        ${state.goals.filter((g) => g.status === 'active' || g.id === task.goal_id)
          .map((g) => `<option value="${g.id}" ${g.id === task.goal_id ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}
      </select></label>
    </div>
    ${isWork ? `<div class="row">
      <label>工作種類<input name="work_type" list="te-dl-type" value="${esc(tagLabel(task.work_type_id))}" placeholder="可選或輸入新的" maxlength="40" autocomplete="off"></label>
      <label>專案標籤<input name="work_project_tag" list="te-dl-ptag" value="${esc(tagLabel(task.work_project_tag_id))}" placeholder="可選或輸入新的" maxlength="40" autocomplete="off"></label>
      <datalist id="te-dl-type">${tagOptions('type', task.work_type_id)}</datalist>
      <datalist id="te-dl-ptag">${tagOptions('project', task.work_project_tag_id)}</datalist>
    </div>` : ''}
    <label class="check"><input type="checkbox" name="starred" ${task.starred ? 'checked' : ''}> 星標（到期或排程那天，列入「今日最重要的 3 件事」）</label>
    <label class="check"><input type="checkbox" name="waiting" ${task.waiting_since ? 'checked' : ''}> 等待中（交給別人、在等回覆；到期日＝什麼時候要追）</label>
    <label class="te-waiting" ${task.waiting_since ? '' : 'hidden'}>在等誰／等什麼<input name="waiting_on" maxlength="100" value="${esc(task.waiting_on || '')}" placeholder="例如：主管回覆報價（可留白）"></label>
    <label>相關連結（一行一個）<textarea name="links" rows="2" placeholder="https://docs.google.com/...">${esc((task.links || []).join('\n'))}</textarea></label>
    <label>備註<textarea name="notes" rows="3">${esc(task.notes || '')}</textarea></label>
    <label class="check"><input type="checkbox" name="is_experiment" ${task.is_experiment ? 'checked' : ''}> 這是一個小實驗（想驗證一個假設，例如一次訪談、一個短專案）</label>
    <label class="te-learning" ${task.is_experiment ? '' : 'hidden'}>學到什麼<textarea name="learning" rows="2" maxlength="1000" placeholder="做完後寫一句：驗證了什麼、下一步">${esc(task.learning || '')}</textarea></label>
    <div class="dialog-actions">
      <button type="button" class="btn-ghost" value="cancel" formnovalidate>取消</button>
      <button type="submit" class="btn-primary">儲存</button>
    </div>`;
  $('button[value=cancel]', form).onclick = () => dlg.close();
  form.is_experiment.onchange = () => { $('.te-learning', form).hidden = !form.is_experiment.checked; };
  form.waiting.onchange = () => { $('.te-waiting', form).hidden = !form.waiting.checked; if (form.waiting.checked) form.waiting_on.focus(); };
  // 任務名稱貼上帶連結的文字：文字留在名稱，網址加到「相關連結」
  form.title.addEventListener('paste', (e) => {
    const got = pastedLink(e.clipboardData);
    if (!got) return;
    e.preventDefault();
    const input = e.target;
    const s = input.selectionStart ?? input.value.length;
    input.value = `${input.value.slice(0, s)}${got.text}${input.value.slice(input.selectionEnd ?? s)}`.trim();
    form.links.value = [form.links.value.trim(), got.url].filter(Boolean).join('\n');
    toast('已把連結加到「相關連結」');
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(form);
    let links;
    try { links = data.parseLinks(f.get('links')); } catch (err) { return toast(err.message, true); }
    const patch = {
      links,
      title: f.get('title').trim(),
      area_id: f.get('area_id'),
      priority: Number(f.get('priority')),
      due_date: f.get('due_date') || null,
      scheduled_start: fromLocalInput(f.get('scheduled_start')),
      estimate_min: f.get('estimate_min') === '' ? null : Number(f.get('estimate_min')),
      status: f.get('status'),
      starred: f.has('starred'),
      goal_id: f.get('goal_id') || null,
      notes: f.get('notes').trim() || null,
      is_experiment: f.has('is_experiment'), // 20261118 小實驗
      learning: (f.get('learning') || '').trim() || null,
      // 20261208 等待中：已在等的保留開始等的日期
      waiting_since: f.has('waiting') ? (task.waiting_since || today()) : null,
      waiting_on: f.has('waiting') ? ((f.get('waiting_on') || '').trim().slice(0, 100) || null) : null,
    };
    if (f.has('project_id')) patch.project_id = f.get('project_id') || null;
    if (!patch.title) return toast('請輸入任務名稱', true);
    dlg.close();
    run(async () => {
      if (f.has('work_type')) Object.assign(patch, await resolveWorkTags({ type: f.get('work_type'), project: f.get('work_project_tag') }));
      await data.updateTask(task.id, patch);
    }, '已儲存');
  };
  dlg.showModal();
  $('input[name=title]', form).focus();
  fillAiEdits($('[data-ai-edits]', form), task.id);
  mountEditorTimer($('[data-timer]', form), task, form);
}

/** 任務進度 memo：一則一筆、帶時間，新的在上 */
export function openMemoDialog(taskId) {
  const dlg = $('#memo-dialog');
  const render = () => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return dlg.close();
    const memos = state.memosByTask[taskId] || [];
    dlg.innerHTML = `
      <form class="memo-form">
        <h2>進度紀錄</h2>
        <p class="sub">${esc(task.title)}</p>
        <label>新增進度<textarea name="body" rows="3" placeholder="今天做到哪裡、卡在哪、下一步…（網址會自動變成連結）" required></textarea></label>
        <div class="dialog-actions">
          <button type="button" class="btn-ghost" data-close>關閉</button>
          <button class="btn-primary">新增</button>
        </div>
      </form>
      <ul class="memo-list">
        ${memos.length ? memos.map((m) => `
          <li data-id="${m.id}">
            <div class="memo-time">${formatDateTime(m.created_at)}
              <button class="btn-ghost danger" data-del aria-label="刪除這則進度">刪除</button></div>
            <div class="memo-body">${linkify(m.body)}</div>
          </li>`).join('') : '<li class="empty">還沒有進度紀錄。寫下第一則吧！</li>'}
      </ul>`;
    const form = $('form', dlg);
    $('[data-close]', dlg).onclick = () => dlg.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      await run(() => data.addMemo(taskId, form.body.value), '已新增進度');
      render();
      $('textarea', dlg).focus();
    };
    dlg.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        const id = b.closest('li').dataset.id;
        if (!(await confirmDialog('確定刪除這則進度？'))) return;
        await run(() => data.deleteMemo(id), '已刪除');
        render();
      };
    });
  };
  render();
  if (!dlg.open) dlg.showModal();
  $('textarea', dlg).focus();
}

// ===== 工作看板案件沿用 20261111（A）（「⇢ 接續」20261122 拿掉，改成看板的「明天也做」）=====
/** 新增工作時標題和既有案件相同：問是不是同一個案件。回傳 'same'／'new'／null（取消、不新增） */
export function askSameCase(match) {
  const dlg = $('#board-dialog');
  const t = match.task;
  dlg.innerHTML = `
    <form class="wb-samecase">
      <h2>這是不是同一個案件 ${esc(match.case_no)}？</h2>
      <p class="sub">已經有一件同名的工作「${esc(t.title)}」（${esc(match.case_no)}，${formatShort(localDate(t.created_at))} 建立）。
        同一個案件會沿用這個編號，案件總覽合併顯示；新案件會給下一個編號。</p>
      <div class="dialog-actions">
        <button type="button" class="btn-ghost" data-v="">取消</button>
        <button type="button" class="btn-timer" data-v="new">新案件</button>
        <button type="button" class="btn-primary" data-v="same">同一個案件</button>
      </div>
    </form>`;
  return new Promise((resolve) => {
    const done = (v) => { dlg.removeEventListener('cancel', onCancel); dlg.close(); resolve(v || null); };
    const onCancel = (e) => { e.preventDefault(); done(null); };
    dlg.addEventListener('cancel', onCancel);
    dlg.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => done(b.dataset.v); });
    dlg.showModal();
    $('[data-v=same]', dlg).focus();
  });
}
