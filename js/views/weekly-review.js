// 每週回顧（#/weekly，20261208，《搞定》第三步，回饋 0166a571；規劃見 docs/17-gtd-plan.md）
// 照順序走八步，每一步直接讀現有資料、能當場處理的就當場處理。不另存任何資料：
// 「這步看過了」的勾只記在這台裝置（localStorage，依週），只是方便，不算紀錄。
import * as data from '../data.js?v=202612090114';
import { state, refreshTasks } from '../store.js?v=202612090114';
import { $, esc, toast, areaChip } from '../ui.js?v=202612090114';
import { today, addDays, weekStart, formatShort } from '../dates.js?v=202612090114';
import { bindOverdueList, overdueListHTML, bindWaitingList, waitingListHTML } from './overdue-list.js?v=202612090114';

const STEPS = [
  ['inbox', '清空收件匣'],
  ['overdue', '處理過期的任務'],
  ['waiting', '看等待中的事'],
  ['projects', '每個專案都有下一步'],
  ['next', '看下週'],
  ['bucket', '看一眼想做清單'],
  ['habits', '這週的習慣與日誌'],
  ['ai', 'AI 每週分析'],
];
const doneKey = (ws) => `lifeos-weekly-${ws}`;
function loadDone(ws) {
  try { return new Set(JSON.parse(localStorage.getItem(doneKey(ws)) || '[]')); } catch { return new Set(); }
}
function saveDone(ws, set) {
  try { localStorage.setItem(doneKey(ws), JSON.stringify([...set])); } catch { /* 忽略 */ }
}

