// 長清單翻頁（20261225 回饋 ae5245d0：「清單很多，一直滑到最下面才看得到還沒安排日期的」）。專案頁、任務管理共用；頁碼只留在畫面，不存。
export const PAGE_SIZE = 20;

/** 取某一頁：頁碼超出範圍（例如任務做完變少）時退到最後一頁 */
export function pageOf(list, page = 0, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const at = Math.min(Math.max(0, page), pages - 1);
  return { items: list.slice(at * size, (at + 1) * size), page: at, pages };
}

/** 只有一頁時不顯示。key 用來分辨同一頁面上的多個清單 */
export function pagerHTML(key, { page, pages }) {
  if (pages < 2) return '';
  const btn = (to, label, off) => `<button type="button" class="btn-ghost" data-page-key="${key}" data-page="${to}" ${off ? 'disabled' : ''}>${label}</button>`;
  return `<nav class="pager" aria-label="翻頁">${btn(page - 1, '‹ 上一頁', page === 0)}<span class="sub" role="status">第 ${page + 1}／${pages} 頁</span>${btn(page + 1, '下一頁 ›', page === pages - 1)}</nav>`;
}

/** 按翻頁：go(key, page) 負責記頁碼並重畫；之後把清單開頭捲回畫面，焦點留在翻頁鈕 */
export function bindPager(root, go, topOf) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-page-key]');
    if (!b) return;
    const { pageKey: key, page } = b.dataset;
    const back = Number(page) < Number(b.closest('.pager').querySelector('[data-page]:last-of-type').dataset.page) - 1;
    go(key, Number(page));
    const [prev, next] = root.querySelectorAll(`[data-page-key="${key}"]`);
    const want = back ? prev : next;
    (want?.disabled ? (back ? next : prev) : want)?.focus({ preventScroll: true });
    const top = topOf(key); // 124：手機頂欄＋計時條的高度，和 CSS 的 scroll-margin-top 一致
    if (top && top.getBoundingClientRect().top < 124) top.scrollIntoView({ block: 'start' });
  });
}
