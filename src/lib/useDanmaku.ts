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

/**
 * 把弹幕文本数组按频率排成飘屏子弹（每 800ms 一条，speed/area 控制时长与纵向区间）。
 * V1.0.19 第6条：加轨道占用锁——同一轨道上一条没飘完前，不在该轨发下一条，
 * 彻底消除「第6条弹幕压在第5条上、文字重叠」的问题（旧版随机选轨必然追尾）。
 */
export function useBullets(active: boolean, seed: string, items: string[], style: DanmakuStyle) {
  const [bullets, setBullets] = useState<Bullet[]>([]);
  const timeouts = useRef<number[]>([]);
  // 每条轨道的「可再次投放时间」(ms 时间戳)。键为 top 百分比（8/18 或 62/72）。
  const trackFreeAt = useRef<Record<number, number>>({});
  useEffect(() => {
    setBullets([]);
    trackFreeAt.current = {};
    timeouts.current.forEach((t) => window.clearTimeout(t));
    timeouts.current = [];
  }, [seed]);
  useEffect(() => {
    if (!active || items.length === 0) return;
    // 两条轨道固定：top/full 用 8/18，bottom 用 62/72
    const tracks = style.area === 'bottom' ? [62, 72] : [8, 18];
    let n = 0;
    const timer = window.setInterval(() => {
      const now = Date.now();
      // 只挑「当前空闲」的轨道；都忙就跳过这一拍，不强行叠字
      const free = tracks.filter((t) => (trackFreeAt.current[t] ?? 0) <= now);
      if (free.length === 0) return;
      const top = free[Math.floor(Math.random() * free.length)];
      const text = items[Math.floor(Math.random() * items.length)];
      const id = Date.now() + n++;
      const sp = Math.max(1, Math.min(10, style.speed));
      const base = 6 + Math.random() * 4;
      const dur = Math.max(2, base * (5 / sp));
      // 占用该轨 dur 秒 + 半个身位的额外间隔，保证同轨前后两条不贴脸
      const gapMs = (dur + 0.6) * 1000;
      trackFreeAt.current[top] = now + gapMs;
      setBullets((b) => [...b, { id, text, top, dur }]);
      const t = window.setTimeout(() => setBullets((b) => b.filter((x) => x.id !== id)), dur * 1000);
      timeouts.current.push(t);
    }, 800);
    return () => {
      window.clearInterval(timer);
      timeouts.current.forEach((t) => window.clearTimeout(t));
      timeouts.current = [];
      trackFreeAt.current = {};
    };
  }, [active, seed, items, style.speed, style.area]);
  return bullets;
}
