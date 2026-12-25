// M1 總覽（Phase 1：今日完成率、今日待辦數、最重要 3 件事、今日待辦清單）
import { openRemindDialog } from './reminders.js?v=202612251842';
import * as data from '../data.js?v=202612251842';
import { state } from '../store.js?v=202612251842';
import { $, durationHTML, toast, esc, areaChip, confirmDialog, foldList } from '../ui.js?v=202612251842';
import { refreshNotes, refreshTasks } from '../store.js?v=202612251842';
import { habitRowHTML, bindHabitDays } from './habits.js?v=202612251842';
import { openNoteDialog } from './notes.js?v=202612251842';
import { openExternalEvent, extTime } from './google-sync.js?v=202612251842';
import { today, formatShort, localDate, addDays } from '../dates.js?v=202612251842';
import { bindOverdueList, overdueListHTML, bindWaitingList, waitingListHTML } from './overdue-list.js?v=202612251842';
import { openGoogleSyncDialog } from './google-sync.js?v=202612251842';
import { taskItemHTML } from './task-item.js?v=202612251842';
import { bindTaskList } from './task-actions.js?v=202612251842';
import { coverHTML, bindCoverFallback, saveMediaFilter } from './media.js?v=202612251842';
import { saveInboxFilter } from './inbox.js?v=202612251842';
import { dailyCardOf, cardPool, cardText } from '../quotes.js?v=202612251842';

// 「第一次使用？」提示：這台裝置第一次打開（整個頁面載入期間都算），或還沒有任何任務時顯示；
// 按 ✕ 後不再出現（記在這台裝置的瀏覽器）。在模組層讀一次，避免總覽重掛載時把「第一次」吃掉。
const GUIDE_TIP_KEY = 'lifeos-guide-tip';
let tipState = null;
try { tipState = localStorage.getItem(GUIDE_TIP_KEY); } catch { /* 忽略 */ }
const firstVisit = tipState == null;
const INTENT_SAVE_DELAY = 800; // 今日身分／肯定語：停止輸入多久後自動儲存（毫秒），同每日復盤

let quotesListener = null; // 佳句本改了 → 重算每日一句（20261112）

