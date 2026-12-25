// M2 任務管理（Phase 1：建立、列表、篩選、星標、編輯、刪除、完成；計時於 Phase 2）
import * as data from '../data.js?v=202612251852';
import { state, refreshTasks, refreshAreas } from '../store.js?v=202612251852';
import { $, esc, toast, PRIORITY } from '../ui.js?v=202612251852';
import { today, fromLocalInput } from '../dates.js?v=202612251852';
import { openRemindDialog } from './reminders.js?v=202612251852';
import { taskItemHTML } from './task-item.js?v=202612251852';
import { bindTaskList } from './task-actions.js?v=202612251852';
import { openAreaDialog } from './area-dialog.js?v=202612251852';
import { bindOverdueActions, overdueActsHTML } from './overdue-list.js?v=202612251852';
import { PAGE_SIZE, bindPager, pageOf, pagerHTML } from './pager.js?v=202612251852';

const ADD_AREA = '__add__';

const FILTER_KEY = 'lifeos-task-filter';
/** 「清除篩選」回到的樣子；顯示已完成、依日期分組是看法不是條件，不動 */
const NO_FILTER = { range: 'all', areaId: '', projectId: '', priority: '', q: '' };
const filter = { ...NO_FILTER, showDone: false, group: true };
// 20261224：以後的事很多時會把畫面塞滿，「之後」預設收起；展開狀態只記到重新整理
const folded = new Set(['later']);
try { Object.assign(filter, JSON.parse(localStorage.getItem(FILTER_KEY) || '{}'), { q: '' }); } catch { /* 忽略 */ }

/** 從別的頁面帶著篩選進來（例如總覽「所有等待中」）：#/tasks/waiting */
function rangeFromHash() {
  const r = location.hash.split('/')[2];
  if (r && Object.hasOwn(data.RANGES, r)) {
    // 20261219：連結說的是「所有等待中」，所以上次記住的領域、專案、優先級要清掉；網址也改回 #/tasks，重新整理才不會又跳回來
    Object.assign(filter, NO_FILTER, { range: r });
    history.replaceState(null, '', '#/tasks');
    try { localStorage.setItem(FILTER_KEY, JSON.stringify({ ...filter, q: '' })); } catch { /* 忽略 */ }
  }
}

