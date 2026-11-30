// TV 遥控器焦点系统：1:1 原型 §9 的空间几何导航算法。
// [data-f] 为可聚焦元素，.cur 为当前焦点；方向键找该方向上最近的元素。
import { useEffect } from 'react';

export type Dir = 'u' | 'd' | 'l' | 'r';

/** 当前页面所有可聚焦元素（可见且有尺寸）。 */
export function focusables(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.tv-root .page.show [data-f]')).filter(
    (e) => e.offsetParent !== null && e.getBoundingClientRect().width > 0,
  );
}

export function focusEl(el: HTMLElement | null) {
  document.querySelectorAll<HTMLElement>('.tv-root [data-f].cur').forEach((x) => x.classList.remove('cur'));
  if (!el) return;
  el.classList.add('cur');
  const sc = el.closest<HTMLElement>('.eps-scroll');
  if (sc) {
    const er = el.getBoundingClientRect();
    const sr = sc.getBoundingClientRect();
    if (er.top < sr.top) sc.scrollTop -= sr.top - er.top + 8;
    else if (er.bottom > sr.bottom) sc.scrollTop += er.bottom - sr.bottom + 8;
  } else {
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      /* ignore */
    }
  }
}

export function currentFocus(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.tv-root [data-f].cur');
}

/** 按方向移动焦点，返回是否消费了按键。 */
export function moveFocus(dir: Dir): boolean {
  const list = focusables();
  if (!list.length) return false;
  let cur = currentFocus();
  if (!cur || !list.includes(cur)) {
    focusEl(list[0]);
    return true;
  }
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  let best: HTMLElement | null = null;
  let bs = Infinity;
  for (const el of list) {
    if (el === cur) continue;
    const q = el.getBoundingClientRect();
    const x = q.left + q.width / 2;
    const y = q.top + q.height / 2;
    const dx = x - cx;
    const dy = y - cy;
    const ok = dir === 'r' ? dx > 4 : dir === 'l' ? dx < -4 : dir === 'd' ? dy > 4 : dy < -4;
    if (!ok) continue;
    const main = dir === 'l' || dir === 'r' ? Math.abs(dx) : Math.abs(dy);
    const cross = (dir === 'l' || dir === 'r' ? Math.abs(dy) : Math.abs(dx)) * 1.8;
    const s = main + cross;
    if (s < bs) {
      bs = s;
      best = el;
    }
  }
  if (best) {
    focusEl(best);
    best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return true;
}

/** 安装全局键盘焦点导航（在 TVApp 挂载时调用一次）。 */
export function useTVKeyboard(onKey: (k: string) => boolean) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const k = e.key;
      // 输入类控件内方向键保留给输入
      const ae = document.activeElement as HTMLElement | null;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) {
        if (k === 'Enter') {
          e.preventDefault();
          onKey('Enter');
        }
        if (k === 'Escape') {
          e.preventDefault();
          onKey('Escape');
        }
        return;
      }
      if (k === 'Enter' || k === 'OK') {
        e.preventDefault();
        if (!onKey('Enter')) {
          const c = currentFocus();
          c?.click();
        }
        return;
      }
      if (k === 'Escape' || k === 'Backspace') {
        e.preventDefault();
        onKey('Escape');
        return;
      }
      const dir = { ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r' }[k] as Dir | undefined;
      if (dir) {
        e.preventDefault();
        if (!onKey(k)) moveFocus(dir);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onKey]);
}
