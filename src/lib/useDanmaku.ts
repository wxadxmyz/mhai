// 弹幕 hook（重写版）：按片名主动拉取 B站弹幕，供三端播放器复用。
// 老实现的致命问题：弹幕拉取只挂在 createSource().getDetail() 包装里，且必须
// all-sources.json 提供 danmaku 配置才启用——新仓库不内置任何源 → 配置永远为空 →
// 弹幕永不拉取 → 播放器弹幕层永远收不到 items → 「视频里根本没弹幕」。
// 重写：播放器挂载即用默认配置按片名拉取，结果不依赖详情页是否成功。
import { useEffect, useRef, useState } from 'react';
import { fetchDanmaku, getDanmakuConfig } from '@/engine';

export interface DanmakuStyle {
  size: number;
  color: string;
  opacity: number;
  speed: number;
  area: 'full' | 'top' | 'bottom';
  outline: boolean;
}

export interface Bullet {
  id: number;
  text: string;
  top: number;
  dur: number;
}

/** 按片名拉取弹幕文本数组（含默认配置 + 持久化缓存）。 */
export function useDanmakuText(title: string | undefined, enabled: boolean) {
  const [items, setItems] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setItems([]);
    if (!title || !enabled) return;
    let alive = true;
    setLoading(true);
    const cfg = getDanmakuConfig();
    fetchDanmaku(title, cfg)
      .then((r) => alive && setItems(r))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [title, enabled]);
  return { items, loading };
}

/** 把弹幕文本数组按频率排成飘屏子弹（每 800ms 一条，speed/area 控制时长与纵向区间）。 */
export function useBullets(active: boolean, seed: string, items: string[], style: DanmakuStyle) {
  const [bullets, setBullets] = useState<Bullet[]>([]);
  const timeouts = useRef<number[]>([]);
  useEffect(() => {
    setBullets([]);
    timeouts.current.forEach((t) => window.clearTimeout(t));
    timeouts.current = [];
  }, [seed]);
  useEffect(() => {
    if (!active || items.length === 0) return;
    let n = 0;
    const timer = window.setInterval(() => {
      const text = items[Math.floor(Math.random() * items.length)];
      const id = Date.now() + n++;
      // v1.0.18 第6条：弹幕固定「顶部两行」——对齐影视仓横竖屏都是顶部两行白字。
      //   旧版在 6%~42% 区间随机 top，会散成很多行；现在 top 区只有两条固定轨道。
      //   仅 bottom 区保留底部两行；full 也归到顶部两行（用户明确不要满屏）。
      let top: number;
      if (style.area === 'bottom') {
        top = Math.random() < 0.5 ? 62 : 72;
      } else {
        // top / full 一律顶部两行（8% 与 18%）
        top = Math.random() < 0.5 ? 8 : 18;
      }
      const sp = Math.max(1, Math.min(10, style.speed));
      const base = 6 + Math.random() * 4;
      const dur = Math.max(2, base * (5 / sp));
      setBullets((b) => [...b, { id, text, top, dur }]);
      const t = window.setTimeout(() => setBullets((b) => b.filter((x) => x.id !== id)), dur * 1000);
      timeouts.current.push(t);
    }, 800);
    return () => {
      window.clearInterval(timer);
      timeouts.current.forEach((t) => window.clearTimeout(t));
      timeouts.current = [];
    };
  }, [active, seed, items, style.speed, style.area]);
  return bullets;
}
