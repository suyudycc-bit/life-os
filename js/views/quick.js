// 快速記錄（20261224，使用者：「可以記的很多，但少了主動提醒、想直接跳出來就能寫，用最低限度的方式記」）。
// 晚上的推播點開就是這一頁。不另存：心情／能量、一句話＝daily_reviews（同好時光日誌），習慣＝habit_logs，
// 保健食品＝supplement_logs，飲食＝meal_logs，全部用原本的存檔函式。
import * as data from '../data.js?v=202612251446';
import { state } from '../store.js?v=202612251446';
import { $, esc, toast } from '../ui.js?v=202612251446';
import { today, addDays, formatShort } from '../dates.js?v=202612251446';
import { toggleHabitDay } from './habits.js?v=202612251446';
import { mountReminderSettings } from './reminders.js?v=202612251446';

const SAVE_DELAY = 800;
// [欄位, 按鈕文字, 問句]；欄位就是好時光日誌的那幾格
const PROMPTS = [
  ['gains', '收獲', '今天做成了什麼？再小都算。'],
  ['gratitude', '感恩', '今天想謝謝誰，或哪件事？'],
  ['problems', '卡住', '今天哪裡卡住了？'],
  ['milestones', '好事', '今天有什麼好事發生？'],
  ['tomorrow_improve', '明天', '明天想換個方式做什麼？'],
];
const MOOD_ROWS = [['mood', '心情', data.MOOD_LEVELS], ['energy', '能量', data.ENERGY_LEVELS]];
const hourNow = () => Number(data.taipeiNowHM().slice(0, 2));
const slotNow = (h = hourNow()) => (h < 5 ? 'bedtime' : h < 11 ? 'morning' : h < 16 ? 'noon' : h < 21 ? 'evening' : 'bedtime');
/** 每天換一個問題，同一天每台裝置一樣 */
const promptOf = (day) => PROMPTS[Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000) % PROMPTS.length][0];
/** 過了半夜還沒睡時，要記的多半是昨天：清晨 5 點前預設昨天 */
const defaultDay = () => (hourNow() < 5 ? addDays(today(), -1) : today());

