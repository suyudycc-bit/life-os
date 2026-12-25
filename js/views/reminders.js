// 通知設定（20261117，回饋 4c43dd7a；20261225 補齊五種）：網站推播＋Google 日曆提醒說明。
// 推播由 Edge Function push-reminders 依 reminder_settings 送出；這台裝置要先允許通知、訂閱，存進 push_subscriptions。
// iPhone：要先在 Safari 按分享 →「加入主畫面」，從主畫面打開的網站才能收通知（iOS 16.4 起，Apple 的限制）。
import * as data from '../data.js?v=202612251446';
import { $, esc, toast } from '../ui.js?v=202612251446';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

/** 註冊 Service Worker（只處理推播，不快取）。模擬模式、不支援的瀏覽器略過 */
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('sw.js'); } catch { return null; }
}

/** base64url 公鑰 → Uint8Array（pushManager.subscribe 要的格式） */
function keyBytes(b64) {
  const s = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function currentSub() {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

async function enableOnThisDevice() {
  if (!supported()) throw new Error(isIOS() && !standalone()
    ? 'iPhone 要先把網站「加入主畫面」，再從主畫面的圖示打開，才能開啟通知。'
    : '這個瀏覽器不支援網站通知。');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('沒有允許通知。要開啟請到瀏覽器（或 iPhone 設定 → 通知）允許這個網站。');
  const reg = (await registerServiceWorker()) || (await navigator.serviceWorker.ready);
  const { publicKey } = await data.callPush('key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await data.savePushSubscription(sub);
}

async function disableOnThisDevice() {
  const sub = await currentSub();
  if (!sub) return;
  await data.deletePushSubscription(sub.endpoint);
  await sub.unsubscribe();
}

const ROWS = [
  ['morning', '今天要做的', '列出今天的和已過期的任務，沒有就不通知'],
  ['midday', '還沒做完的', '下午看一下今天做完幾件、還剩哪些'],
  ['evening', '記一下今天', '今天還沒記的話提醒你，點開就是快速記錄'],
  ['task', '任務時間到了', '只有填了「幾點」的任務才會提醒'],
  ['ai', 'AI 回顧好了', 'AI 寫好週、月、季回顧時通知（早上 8 點到晚上 10 點）'],
];

/**
 * 通知設定（20261225）：五種通知的開關、時間、各自的測試。快速記錄頁和「提醒」視窗用同一份。
 * 改了就存；推播由 Edge Function push-reminders 依 reminder_settings 送出。
 */
export async function mountReminderSettings(box) {
  let s;
  let sub;
  try { [s, sub] = await Promise.all([data.getReminderSettings(), currentSub()]); } catch (err) {
    box.innerHTML = `<h2>通知</h2><p class="warn">讀不到通知設定：${esc(err.message)}</p>`;
    return;
  }
  s = { ...data.REMINDER_DEFAULTS, ...s };
  const perm = supported() ? Notification.permission : 'unsupported';
  const on = Boolean(sub) && perm === 'granted';
  const status = perm === 'unsupported'
    ? (isIOS() && !standalone() ? '現在是在瀏覽器裡。iPhone 要從主畫面的圖示打開才能收通知：用 Safari 按「分享 → 加入主畫面」，再從那個圖示進來。' : '這個瀏覽器不支援通知。')
    : perm === 'denied' ? '這台裝置擋住了通知，要到系統設定的「通知」裡打開。'
      : on ? '這台裝置已開啟通知。' : '這台裝置還沒開啟通知，下面的設定要開啟後才會送到這裡。';
  const when = (k, label) => (k === 'ai' ? ''
    : k === 'task' ? `<select data-rm="task_lead_min" aria-label="${label}：提前多久">${data.REMINDER_LEADS.map((n) => `<option value="${n}" ${n === s.task_lead_min ? 'selected' : ''}>${n} 分鐘前</option>`).join('')}</select>`
      : `<input type="time" data-rm="${k}_time" value="${String(s[`${k}_time`]).slice(0, 5)}" aria-label="${label}：幾點">`);
  box.innerHTML = `
    <div class="day-head"><h2>通知</h2><span class="sub" data-rm-saved role="status"></span></div>
    <p class="${on ? 'sub' : 'warn'}">${status}</p>
    ${perm === 'unsupported' || perm === 'denied' ? '' : `<div class="rm-actions">
      ${on ? '<button type="button" class="btn-ghost" data-wr="redo">收不到，重新開啟</button><button type="button" class="btn-ghost" data-wr="off">這台裝置關閉通知</button>'
        : '<button type="button" class="btn-primary" data-wr="on">開啟通知</button>'}</div>`}
    <ul class="rm-list">${ROWS.map(([k, label, desc]) => `
      <li><label class="check"><input type="checkbox" data-rm="${k}_on" ${s[`${k}_on`] ? 'checked' : ''}> ${label}</label>
        <span class="rm-when">${when(k, label)}${on ? `<button type="button" class="btn-ghost" data-test="${k}" aria-label="試一則：${label}">試一則</button>` : ''}</span>
        <p class="sub">${desc}</p></li>`).join('')}</ul>
    <p class="sub" data-rm-help hidden>沒有跳出來的話：到 iPhone「設定 → 通知 → Why Am I Here?」看「允許通知」「鎖定畫面」「橫幅」有沒有打開，也看是不是開著專注模式。都對的話按「收不到，重新開啟」。</p>`;
  const saved = $('[data-rm-saved]', box);
  box.querySelectorAll('[data-rm]').forEach((el) => {
    el.onchange = async () => {
      const k = el.dataset.rm;
      try {
        s = { ...s, ...await data.saveReminderSettings({ [k]: el.type === 'checkbox' ? el.checked : el.value }) };
        saved.textContent = '已儲存 ✓';
      } catch (err) {
        saved.textContent = '';
        if (el.type === 'checkbox') el.checked = s[k]; else el.value = el.type === 'time' ? String(s[k]).slice(0, 5) : s[k];
        toast(err.message, true);
      }
    };
  });
  const busy = (b, fn) => { b.onclick = async () => { b.disabled = true; try { await fn(); } catch (err) { toast(err.message, true); } finally { b.disabled = false; } }; };
  box.querySelectorAll('[data-test]').forEach((b) => busy(b, async () => {
    const { sent } = await data.callPush('test', b.dataset.test);
    $('[data-rm-help]', box).hidden = false;
    toast(sent ? '已送出測試，看一下有沒有跳出來' : '沒有送出，請按「收不到，重新開啟」', !sent);
  }));
  box.querySelectorAll('[data-wr]').forEach((b) => busy(b, async () => {
    if (b.dataset.wr !== 'on') await disableOnThisDevice();
    if (b.dataset.wr !== 'off') {
      await enableOnThisDevice();
      await data.saveReminderSettings({}); // 沒有設定列時建立，資料庫補預設值
    }
    toast(b.dataset.wr === 'off' ? '這台裝置已關閉通知' : '這台裝置已開啟通知，按「試一則」看看');
    await mountReminderSettings(box);
  }));
}

export function openRemindDialog() {
  let dlg = $('#remind-dialog');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'remind-dialog'; document.body.append(dlg); }
  dlg.innerHTML = `<div class="rm-form"><section data-rm-box><p class="sub">讀取中…</p></section>
    <section><h3>Google 日曆提醒</h3>
      <p class="sub">有開「寫入 Google 日曆」的話，Google 日曆 App 也會提醒：有排時間的提前 10 分鐘、只有到期日的在前一天晚上 9 點。兩邊都開，有排時間的任務會提醒兩次。</p></section>
    <div class="dialog-actions"><button type="button" class="btn-primary" data-cancel>關閉</button></div></div>`;
  $('[data-cancel]', dlg).onclick = () => dlg.close();
  dlg.onclose = () => { const page = $('#qk-remind'); if (page) mountReminderSettings(page); }; // 快速記錄頁上那份跟著更新
  dlg.showModal();
  return mountReminderSettings($('[data-rm-box]', dlg));
}