export function mountWeeklyReview(root) {
  const ws = weekStart(today());
  const done = loadDone(ws);
  // 這頁自己讀的（不在 store）：收件匣、想做清單、這週的日誌、Future Log、AI 洞察
  const extra = { inbox: null, bucket: null, wrote: null, future: [], insight: undefined };

  root.innerHTML = `
    <header class="page-head">
      <h1>每週回顧</h1>
      <p class="sub" id="wr-sub"></p>
    </header>
    <ol class="wr-steps" id="wr-steps">
      ${STEPS.map(([k, label], i) => `
      <li class="card wr-step" data-step="${k}">
        <div class="wr-step-head">
          <label class="check wr-check"><input type="checkbox" data-done="${k}"><span class="wr-num">${i + 1}</span><h2>${label}</h2></label>
          <span class="sub wr-sum" id="wr-sum-${k}"></span>
        </div>
        ${k === 'overdue' || k === 'waiting' ? `<ul class="task-list compact ovd-list wr-body" id="wr-${k}"></ul>` : `<div class="wr-body" id="wr-${k}"></div>`}
      </li>`).join('')}
    </ol>`;

  root.querySelectorAll('[data-done]').forEach((cb) => {
    cb.checked = done.has(cb.dataset.done);
    cb.onchange = () => {
      if (cb.checked) done.add(cb.dataset.done); else done.delete(cb.dataset.done);
      saveDone(ws, done);
      render();
    };
  });

  bindOverdueList($('#wr-overdue', root));
  bindWaitingList($('#wr-waiting', root));
  // 沒有下一步的專案：直接在這裡補一件任務（排在專案最後，就成了下一步）
  $('#wr-projects', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const p = state.projects.find((x) => x.id === f.dataset.project);
    if (!p) return;
    try {
      await data.createTaskAtProjectEnd({ title: f.title.value, area_id: p.area_id, project_id: p.id }, state.tasks);
      await refreshTasks();
      toast(`「${p.name}」有下一步了`);
    } catch (err) { toast(err.message, true); }
  });

  async function loadExtra() {
    const t = today();
    const months = [...new Set([t.slice(0, 7), addDays(t, 7).slice(0, 7)])];
    const [inbox, bucket, reviews, future, insights] = await Promise.all([
      data.listInbox().catch(() => null),
      data.listBucket().catch(() => null),
      data.listReviewsSince(ws).catch(() => null),
      data.listFutureEventsFrom(months[0]).catch(() => []),
      data.listInsights(5).catch(() => []),
    ]);
    extra.inbox = inbox ? data.clarifyQueue(inbox).length : null;
    extra.bucket = bucket ? bucket.filter((b) => !b.done_on) : null;
    extra.wrote = reviews ? reviews.filter((x) => x.review_date <= t && data.REVIEW_NOTE_KEYS.some((k) => x[k]?.trim())).length : null;
    extra.future = future;
    extra.insight = insights.find((x) => x.kind === 'weekly') || null;
    render();
  }

  function setStep(k, summary, html) {
    $(`#wr-sum-${k}`, root).textContent = summary;
    if (html !== undefined) $(`#wr-${k}`, root).innerHTML = html;
    root.querySelector(`[data-step="${k}"]`).classList.toggle('is-done', done.has(k));
  }

  function render() {
    const t = today();
    $('#wr-sub', root).textContent = `${formatShort(ws)}–${formatShort(addDays(ws, 6))} 這一週・完成 ${done.size}／${STEPS.length} 步`;

    // 1 收件匣
    const n = extra.inbox;
    setStep('inbox', n == null ? '讀取中…' : n ? `還有 ${n} 則沒處理` : '清空了 ✓',
      n ? `<a class="btn-primary" href="#/inbox/clarify">開始釐清（${n}）</a>` : n === 0 ? '<p class="sub">收件匣是空的。</p>' : '');

    // 2 過期
    const od = overdueListHTML(t);
    setStep('overdue', od.items.length ? `${od.items.length} 件已過期` : '沒有 ✓', undefined);
    $('#wr-overdue', root).innerHTML = od.items.length ? od.html : '<li class="empty">沒有過期的任務。</li>';

    // 3 等待中：該追的可以當場處理；其他列件數
    const wd = waitingListHTML(t);
    const allWaiting = state.tasks.filter(data.isWaiting);
    setStep('waiting', allWaiting.length ? `等待中 ${allWaiting.length} 件，該追 ${wd.items.length} 件` : '沒有 ✓', undefined);
    $('#wr-waiting', root).innerHTML = (wd.items.length ? wd.html : '')
      + (allWaiting.length > wd.items.length ? `<li class="sub wr-more"><a href="#/tasks/waiting">還沒到追的日子：${allWaiting.length - wd.items.length} 件 ›</a></li>` : '')
      + (!allWaiting.length ? '<li class="empty">沒有在等別人的事。</li>' : '');

    // 4 專案的下一步
    const active = state.life.projects.filter((p) => p.status === 'active');
    const noStep = active.filter((p) => !data.nextStepOf(p, state.tasks));
    setStep('projects', active.length ? (noStep.length ? `${noStep.length} 個專案沒有下一步` : `${active.length} 個專案都有下一步 ✓`) : '沒有進行中的專案',
      noStep.length ? `<ul class="wr-list">${noStep.map((p) => `<li class="wr-proj">
        <a href="#/projects/${p.id}">${esc(p.name)} ›</a>
        <form class="pj-add" data-project="${p.id}"><input name="title" required maxlength="200" placeholder="下一步要做什麼（越小越好）" aria-label="${esc(p.name)} 的下一步"><button class="btn-timer">加上</button></form>
      </li>`).join('')}</ul>` : '');

    // 5 下週（今天起 7 天）
    const end = addDays(t, 7);
    const lifeArea = new Set(state.life.areas.map((a) => a.id));
    const tasks = state.life.tasks.filter((x) => data.isOpen(x) && data.taskDay(x) && data.taskDay(x) > t && data.taskDay(x) <= end)
      .sort((a, b) => data.taskDay(a).localeCompare(data.taskDay(b)));
    const goals = state.goals.filter((g) => g.status === 'active' && g.due_date && g.due_date > t && g.due_date <= end && lifeArea.has(g.area_id));
    const fut = extra.future.filter((e) => e.day && `${e.month}-${String(e.day).padStart(2, '0')}` > t && `${e.month}-${String(e.day).padStart(2, '0')}` <= end);
    const rows = [
      ...tasks.map((x) => ({ d: data.taskDay(x), html: `${esc(x.title)} ${areaChip(state.areasById[x.area_id])}${data.isWaiting(x) ? ' <span class="waiting-chip">⏳ 追</span>' : ''}` })),
      ...goals.map((g) => ({ d: g.due_date, html: `◆ 目標期限：${esc(g.title)}` })),
      ...fut.map((e) => ({ d: `${e.month}-${String(e.day).padStart(2, '0')}`, html: `○ ${esc(e.title)}` })),
    ].sort((a, b) => a.d.localeCompare(b.d));
    const perDay = {};
    for (const r of rows) (perDay[r.d] ||= []).push(r);
    const busiest = Object.entries(perDay).sort((a, b) => b[1].length - a[1].length)[0];
    setStep('next', rows.length ? `${tasks.length} 件任務${goals.length ? `、${goals.length} 個目標期限` : ''}${busiest && busiest[1].length >= 5 ? `・${formatShort(busiest[0])} 有 ${busiest[1].length} 件，可能太滿` : ''}` : '下週還沒有排東西',
      rows.length ? `<ul class="wr-list wr-next">${rows.map((r, i) => `<li>${i === 0 || rows[i - 1].d !== r.d ? `<b class="wr-day">${formatShort(r.d)}</b>` : '<span class="wr-day"></span>'}<span>${r.html}</span></li>`).join('')}</ul>
        <p class="sub"><a href="#/calendar">到日曆調整 ›</a></p>` : '<p class="sub"><a href="#/calendar">到日曆排一點東西 ›</a></p>');

    // 6 想做清單
    const b = extra.bucket;
    setStep('bucket', b == null ? '讀取中…' : `${b.length} 件還沒做`,
      b?.length ? `<p class="sub">有沒有哪一件這陣子可以開始？可以在想做清單轉成專案或任務。</p>
        <ul class="wr-list">${b.slice(0, 5).map((x) => `<li>${esc(x.title)}</li>`).join('')}</ul><p class="sub"><a href="#/bucket">到想做清單 ›</a></p>` : '');

    // 7 習慣與日誌
    const hs = data.habitStats(state.habits.filter((h) => !h.archived), state.habitLogs, t);
    const met = hs.filter((s) => s.weekMet).length;
    setStep('habits', `${hs.length ? `習慣達標 ${met}／${hs.length}` : '沒有習慣'}${extra.wrote == null ? '' : `・日誌寫了 ${extra.wrote} 天`}`,
      `${hs.length ? `<ul class="wr-list">${hs.map((s) => `<li><span>${esc(s.habit.name)}</span><span class="${s.weekMet ? 'met' : 'sub'}">本週 ${s.weekCount}/${s.weekTarget}</span></li>`).join('')}</ul>` : ''}
       <p class="sub"><a href="#/review">寫今天的好時光日誌 ›</a>・<a href="#/habits">到習慣養成 ›</a></p>`);

    // 8 AI 每週分析
    const ins = extra.insight;
    setStep('ai', ins === undefined ? '讀取中…' : ins ? `最新：${formatShort(ins.created_at.slice(0, 10))}` : '還沒有每週分析',
      ins ? `<p><b>${esc(ins.title || '')}</b></p>${(ins.suggestions || []).length ? `<ul class="wr-list">${ins.suggestions.slice(0, 3).map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
        <p class="sub"><a href="#/overview">到總覽看全文、評價 ›</a></p>` : ins === null ? '<p class="sub">每週日早上 AI 會寫一則分析，出現在總覽。</p>' : '');
  }

  loadExtra();
  return render;
}