export function mountTasks(root) {
  filter.q = ''; // 搜尋欄每次進來都是空的，條件也要一起清掉，否則清單會少任務卻看不出原因
  rangeFromHash();
  root.innerHTML = `
    <header class="page-head"><h1>任務管理</h1></header>
    <section class="card">
      <form id="quick-add" class="quick-add">
        <input name="title" placeholder="新增任務，按 Enter 建立" aria-label="任務名稱" autocomplete="off" required>
        <label><span>領域</span><select name="area_id"></select></label>
        <label><span>專案</span><select name="project_id"></select></label>
        <label><span>優先級</span><select name="priority">
          <option value="1">高</option><option value="2" selected>中</option><option value="3">低</option>
        </select></label>
        <label><span>哪天要做</span><input type="date" name="due_date" value="${today()}"></label>
        <label><span>幾點（可不填）</span><input type="time" name="at" title="填了，時間快到時會通知你"></label>
        <button class="btn-primary">建立</button>
      </form>
    </section>
    <section class="card">
      <div class="tk-head"><p class="tk-today" id="tk-today" role="status"></p><button type="button" class="link-btn" id="tk-remind">通知設定</button></div>
      <div class="filters" role="group" aria-label="篩選">
        <div class="seg" id="f-range">
          ${Object.entries(data.RANGES).map(([k, l]) => `<button type="button" data-v="${k}">${l}<span class="seg-n" data-n="${k}"></span></button>`).join('')}
        </div>
        <select id="f-area" aria-label="篩選領域"></select>
        <select id="f-project" aria-label="篩選專案"></select>
        <select id="f-priority" aria-label="篩選優先級">
          <option value="">全部優先級</option>
          ${[1, 2, 3].map((p) => `<option value="${p}">${PRIORITY[p]}優先</option>`).join('')}
        </select>
        <label class="check" id="f-done-wrap"><input type="checkbox" id="f-done"> 顯示已完成</label>
        <label class="check"><input type="checkbox" id="f-group"> 依日期分組</label>
        <input type="search" id="f-q" class="f-q" placeholder="搜尋任務名稱" aria-label="搜尋任務名稱" autocomplete="off">
      </div>
      <p class="f-sum sub" id="f-sum" hidden><span role="status"></span><button type="button" class="link-btn" data-clear-filter>清除篩選</button></p>
      <div id="task-list"></div>
    </section>`;

  const form = $('#quick-add', root);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const at = f.get('at');
    const day = f.get('due_date') || (at ? today() : null); // 只填幾點就當今天
    try {
      const created = await data.createTask({
        title: f.get('title'),
        area_id: f.get('area_id'),
        project_id: f.get('project_id') || null,
        priority: Number(f.get('priority')),
        due_date: day,
        scheduled_start: at ? fromLocalInput(`${day}T${at}`) : null,
      }, state.tasks);
      form.title.value = '';
      form.at.value = '';
      await refreshTasks();
      form.title.focus({ preventScroll: true });
      showCreated(created);
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('#tk-remind', root).onclick = () => openRemindDialog();

  let formReady = false; // 第一次有資料時，新增欄先照記住的篩選帶入
  const sortProjects = (ps) => [...ps].sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.name.localeCompare(b.name, 'zh-Hant'));
  // 領域下拉選「＋ 新增領域…」→ 開新增視窗，建立後自動選取
  let lastArea = '';
  form.area_id.addEventListener('change', async () => {
    if (form.area_id.value !== ADD_AREA) {
      lastArea = form.area_id.value;
      fillAddProjects();
      return;
    }
    form.area_id.value = lastArea || state.life.areas[0]?.id || '';
    const created = await openAreaDialog(state.areas);
    if (created) {
      await refreshAreas();
      form.area_id.value = lastArea = created.id;
      fillAddProjects();
      toast(`已新增領域「${created.name}」`);
    }
  });

  $('#f-range', root).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) setFilter({ range: b.dataset.v });
  });
  $('#f-area', root).onchange = (e) => { setFilter({ areaId: e.target.value }); syncAddForm(); };
  $('#f-project', root).onchange = (e) => { setFilter({ projectId: e.target.value }); syncAddForm(); };
  $('[data-clear-filter]', root).onclick = clearFilter;
  $('#f-priority', root).onchange = (e) => setFilter({ priority: e.target.value });
  $('#f-done', root).onchange = (e) => setFilter({ showDone: e.target.checked });
  $('#f-group', root).onchange = (e) => setFilter({ group: e.target.checked });
  $('#f-q', root).oninput = (e) => setFilter({ q: e.target.value.trim() });
  // 20261121：清單可能分成好幾組（每組一個 ul），事件都掛在外層；拖移只在同一組內
  const ul = $('#task-list', root);
  bindTaskList(ul, { animateDone: () => !filter.showDone });
  bindOverdueActions(ul);
  const pages = {}; // 每一組目前第幾頁（不分組時用 all）
  bindPager(ul, (key, page) => { pages[key] = page; render(); }, (key) => $(`[data-list="${key}"]`, ul));
  ul.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fold]');
    if (!b) return;
    const k = b.dataset.fold;
    if (!folded.delete(k)) folded.add(k);
    render();
    $(`[data-fold="${k}"]`, ul)?.focus({ preventScroll: true });
  });
  enableReorder(ul);

  // 20261121：依日期分組後，新任務在「今天」那組，前面的「已過期」很長時會在畫面外，看起來像沒新增。
  // 建立後捲到那一列並閃一下；被目前的篩選擋掉時直接說原因。
  function showCreated(t) {
    const key = data.taskDateGroups([t])[0].key;
    const list = data.filterTasks(state.life.tasks, filter);
    const i = (filter.group ? data.taskDateGroups(list).find((g) => g.key === key)?.tasks || [] : list).findIndex((x) => x.id === t.id);
    if (i >= 0) pages[filter.group ? key : 'all'] = Math.floor(i / PAGE_SIZE); // 清單有好幾頁時翻到它那一頁
    folded.delete(key); // 在收起來的那組就先展開
    render();
    const li = $(`#task-list .task[data-id="${t.id}"]`, root);
    if (!li) {
      toast('已建立，但目前的篩選看不到它，按清單上方的「清除篩選」就看得到');
      return;
    }
    const r = li.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) li.scrollIntoView({ block: 'center', behavior: 'smooth' });
    li.classList.add('just-added');
    setTimeout(() => li.classList.remove('just-added'), 2400);
    toast('已建立');
  }

  function clearFilter() {
    $('#f-q', root).value = '';
    setFilter(NO_FILTER);
    $('#f-range button', root).focus({ preventScroll: true }); // 按鈕會消失，焦點移回篩選列
  }

  /** 新增欄的專案只列目前領域底下進行中的；原本選的不在裡面就回到「不掛專案」 */
  function fillAddProjects(want = form.project_id.value) {
    const list = sortProjects(data.projectsOfArea(state.life.projects, form.area_id.value)).filter((p) => p.status === 'active');
    form.project_id.innerHTML = `<option value="">不掛專案</option>${list.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}`;
    form.project_id.value = list.some((p) => p.id === want) ? want : '';
  }

  /** 換了領域或專案的篩選，新增欄跟著換，建立的任務才會出現在眼前這份清單裡 */
  function syncAddForm() {
    const p = state.life.projects.find((x) => x.id === filter.projectId);
    const area = filter.areaId || p?.area_id;
    if (area) form.area_id.value = lastArea = area;
    fillAddProjects(filter.projectId && !p ? '' : p?.id);
  }

  function setFilter(patch) {
    for (const k of Object.keys(pages)) delete pages[k]; // 換條件從第一頁看起
    Object.assign(filter, data.cleanTaskFilter({ ...filter, ...patch }, state.life.areas, state.life.projects));
    try { localStorage.setItem(FILTER_KEY, JSON.stringify({ ...filter, q: '' })); } catch { /* 忽略 */ } // 搜尋字不記（下次進來不會莫名少一堆任務）
    render();
  }

  function render() {
    // 記住的條件可能已經不成立（領域或專案刪掉、改到別的領域、列入工作看板）；資料還沒讀到時先不整理
    if (state.life.areas.length) Object.assign(filter, data.cleanTaskFilter(filter, state.life.areas, state.life.projects));
    // 工作看板的領域不在這裡（工作只留在工作看板）
    const areaOpts = state.life.areas.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
    const qa = form.area_id;
    const keep = qa.value === ADD_AREA ? '' : qa.value;
    qa.innerHTML = `${areaOpts}<option value="${ADD_AREA}">＋ 新增領域…</option>`;
    qa.value = keep || filter.areaId || state.life.areas[0]?.id || '';
    if (!qa.value && state.life.areas[0]) qa.value = state.life.areas[0].id;

    // 專案：都只列選到的那個領域底下的（20261219）。新增欄只列進行中的，篩選列出全部
    if (!formReady && state.life.areas.length) { formReady = true; syncAddForm(); } else fillAddProjects();
    const lifeProjects = sortProjects(data.projectsOfArea(state.life.projects, filter.areaId));
    const fp = $('#f-project', root);
    fp.innerHTML = `<option value="">全部專案</option><option value="none">沒有專案</option>${lifeProjects.map((p) => `<option value="${p.id}">${esc(p.name)}${p.status === 'active' ? '' : '（' + (data.PROJECT_STATUS?.[p.status] || p.status) + '）'}</option>`).join('')}`;
    fp.value = filter.projectId;

    const fa = $('#f-area', root);
    fa.innerHTML = `<option value="">全部領域</option>${areaOpts}`;
    fa.value = filter.areaId;
    $('#f-priority', root).value = filter.priority;
    const openOnly = data.OPEN_ONLY_RANGES.includes(filter.range);
    const done = $('#f-done', root);
    done.checked = filter.showDone && !openOnly;
    done.disabled = openOnly;
    $('#f-done-wrap', root).title = openOnly ? `「${data.RANGES[filter.range]}」只有還沒做完的任務` : '';
    $('#f-group', root).checked = filter.group;
    root.querySelectorAll('#f-range button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.v === filter.range));
    });

    const list = data.filterTasks(state.life.tasks, filter);
    const filtered = Object.keys(NO_FILTER).some((k) => filter[k] !== NO_FILTER[k]);
    $('#f-sum', root).hidden = !filtered;
    $('#f-sum span', root).textContent = filtered ? `符合條件的有 ${list.length} 件` : '';
    // 各範圍還沒做的有幾件（照目前選的領域、專案、優先級算），不用點進去就知道
    root.querySelectorAll('[data-n]').forEach((el) => {
      const n = data.filterTasks(state.life.tasks, { ...filter, q: '', showDone: false, range: el.dataset.n }).length;
      el.textContent = n ? ` ${n}` : '';
    });
    // 進度那一行：看全部生活任務，不受篩選影響
    const mine = state.life.tasks.filter((t) => data.summaryDay(t) === today() && t.status !== 'dropped' && !data.isWaiting(t));
    const doneN = mine.filter((t) => t.status === 'done').length;
    const lateN = data.overdueOverview(state.life.tasks).items.length;
    $('#tk-today', root).textContent = `${mine.length ? `今天做完 ${doneN}／${mine.length} 件` : '今天沒有排事情'}${lateN ? `，另有 ${lateN} 件已過期還沒做` : ''}`;
    // 有搜尋或選了範圍時全部攤開，結果才不會藏在收起來的分組裡
    const canFold = !filter.q && filter.range === 'all';
    const items = (ts) => ts.map((t) => taskItemHTML(t, state.areasById, { extra: data.taskStatusTags(t)[0].key === 'overdue' ? overdueActsHTML(t) : '', draggable: true, memos: state.memosByTask[t.id], running: state.running })).join('');
    const paged = (key, ts) => {
      const pg = pageOf(ts, pages[key]);
      pages[key] = pg.page;
      return `<ul class="task-list" data-list="${key}">${items(pg.items)}</ul>${pagerHTML(key, pg)}`;
    };
    const empty = filter.q ? `找不到名稱有「${esc(filter.q)}」的任務。`
      : state.life.tasks.length ? '這個篩選條件下沒有任務，換個條件看看。' : '還沒有任務。在上方輸入第一件要做的事吧！';
    $('#task-list', root).innerHTML = !list.length ? `<ul class="task-list"><li class="empty">${empty}</li></ul>`
      : filter.group ? data.taskDateGroups(list).map((g) => `
        <section class="tl-group tl-${g.key}"><h3>${canFold
          ? `<button type="button" class="tl-fold" data-fold="${g.key}" aria-expanded="${!folded.has(g.key)}"><span aria-hidden="true">${folded.has(g.key) ? '▸' : '▾'}</span> ${g.label}<span class="sub">${g.tasks.length} 件</span></button>`
          : `${g.label}<span class="sub">${g.tasks.length} 件</span>`}</h3>
          ${canFold && folded.has(g.key) ? '' : paged(g.key, g.tasks)}</section>`).join('')
      : paged('all', list);
  }

  return render;
}