export function mountOverview(root) {
  root.innerHTML = `
    <header class="page-head">
      <h1>今天，也好好生活。</h1>
      <p class="sub" id="ov-date"></p>
      <a class="sub ov-lifeweek" id="ov-lifeweek" href="#/weeks" hidden></a>
      <a class="ov-quick" href="#/quick">快速記錄今天 →</a>
    </header>
    <figure class="ov-quote" id="ov-quote" aria-labelledby="ov-quote-label">
      <figcaption class="ovq-label" id="ov-quote-label">每日一句</figcaption>
      <blockquote class="ovq-text" lang="en" id="ov-quote-text"></blockquote>
      <p class="ovq-cite" id="ov-quote-cite"></p>
      <p class="ovq-zh" id="ov-quote-zh"></p>
      <div class="ovq-actions">
        <button type="button" class="btn-ghost" id="ov-quote-next">換一句</button>
        <button type="button" class="btn-ghost" id="ov-quote-copy">複製</button>
      </div>
    </figure>
    <section class="card ov-intent" aria-labelledby="ov-intent-title">
      <div class="day-head"><h2 id="ov-intent-title">今天的我</h2><span class="sub" id="ov-intent-save" role="status"></span></div>
      <div class="ovi-grid">
        <form class="ovi-form" id="ov-intent-form" autocomplete="off">
          <label class="ovi-row"><span class="ovi-k">今日身分</span>
            <input name="identity" maxlength="200" placeholder="今天我是……"></label>
          <div class="ovi-sug" data-sug="identity" role="group" aria-label="今日身分的建議"></div>
          <label class="ovi-row"><span class="ovi-k">肯定語</span>
            <input name="affirmation" maxlength="200" placeholder="對自己說一句肯定的話"></label>
          <div class="ovi-sug" data-sug="affirmation" role="group" aria-label="肯定語的建議"></div>
        </form>
      </div>
    </section>
    <aside class="guide-tip" id="ov-guide-tip" hidden>
      <span>第一次使用？<a href="#/guide">看使用說明</a>，跟著走一遍「建任務 → 計時 → 完成 → 看統計與好時光日誌」。</span>
      <button type="button" class="btn-ghost" id="ov-guide-close" aria-label="關閉使用說明提示">✕</button>
    </aside>
    <button type="button" class="ov-inbox" id="ov-gsync" hidden></button>
    <a class="ov-inbox" id="ov-inbox" href="#/inbox" hidden></a>
    <section class="card ov-overdue" id="ov-overdue" aria-labelledby="ov-overdue-title" hidden>
      <div class="day-head"><h2 id="ov-overdue-title">昨天沒做完</h2><a class="sub" href="#/month" id="ov-overdue-all" hidden>看全部 ›</a></div>
      <ul class="task-list compact ovd-list" id="ov-overdue-list"></ul>
    </section>
    <section class="card ov-overdue" id="ov-waiting" aria-labelledby="ov-waiting-title" hidden>
      <div class="day-head"><h2 id="ov-waiting-title">該追了</h2><a class="sub" href="#/tasks/waiting">所有等待中 ›</a></div>
      <ul class="task-list compact ovd-list" id="ov-waiting-list"></ul>
    </section>
    <section class="stats">
      <div class="card stat">
        <div class="stat-label">今日任務完成率</div>
        <div class="stat-num" id="ov-rate">—</div>
        <div class="stat-note" id="ov-rate-note"></div>
      </div>
      <div class="card stat">
        <div class="stat-label">今日待辦</div>
        <div class="stat-num" id="ov-todo">0<small>件</small></div>
        <div class="stat-note"></div>
      </div>
      <div class="card stat">
        <div class="stat-label">今日用時</div>
        <div class="stat-num" id="ov-time">0s</div>
        <div class="stat-note" id="ov-time-note"></div>
      </div>
    </section>
    <div class="grid-2">
      <section class="card">
        <h2>今日最重要的 3 件事</h2>
        <ul class="task-list compact" id="ov-top3"></ul>
      </section>
      <section class="card">
        <h2>今日待辦</h2>
        <ul class="ext-list" id="ov-ext"></ul>
        <ul class="task-list compact" id="ov-list"></ul>
      </section>
    </div>
    <section class="card ov-projects">
      <div class="day-head"><h2>各領域專案的下一步</h2><a class="sub" href="#/projects">專案與目標 ›</a></div>
      <div id="ov-projects"></div>
    </section>
    <section class="card ov-media" id="ov-media" hidden>
      <div class="day-head"><h2>正在讀／看</h2><a class="sub" href="#/media" data-media-doing>書影單 ›</a></div>
      <ul class="ovm-list" id="ov-media-list"></ul>
    </section>
    <section class="card ov-follow" id="ov-follow" hidden>
      <div class="day-head"><h2 id="ov-follow-title">今天該跟進</h2><a class="sub" href="#/contacts">跟進對象 ›</a></div>
      <ul class="ovf-list" id="ov-follow-list"></ul>
    </section>
    <div class="grid-2 ov-row2">
      <section class="card">
        <div class="day-head"><h2>近 7 天習慣打卡</h2><a class="sub" href="#/habits">管理習慣 ›</a></div>
        <ul class="habit-list" id="ov-habits"></ul>
      </section>
      <section class="card">
        <div class="day-head"><h2>快速記錄靈感</h2><a class="sub" href="#/notes">靈感知識庫 ›</a></div>
        <form id="ov-note" class="ov-note">
          <input name="title" placeholder="一句話記下想法（標題）" aria-label="靈感標題" required maxlength="120">
          <textarea name="body" rows="3" placeholder="補充內容（選填）" aria-label="靈感內容"></textarea>
          <div class="dialog-actions">
            <button type="button" class="btn-ghost" id="ov-note-more">更多欄位…</button>
            <button class="btn-primary">記錄</button>
          </div>
        </form>
      </section>
    </div>
    <!-- 20261119 回饋 8db4c06f：AI 洞察放在總覽最下面 -->
    <section class="card ov-ai" id="ov-ai" hidden aria-labelledby="ov-ai-title">
      <div class="day-head"><h2 id="ov-ai-title">AI 洞察</h2><button type="button" class="btn-ghost" id="ov-ai-remind">通知設定</button><button type="button" class="btn-ghost" id="ov-ai-grants">管理 AI 連接</button></div>
      <div id="ov-ai-body"></div>
    </section>`;
  if (firstVisit) { try { localStorage.setItem(GUIDE_TIP_KEY, 'seen'); } catch { /* 忽略 */ } }
  $('#ov-guide-close', root).onclick = () => {
    tipState = 'dismissed';
    try { localStorage.setItem(GUIDE_TIP_KEY, 'dismissed'); } catch { /* 忽略 */ }
    $('#ov-guide-tip', root).hidden = true;
  };
  // 每日一句：依台北日期選；「換一句」只是當下瀏覽（不存資料），重新整理或過了午夜回到當天那句
  // 20261112（來自回饋）：和佳句本混合——自己勾「放進每日一句」的佳句大約隔天出現一次（規則在 quotes.js dailyCardOf）
  let quoteDay = null;
  let card = null;
  let myQuotes = [];
  let mediaTitles = {};
  const mediaTitleOf = (id) => mediaTitles[id] || '';
  async function loadMyQuotes() {
    try {
      const [qs, ms] = await Promise.all([data.listQuotes(), data.listMedia()]);
      myQuotes = qs;
      mediaTitles = Object.fromEntries(ms.map((m) => [m.id, m.title]));
    } catch { myQuotes = []; } // 還沒執行 migration 或讀取失敗：只用內建句子
  }
  function showQuote() {
    const t = $('#ov-quote-text', root);
    t.textContent = card.text;
    if (card.lang) t.setAttribute('lang', card.lang); else t.removeAttribute('lang');
    t.classList.toggle('ovq-mine', card.mine);
    $('#ov-quote-cite', root).textContent = card.cite ? `— ${card.cite}${card.tr ? `｜${card.tr}` : ''}` : '';
    $('#ov-quote-zh', root).textContent = card.zh;
    $('#ov-quote-label', root).textContent = card.mine ? '每日一句・我的佳句本' : '每日一句';
  }
  async function showDaily(day) {
    await loadMyQuotes();
    if (quoteDay !== day) return; // 讀取途中換日了，交給下一次
    card = dailyCardOf(day, myQuotes, mediaTitleOf);
    showQuote();
  }
  if (quotesListener) window.removeEventListener('lifeos:quotes-changed', quotesListener); // 每次進總覽重新掛，不重複累積
  quotesListener = () => { if (root.isConnected && quoteDay) showDaily(quoteDay); };
  window.addEventListener('lifeos:quotes-changed', quotesListener);
  $('#ov-quote-next', root).onclick = () => {
    const pool = cardPool(myQuotes, mediaTitleOf);
    const others = pool.filter((c) => c.text !== card?.text);
    card = others[Math.floor(Math.random() * others.length)] || card;
    showQuote();
  };
  $('#ov-quote-copy', root).onclick = async () => {
    const text = cardText(card);
    try {
      await navigator.clipboard.writeText(text);
      toast('已複製這一句');
    } catch {
      // 沒有剪貼簿權限（例如非 https）時，退回選取文字複製
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.append(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      toast(ok ? '已複製這一句' : '無法複製，請手動選取文字', !ok);
    }
  };
  // ===== 顯化規劃・今天的我（20261108）：今日身分、肯定語存在當天的 daily_reviews（只寫這兩欄）=====
  const intentForm = $('#ov-intent-form', root);
  const intentSave = $('#ov-intent-save', root);
  let intentDay = null;      // 目前顯示的是哪一天
  let intentDirtyDay = null; // 有沒存的輸入時，是哪一天的
  const intentDirty = new Set();
  let intentTimer = null;
  let intentSeq = 0;
  let intentLoading = null;
  let vision = null;         // 今年 period_reviews.vision_identity（年度手帳寫的終點身分）
  let visionYear = null;
  const nowHM = () => new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  async function flushIntent() {
    clearTimeout(intentTimer);
    if (!intentDirtyDay || !intentDirty.size) return;
    const day = intentDirtyDay;
    const keys = [...intentDirty];
    intentDirtyDay = null;
    intentDirty.clear();
    const values = Object.fromEntries(keys.map((k) => [k, intentForm.elements[k].value]));
    try {
      await data.saveReview(day, values);
      if (day === intentDay) intentSave.textContent = `已自動儲存 ${nowHM()}`;
    } catch (e) {
      if (!intentDirtyDay) intentDirtyDay = day;
      keys.forEach((k) => intentDirty.add(k));
      intentSave.textContent = `儲存失敗：${e.message}（會再試一次）`;
      intentTimer = setTimeout(flushIntent, 3000);
    }
  }
  // 20261219 回饋 585572a8：還沒寫時直接列建議，點一下就填好並儲存；填了就收起，按「換一個」再打開
  const SUG_SHOW = 4;
  const sugFrom = { identity: 0, affirmation: 0 }; // 從第幾個建議開始列（「換一批」往後移）
  const sugOpen = new Set();                       // 已經填了、但按了「換一個」的欄位
  let pastReviews = [];
  function renderSuggest() {
    const all = data.intentSuggestions({ day: intentDay || today(), vision, reviews: pastReviews, tasks: state.life.tasks, areasById: state.areasById });
    for (const key of data.REVIEW_INTENT_KEYS) {
      const box = $(`[data-sug=${key}]`, intentForm);
      const now = intentForm.elements[key].value.trim();
      let html;
      if (now && !sugOpen.has(key)) html = '<button type="button" class="btn-ghost" data-sug-open>換一個</button>';
      else {
        const xs = all[key];
        const n = Math.min(SUG_SHOW, xs.length);
        const shown = Array.from({ length: n }, (_, i) => xs[(sugFrom[key] + i) % xs.length]);
        html = `${shown.map((x) => `<button type="button" class="rf-chip" data-sug-pick="${esc(x)}" aria-pressed="${x === now}">${esc(x)}</button>`).join('')}
          ${xs.length > SUG_SHOW ? '<button type="button" class="btn-ghost" data-sug-more>換一批</button>' : ''}`;
      }
      if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; } // 沒變就不重畫，免得鍵盤焦點跑掉
    }
  }
  intentForm.addEventListener('click', (e) => {
    const box = e.target.closest('[data-sug]');
    if (!box) return;
    const key = box.dataset.sug;
    const pick = e.target.closest('[data-sug-pick]');
    if (pick) {
      const input = intentForm.elements[key];
      input.value = pick.dataset.sugPick;
      sugOpen.delete(key);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      flushIntent();
      box.querySelector('button')?.focus();
    } else if (e.target.closest('[data-sug-open]')) {
      sugOpen.add(key);
      renderSuggest();
      box.querySelector('button')?.focus();
    } else if (e.target.closest('[data-sug-more]')) {
      sugFrom[key] += SUG_SHOW;
      renderSuggest();
      box.querySelector('[data-sug-more]')?.focus();
    }
  });
  intentForm.addEventListener('input', (e) => {
    if (!e.target.name) return;
    intentDirtyDay = intentDay || today();
    intentDirty.add(e.target.name);
    intentSave.textContent = '編輯中…';
    renderSuggest();
    clearTimeout(intentTimer);
    intentTimer = setTimeout(flushIntent, INTENT_SAVE_DELAY);
  });
  intentForm.addEventListener('focusout', () => flushIntent());
  intentForm.addEventListener('submit', (e) => { e.preventDefault(); flushIntent(); });
  /** 換日（或第一次）時讀當天那筆；正在輸入的不蓋掉 */
  async function loadIntent(day) {
    await flushIntent(); // 換日前先把前一天沒存的存好
    const seq = ++intentSeq;
    const year = day.slice(0, 4);
    const [review, recent, pr] = await Promise.all([
      data.getReview(day).catch(() => null),
      data.listReviewsSince(addDays(day, -30)).catch(() => []),
      visionYear === year ? Promise.resolve(undefined) : data.getPeriodReview(year).catch(() => null),
    ]);
    if (seq !== intentSeq || !intentForm.isConnected) return;
    if (pr !== undefined) { vision = pr?.vision_identity?.trim() || null; visionYear = year; }
    pastReviews = recent;
    const changed = intentDay !== day;
    if (changed) { sugOpen.clear(); sugFrom.identity = sugFrom.affirmation = 0; }
    intentDay = day;
    if (changed || (!intentDirty.size && !intentForm.contains(document.activeElement))) {
      for (const k of data.REVIEW_INTENT_KEYS) intentForm.elements[k].value = review?.[k] || '';
      intentSave.textContent = '';
    }
    renderSuggest();
  }
  // 20261113（回饋 8362c3df）：總覽不再放「身分主線任務」；主線仍在年度手帳、專案卡片的「★主線」標記

  // ===== AI 洞察（20261118，docs/16）：AI 夥伴（Claude 排程分析）寫回的最新一則；可標有用／沒用、寫一句回饋，下次分析會讀到 =====
  let aiDay = null;
  let aiItems = [];
  let aiIdx = 0; // 看第幾則（0＝最新）；20261118 起可以翻之前的分析
  async function loadAi() {
    try { aiItems = await data.listInsights(8); } catch { aiItems = []; } // 還沒執行 migration 時整塊不顯示
    if (aiIdx >= aiItems.length) aiIdx = 0;
    renderAi();
  }
  const AI_STATUS = { good: ['不錯', 'good'], watch: ['要注意', 'watch'], missing: ['資料不足', 'missing'] };
  function renderAi() {
    const sec = $('#ov-ai', root);
    const it = aiItems[aiIdx];
    sec.hidden = !it;
    if (!it) return;
    const list = (title, xs) => (xs?.length ? `<div class="ova-list"><b>${title}</b><ul>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '');
    const period = it.period_start ? `${it.period_start.replaceAll('-', '/')}～${(it.period_end || '').replaceAll('-', '/')}` : new Date(it.created_at).toLocaleDateString('zh-TW');
    $('#ov-ai-body', root).innerHTML = `
      <p class="ova-head"><span class="ova-kind">${esc(data.INSIGHT_KINDS[it.kind] || 'AI 洞察')}</span><b>${esc(it.title)}</b><span class="sub">${esc(period)}</span></p>
      <p class="ova-sum">${esc(it.summary)}</p>
      <div class="ova-cols">${list('做得好', it.wins)}${list('要注意', it.risks)}${list('建議', it.suggestions)}</div>
      ${it.sections?.length ? `<details class="ova-plan ova-secs"><summary>逐項分析（${it.sections.length} 個面向）</summary>
        <ul>${it.sections.map((x) => { const [label, cls] = AI_STATUS[x.status] || AI_STATUS.watch; return `<li><p><b>${esc(x.dimension)}</b><span class="ova-st ${cls}">${label}</span></p><p>${esc(x.observation)}</p>${x.suggestion ? `<p class="sub">→ ${esc(x.suggestion)}</p>` : ''}</li>`; }).join('')}</ul></details>` : ''}
      ${it.trend ? `<details class="ova-plan"><summary>和前幾週比較</summary><p>${esc(it.trend)}</p></details>` : ''}
      ${it.plan ? `<details class="ova-plan"><summary>下一期優化方案</summary><p>${esc(it.plan)}</p></details>` : ''}
      ${it.task_ids?.length ? `<p class="sub">這次新增了 ${it.task_ids.length} 件任務（標題開頭「AI｜」）。</p>` : ''}
      <div class="ova-rate" data-id="${it.id}">
        <button type="button" class="btn-ghost ${it.rating === 'useful' ? 'on' : ''}" data-rate="useful" aria-pressed="${it.rating === 'useful'}">👍 有用</button>
        <button type="button" class="btn-ghost ${it.rating === 'not_useful' ? 'on' : ''}" data-rate="not_useful" aria-pressed="${it.rating === 'not_useful'}">👎 沒用</button>
        <input class="ova-fb" maxlength="1000" placeholder="想怎麼調整？例如：多看飲食、少講工作" value="${esc(it.user_feedback || '')}" aria-label="給 AI 的回饋">
        <button type="button" class="btn-ghost" data-fb>送出</button>
      </div>
      ${aiItems.length > 1 ? `<p class="ova-nav"><button type="button" class="btn-ghost" data-ai-step="1" ${aiIdx >= aiItems.length - 1 ? 'disabled' : ''}>‹ 前一則</button><span class="sub">第 ${aiIdx + 1}／${aiItems.length} 則</span><button type="button" class="btn-ghost" data-ai-step="-1" ${aiIdx === 0 ? 'disabled' : ''}>後一則 ›</button></p>` : ''}`;
  }
  $('#ov-ai', root).addEventListener('click', async (e) => {
    const step = e.target.closest('[data-ai-step]');
    if (step) { aiIdx = Math.min(aiItems.length - 1, Math.max(0, aiIdx + Number(step.dataset.aiStep))); renderAi(); return; }
    const wrap = e.target.closest('.ova-rate');
    if (!wrap) return;
    const r = e.target.closest('[data-rate]');
    const fb = e.target.closest('[data-fb]');
    if (!r && !fb) return;
    try {
      const cur = aiItems[aiIdx];
      if (r) await data.rateInsight(wrap.dataset.id, { rating: cur.rating === r.dataset.rate ? null : r.dataset.rate });
      if (fb) await data.rateInsight(wrap.dataset.id, { feedback: $('.ova-fb', wrap).value });
      toast(fb ? '已送出，下次分析會照這個調整' : '已記下');
      await loadAi();
    } catch (err) { toast(err.message, true); }
  });
  $('#ov-ai-remind', root).onclick = () => openRemindDialog();
  $('#ov-ai-grants', root).onclick = async () => {
    let dlg = document.querySelector('#ai-grants-dialog');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'ai-grants-dialog'; document.body.append(dlg); }
    dlg.innerHTML = '<p class="sub">讀取中…</p>';
    dlg.showModal();
    const grants = await data.listAiGrants();
    dlg.innerHTML = `<h2>已連接的 AI</h2>
      ${grants.length ? `<ul class="ova-grants">${grants.map((g) => `<li><span><b>${esc(g.client?.name || '未命名')}</b><small class="sub">授權於 ${esc(new Date(g.granted_at).toLocaleDateString('zh-TW'))}</small></span>
        <button type="button" class="btn-ghost danger" data-revoke="${esc(g.client?.id || g.client?.client_id || '')}">撤銷</button></li>`).join('')}</ul>`
        : '<p class="sub">目前沒有已授權的 AI。</p>'}
      <p class="sub">撤銷後，那個 AI 就讀不到 Life OS，排程分析也會停止，要再用得重新連接授權。</p>
      <div class="dialog-actions"><button type="button" class="btn-ghost" data-close>關閉</button></div>`;
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    dlg.querySelectorAll('[data-revoke]').forEach((b) => { b.onclick = async () => {
      if (!(await confirmDialog('撤銷這個 AI 的連接？', '撤銷'))) return;
      try { await data.revokeAiGrant(b.dataset.revoke); toast('已撤銷'); dlg.close(); } catch (err) { toast(err.message, true); }
    }; });
  };

  // ===== 昨天沒做完（20261111 B3）：清單與動作在 overdue-list.js（日曆的「今天」共用，20261121）=====
  const OVERDUE_SHOW = 5;
  const overdueUl = $('#ov-overdue-list', root);
  bindOverdueList(overdueUl);
  function renderOverdue(day) {
    const { items, allYesterday, html } = overdueListHTML(day, OVERDUE_SHOW);
    $('#ov-overdue', root).hidden = !items.length;
    overdueUl.innerHTML = html;
    if (!items.length) return;
    $('#ov-overdue-title', root).textContent = allYesterday ? `昨天沒做完：${items.length} 件` : `還沒做完的（已過期）：${items.length} 件`;
    $('#ov-overdue-all', root).hidden = items.length <= OVERDUE_SHOW;
  }

  // ===== 該追了（20261208 等待中）=====
  const waitingUl = $('#ov-waiting-list', root);
  bindWaitingList(waitingUl);
  function renderWaiting(day) {
    const { items, html } = waitingListHTML(day);
    $('#ov-waiting', root).hidden = !items.length;
    waitingUl.innerHTML = html;
    if (items.length) $('#ov-waiting-title', root).textContent = `該追了：${items.length} 件`;
  }

  bindTaskList($('#ov-top3', root));
  bindTaskList($('#ov-list', root));
  bindHabitDays($('#ov-habits', root));
  // 今天的 Google 會議（唯讀）；還沒設定同步或沒執行 migration 時就不顯示
  let todayExt = [];
  data.listExternalEvents(today(), today()).then((evs) => {
    todayExt = data.externalByDay(evs, today(), today())[today()] || [];
    renderExt();
  }).catch(() => {});
  function renderExt() {
    const ul = $('#ov-ext', root);
    if (!ul) return;
    ul.innerHTML = todayExt.map((e) => `
      <li><button type="button" data-ext="${e.id}"><span class="ext-dot" aria-hidden="true"></span>
        <span class="ext-time">${e.all_day ? '全天' : extTime(e.starts_at)}</span>
        <span class="ext-title">${esc(e.title)}</span><span class="sub">Google 會議</span></button></li>`).join('');
  }
  $('#ov-ext', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-ext]');
    const ev = b && todayExt.find((x) => x.id === b.dataset.ext);
    if (ev) openExternalEvent(ev);
  });
  // 書影單「進行中」的前幾筆（Phase J）；沒有就整塊不顯示，讀取失敗（例如還沒執行 migration）也不顯示
  bindCoverFallback($('#ov-media', root));
  data.listMedia().then((items) => {
    const doing = items.filter((m) => m.status === 'doing').slice(0, 6);
    const sec = $('#ov-media', root);
    if (!sec || !doing.length) return;
    $('#ov-media-list', root).innerHTML = doing.map((m) => `
      <li><a href="#/media" data-media-doing>${coverHTML(m, 'sm')}
        <span class="ovm-t">${esc(m.title)}</span><span class="sub">${esc(data.MEDIA_KINDS[m.kind])}</span></a></li>`).join('');
    sec.hidden = false;
  }).catch(() => {});
  // 點了進書影單的「進行中」頁籤（篩選記在 localStorage，類型改回全部）
  $('#ov-media', root).addEventListener('click', (e) => {
    if (e.target.closest('[data-media-doing]')) saveMediaFilter({ status: 'doing', kind: '' });
  });
  // 今天該跟進（跟進對象，20261106）：沒有人或讀取失敗（例如還沒執行 migration）就整塊不顯示；不在這裡建立預設階段
  Promise.all([data.listContactStages(), data.listContacts()]).then(([stages, contacts]) => {
    const follow = data.contactsToFollow(contacts, stages, today());
    const sec = $('#ov-follow', root);
    if (!sec || !follow.length) return;
    const byId = Object.fromEntries(stages.map((s) => [s.id, s]));
    $('#ov-follow-title', root).textContent = `今天該跟進：${follow.length} 人`;
    $('#ov-follow-list', root).innerHTML = follow.slice(0, 5).map((f) => `
      <li class="ovf-${f.reason}"><a href="#/contacts"><b>${esc(f.contact.name)}</b><span class="sub">${esc(data.contactFollowReason(f, byId))}</span></a></li>`).join('')
      + (follow.length > 5 ? `<li class="sub">還有 ${follow.length - 5} 人</li>` : '');
    sec.hidden = false;
  }).catch(() => {});
  // Google 同步失敗提醒（20261219）：正常或沒開就不顯示；點了打開同步設定，同步完再檢查一次
  const gsync = $('#ov-gsync', root);
  const checkSync = () => data.getCalendarSync().then((s) => {
    const p = data.googleSyncProblem(s);
    gsync.hidden = !p;
    gsync.innerHTML = p ? `<span class="ov-inbox-mark" aria-hidden="true">!</span><span>${esc(p.text)}</span><span class="sub">${p.kind === 'auth' ? '重新連結 ›' : '看看原因 ›'}</span>` : '';
  }).catch(() => {});
  gsync.onclick = () => openGoogleSyncDialog(checkSync);
  checkSync();
  // 收件匣提醒（20261106）：放超過 7 天還沒點開的；0 則不顯示，讀取失敗（例如還沒執行 migration）也不顯示
  data.listInbox().then((items) => {
    const n = data.staleInbox(items).length;
    const a = $('#ov-inbox', root);
    if (!a || !n) return;
    a.innerHTML = `<span class="ov-inbox-mark" aria-hidden="true">${n}</span><span>待看清單：${n} 則放超過 ${data.INBOX_STALE_DAYS} 天還沒看</span><span class="sub">去看看 ›</span>`;
    a.hidden = false;
  }).catch(() => {});
  $('#ov-inbox', root).addEventListener('click', () => saveInboxFilter({ tab: 'unread', source: '', cat: '' }));
  const noteForm = $('#ov-note', root);
  noteForm.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await data.saveNote({ title: noteForm.title.value, body: noteForm.body.value });
      noteForm.reset();
      await refreshNotes();
      toast('已記錄到靈感知識庫');
    } catch (err) {
      toast(err.message, true);
    }
  };
  $('#ov-note-more', root).onclick = () => {
    openNoteDialog(null, { title: noteForm.title.value, body: noteForm.body.value });
    noteForm.reset();
  };

  // 20261121 人生週格：每次進總覽讀一次（生日沒設就不顯示）；這週還沒寫復盤時提醒
  let lifeWeekFor = null;
  async function loadLifeWeek(day) {
    const el = $('#ov-lifeweek', root);
    try {
      const st = await data.getLifeSettings();
      if (!st.birth_date) { el.hidden = true; return; }
      const now = data.lifeWeekOf(st.birth_date, day);
      const r = data.lifeWeekRange(st.birth_date, now.age, now.week);
      const rows = await data.listReviewsSince(r.start);
      const wrote = rows.filter((x) => x.review_date <= day && data.REVIEW_NOTE_KEYS.some((k) => x[k]?.trim())).length;
      const n = now.age * data.LIFE_WEEKS_PER_ROW + now.week + 1;
      el.textContent = `人生第 ${n.toLocaleString()} 週・${wrote ? `這週寫了 ${wrote} 天日誌` : '這週還沒寫日誌'} ›`;
      el.classList.toggle('warn', !wrote);
      el.hidden = false;
    } catch { el.hidden = true; }
  }

  return function render() {
    const day = today();
    if (lifeWeekFor !== day) { lifeWeekFor = day; loadLifeWeek(day); }
    if (quoteDay !== day) { quoteDay = day; card = dailyCardOf(day, myQuotes, mediaTitleOf); showQuote(); showDaily(day); }
    if (intentDay !== day && intentLoading !== day) { intentLoading = day; loadIntent(day).finally(() => { intentLoading = null; }); }
    if (intentDay === day) renderSuggest(); // 今天的任務變了，建議跟著變
    renderOverdue(day);
    renderWaiting(day);
    if (aiDay !== day) { aiDay = day; loadAi(); }
    $('#ov-guide-tip', root).hidden = tipState === 'dismissed' || !(firstVisit || state.tasks.length === 0);
    // 生活的總覽：不含工作看板的工作（工作只留在工作看板）
    const { todo, top3 } = data.todayOverview(state.life.tasks, day);
    const s = state.summary;
    $('#ov-date', root).textContent = `${formatShort(day)}（台北時間）`;
    $('#ov-rate', root).innerHTML = s.completion_pct == null ? '—' : `${s.completion_pct}<small>%</small>`;
    $('#ov-rate-note', root).textContent = s.tasks_total
      ? `今日 ${s.tasks_total} 件中完成 ${s.tasks_done} 件`
      : '今天還沒有排定的任務';
    $('#ov-todo', root).innerHTML = `${todo.length}<small>件</small>`;
    const ts = data.timeStats(state.life.entries, state.life.tasks, day);
    const live = state.running && localDate(state.running.started_at) === day && !state.areasById[state.running.area_id]?.on_board ? state.running.started_at : null;
    $('#ov-time', root).innerHTML = durationHTML(ts.todaySec, live);
    $('#ov-time-note', root).textContent = live ? '含進行中的計時（即時）' : '今天的計時加總';
    $('#ov-top3', root).innerHTML = top3.length
      ? top3.map((t) => taskItemHTML(t, state.areasById, { actions: false, memos: state.memosByTask[t.id], running: state.running })).join('')
      : '<li class="empty">在今天的任務上點 ☆ 星標，就會出現在這裡。</li>';
    $('#ov-list', root).innerHTML = todo.length
      ? todo.map((t) => taskItemHTML(t, state.areasById, { actions: false, memos: state.memosByTask[t.id], running: state.running })).join('')
      : '<li class="empty">今天沒有待辦了，到「任務管理」新增或安排一件事吧。</li>';
    foldList($('#ov-list', root), 5, { unit: '件' }); // 20261121：和「最重要的 3 件事」並排，太長會拉出一大片空白
    const groups = data.activeProjectsByArea(state.life.projects, state.life.areas);
    $('#ov-projects', root).innerHTML = groups.length ? `<div class="ovp-grid">${groups.map((g) => `
      <div class="ovp-area">${areaChip(g.area)}
        <ul>${g.projects.map((p) => {
          const pr = data.progressOf(state.tasks, 'project_id', p.id);
          const step = data.nextStepOf(p, state.tasks);
          return `<li><b>${esc(p.name)}</b>${pr.total ? ` <span class="sub">${pr.pct}%</span>` : ''}
            <div class="${step ? '' : 'sub'}">→ ${step ? esc(step.kind === 'task' ? step.task.title : step.text) : '還沒有下一步'}</div></li>`;
        }).join('')}</ul></div>`).join('')}</div>`
      : '<p class="sub">還沒有進行中的專案。到「專案與目標」新增，例如轉職、BD 案件、接案專案。</p>';
    const hs = data.habitStats(state.habits.filter((h) => !h.archived), state.habitLogs, day);
    $('#ov-habits', root).innerHTML = hs.length ? hs.map((x) => habitRowHTML(x, { compact: true })).join('')
      : '<li class="empty">還沒有習慣。到「習慣養成」新增一個吧。</li>';
    foldList($('#ov-habits', root), 6, { unit: '個習慣' });

  };
}