export function mountQuick(main) {
  main.innerHTML = `<div class="qk">
    <header class="page-head cal-head">
      <div><h1>快速記錄</h1><p class="sub" id="qk-date"></p></div>
      <div class="qk-days" role="group" aria-label="記哪一天">
        <button type="button" class="chip-btn" data-day-pick="-1">昨天</button>
        <button type="button" class="chip-btn" data-day-pick="0">今天</button>
      </div>
    </header>
    <p class="warn" id="qk-err" role="alert" hidden></p>
    <section class="card">
      ${MOOD_ROWS.map(([k, label, levels]) => `<div class="mood-row"><span class="mood-k">${label}</span>
        <div class="mood-pick" role="group" aria-label="${label}">${[1, 2, 3, 4, 5].map((v) => `
          <button type="button" data-mood="${k}" data-v="${v}" aria-pressed="false" aria-label="${label} ${v} ${levels[v]}"><i class="sw ${k === 'mood' ? 'm' : 'e'}${v}" aria-hidden="true"></i>${v}<span class="mood-word"> ${levels[v]}</span></button>`).join('')}
        </div></div>`).join('')}
    </section>
    <section class="card">
      <div class="day-head"><h2 id="qk-q"></h2><span class="sub" id="qk-save" role="status"></span></div>
      <textarea id="qk-text" rows="3" aria-labelledby="qk-q" placeholder="寫一句就好" disabled></textarea>
      <div class="qk-chips" role="group" aria-label="換一個問題">${PROMPTS.map(([k, l]) => `<button type="button" class="chip-btn" data-prompt="${k}">${l}</button>`).join('')}</div>
    </section>
    <section class="card" id="qk-habit-card" hidden>
      <h2>習慣</h2>
      <div class="qk-chips" id="qk-habits"></div>
    </section>
    <section class="card" id="qk-supp-card" hidden>
      <div class="day-head"><h2>保健食品</h2><button type="button" class="chip-btn" id="qk-supp-all"></button></div>
      <div class="qk-chips qk-slots" id="qk-slots" role="group" aria-label="時段"></div>
      <div class="qk-chips" id="qk-supps"></div>
    </section>
    <section class="card">
      <h2>吃了什麼</h2>
      <form class="qk-meal" id="qk-meal">
        <select name="meal" aria-label="哪一餐">${Object.entries(data.MEALS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <input name="foods" required maxlength="1000" placeholder="例如：地瓜、茶葉蛋" aria-label="吃了什麼" autocomplete="off">
        <button class="btn-primary">記下</button>
      </form>
      <p class="sub" id="qk-meals"></p>
    </section>
    <section class="card" id="qk-remind"></section>
    <p class="sub qk-more"><a id="qk-full">打開完整的好時光日誌</a></p>
  </div>`;
  const root = $('.qk', main);
  const text = $('#qk-text', root);
  const saveEl = $('#qk-save', root);
  const ui = { day: defaultDay(), openedOn: today(), prompt: null, slot: slotNow(), review: null, supps: [], logs: [], meals: [], seq: 0 };
  let timer = null;
  let dirty = null; // { day, key, value }：先記下要存哪一天、哪一格，換日換題也不會存錯

  async function flush() {
    clearTimeout(timer);
    if (!dirty) return true;
    const d = dirty;
    dirty = null;
    try {
      await data.saveReview(d.day, { [d.key]: d.value });
      if (d.day === ui.day) {
        ui.review = { ...ui.review, [d.key]: d.value.trim() || null };
        if (!dirty) saveEl.textContent = '已儲存 ✓';
        paintPrompts();
      }
      return true;
    } catch (e) {
      dirty ||= d; // 等待時又打了新的字，就留新的
      saveEl.textContent = `儲存失敗：${e.message}（會再試一次）`;
      timer = setTimeout(flush, 3000);
      return false;
    }
  }
  text.addEventListener('input', () => {
    dirty = { day: ui.day, key: ui.prompt, value: text.value };
    saveEl.textContent = '編輯中…';
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY);
  });
  text.addEventListener('blur', flush);
  // 手機直接切走 App 時先存；隔天再打開同一頁時換成新的一天
  const onVisible = async () => {
    if (!root.isConnected) { document.removeEventListener('visibilitychange', onVisible); return; }
    if (document.hidden) { flush(); return; }
    if (ui.openedOn !== today() && await flush()) {
      ui.openedOn = today(); ui.day = defaultDay(); ui.slot = slotNow(); ui.prompt = null;
      load();
    }
  };
  document.addEventListener('visibilitychange', onVisible);

  function paintPrompts() {
    root.querySelectorAll('[data-prompt]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.prompt === ui.prompt));
      b.classList.toggle('has', Boolean(ui.review?.[b.dataset.prompt]?.trim()));
    });
  }
  function showPrompt(key) {
    ui.prompt = key;
    $('#qk-q', root).textContent = PROMPTS.find(([k]) => k === key)[2].replace('今天', ui.day === today() ? '今天' : '昨天');
    text.value = ui.review?.[key] || '';
    saveEl.textContent = '';
    paintPrompts();
  }
  function paintMood() {
    root.querySelectorAll('[data-mood]').forEach((b) => b.setAttribute('aria-pressed', String(ui.review?.[b.dataset.mood] === Number(b.dataset.v))));
  }
  function paintHabits() {
    const list = state.habits.filter((h) => !h.archived);
    const done = new Set(state.habitLogs.filter((l) => l.log_date === ui.day).map((l) => l.habit_id));
    $('#qk-habit-card', root).hidden = !list.length;
    $('#qk-habits', root).innerHTML = list.map((h) => `<button type="button" class="chip-btn" data-habit="${h.id}" aria-pressed="${done.has(h.id)}">${done.has(h.id) ? '✓ ' : ''}${esc(h.name)}</button>`).join('');
  }
  const takenSet = () => new Set(ui.logs.map((l) => `${l.supplement_id}|${l.slot}`));
  const inSlot = () => ui.supps.filter((s) => s.active && s.slots.includes(ui.slot));
  function paintSupps() {
    const slots = Object.keys(data.SUPP_SLOTS).filter((k) => ui.supps.some((s) => s.active && s.slots.includes(k)));
    $('#qk-supp-card', root).hidden = !slots.length;
    if (!slots.length) return;
    if (!slots.includes(ui.slot)) ui.slot = slots[0];
    const taken = takenSet();
    const list = inSlot();
    const left = list.filter((s) => !taken.has(`${s.id}|${ui.slot}`));
    $('#qk-slots', root).innerHTML = slots.map((k) => `<button type="button" class="chip-btn" data-slot="${k}" aria-pressed="${k === ui.slot}">${data.SUPP_SLOTS[k]}</button>`).join('');
    $('#qk-supps', root).innerHTML = list.map((s) => {
      const on = taken.has(`${s.id}|${ui.slot}`);
      return `<button type="button" class="chip-btn" data-supp="${s.id}" aria-pressed="${on}">${on ? '✓ ' : ''}${esc(s.name)}</button>`;
    }).join('');
    const all = $('#qk-supp-all', root);
    all.disabled = !left.length;
    all.textContent = left.length ? `${data.SUPP_SLOTS[ui.slot]}的都吃了` : '都吃了 ✓';
  }
  function paintMeals() {
    $('#qk-meals', root).textContent = ui.meals.map((m) => `${data.MEALS[m.meal] || ''}：${m.foods}`).join('　');
  }
  function paintDay() {
    const isToday = ui.day === today();
    $('#qk-date', root).textContent = `記 ${formatShort(ui.day)}（${isToday ? '今天' : '昨天'}）`;
    root.querySelectorAll('[data-day-pick]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.dayPick === '0') === isToday)));
    $('#qk-full', root).href = `#/review/${ui.day}`;
  }

  async function load() {
    const seq = ++ui.seq;
    const day = ui.day;
    text.disabled = true; // 讀到這天原本寫的才能打字，避免蓋掉
    root.querySelectorAll('[data-prompt], [data-mood]').forEach((b) => { b.disabled = true; });
    paintDay();
    paintHabits();
    const [rv, supps, logs, meals] = await Promise.allSettled([data.getReview(day), data.listSupplements(), data.listSupplementLogs(day, day), data.listMeals(day, day)]);
    if (seq !== ui.seq) return;
    const bad = [rv, supps, logs, meals].find((r) => r.status === 'rejected');
    const err = $('#qk-err', root);
    err.hidden = !bad;
    err.textContent = bad ? `有些資料讀不到：${bad.reason.message}。重新整理再試一次。` : '';
    // 保健兩份都讀到才顯示，免得把吃過的顯示成沒吃
    const suppOk = supps.status === 'fulfilled' && logs.status === 'fulfilled';
    ui.supps = suppOk ? supps.value : [];
    ui.logs = suppOk ? logs.value : [];
    ui.meals = meals.status === 'fulfilled' ? meals.value : [];
    paintSupps();
    paintMeals();
    if (rv.status !== 'fulfilled') return;
    ui.review = rv.value || {};
    showPrompt(ui.prompt || promptOf(day));
    paintMood();
    text.disabled = false;
    root.querySelectorAll('[data-prompt], [data-mood]').forEach((b) => { b.disabled = false; });
  }

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    const day = ui.day;
    try {
      if (d.dayPick) {
        const next = addDays(today(), Number(d.dayPick));
        if (next === ui.day || !(await flush())) return;
        ui.day = next; ui.prompt = null;
        await load();
      } else if (d.prompt) {
        if (!(await flush())) return;
        showPrompt(d.prompt);
        text.focus();
      } else if (d.mood) {
        const v = ui.review?.[d.mood] === Number(d.v) ? null : Number(d.v); // 再點一次＝取消
        await data.saveMood(day, { [d.mood]: v });
        if (day === ui.day) { ui.review = { ...ui.review, [d.mood]: v }; paintMood(); }
      } else if (d.habit) {
        await toggleHabitDay(d.habit, day, b); // 會重讀習慣並重畫
      } else if (d.slot) {
        ui.slot = d.slot;
        paintSupps();
      } else if (d.supp || b.id === 'qk-supp-all') {
        const slot = ui.slot;
        const taken = takenSet();
        const targets = d.supp ? [d.supp] : inSlot().map((s) => s.id).filter((id) => !taken.has(`${id}|${slot}`));
        const on = d.supp ? !taken.has(`${d.supp}|${slot}`) : true;
        b.disabled = true;
        try {
          const res = await Promise.allSettled(targets.map((id) => data.setSupplementTaken(id, day, slot, on)));
          const fail = res.find((r) => r.status === 'rejected');
          if (fail) throw fail.reason;
        } finally {
          b.disabled = false;
          const logs = await data.listSupplementLogs(day, day); // 不管成敗都以資料庫為準
          if (day === ui.day) { ui.logs = logs; paintSupps(); }
        }
      }
    } catch (err) { toast(err.message, true); }
  });

  const meal = $('#qk-meal', root);
  meal.meal.value = data.guessMeal();
  meal.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button', meal);
    if (btn.disabled) return;
    btn.disabled = true;
    const day = ui.day;
    try {
      const row = await data.saveMeal({ entry_date: day, meal: meal.meal.value, foods: meal.foods.value });
      meal.foods.value = '';
      if (day === ui.day) { ui.meals.push(row); paintMeals(); }
      toast('已記下');
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  };

  load();
  mountReminderSettings($('#qk-remind', root));
  return function render() { if (root.isConnected) paintHabits(); };
}