/**
 * 拖移排序：滑鼠／觸控拖把手，或聚焦把手後按上下鍵。
 * root 可以包含多個清單（例如每張專案卡片一個），只在同一個清單內移動；順序寫回 tasks.sort_order，任務管理頁同步。
 * @param {string} item 清單項目的選擇器（需有 data-id；未完成的加 data-open）
 */
export function enableReorder(root, item = '.task') {
  let dragging = null;

  const openItems = (li) => [...li.parentElement.querySelectorAll(`:scope > ${item}[data-open]`)];

  async function commit(li) {
    const items = openItems(li);
    const i = items.indexOf(li);
    const order = data.moveTask(state.tasks, li.dataset.id, items[i + 1]?.dataset.id, items[i - 1]?.dataset.id);
    const byId = Object.fromEntries(state.tasks.map((t) => [t.id, t]));
    try {
      await data.reorderTasks(order, byId);
    } catch (e) {
      toast(e.message, true);
    }
    await refreshTasks();
  }

  root.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.drag');
    if (!handle) return;
    e.preventDefault();
    dragging = handle.closest(item);
    dragging.classList.add('dragging');
    handle.setPointerCapture(e.pointerId);
  });

  root.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const others = openItems(dragging).filter((x) => x !== dragging);
    const before = others.find((x) => {
      const r = x.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    });
    if (before) before.before(dragging);
    else if (others.length) others.at(-1).after(dragging);
  });

  const end = () => {
    if (!dragging) return;
    const li = dragging;
    dragging = null;
    li.classList.remove('dragging');
    commit(li);
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);

  root.addEventListener('keydown', async (e) => {
    const handle = e.target.closest('.drag');
    if (!handle || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const li = handle.closest(item);
    const items = openItems(li);
    const i = items.indexOf(li);
    const target = items[e.key === 'ArrowUp' ? i - 1 : i + 1];
    if (!target) return;
    if (e.key === 'ArrowUp') target.before(li); else target.after(li);
    const id = li.dataset.id;
    await commit(li);
    root.querySelector(`${item}[data-id="${id}"] .drag`)?.focus();
  });
}
