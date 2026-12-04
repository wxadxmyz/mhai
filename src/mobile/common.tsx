// 手机端公共工具：远程图片加载（走 Rust fetchimage 代理，避免跨域/防盗链）。
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { gradientFor } from '@/lib/cover';

/** 加载远程封面为 dataURL；失败返回 null（调用方用渐变兜底）。 */
// 第7条(v1.0.8)：模块级封面缓存。搜索结果分批追加时卡片会被 React 重建，
// 没有缓存就会 setImg(null) 重新 fetch → 封面闪回彩色横条、视觉上"卡片往上跑"。
// 同一 URL 只拉一次，结果（含失败）都缓存，重建后同步命中，不再闪。
const remoteImgCache = new Map<string, string | null>();

export function useRemoteImg(url?: string): string | null {
  const [img, setImg] = useState<string | null>(() => (url ? remoteImgCache.get(url) ?? null : null));
  useEffect(() => {
    if (!url) { setImg(null); return; }
    if (remoteImgCache.has(url)) {
      setImg(remoteImgCache.get(url) ?? null);
      return;
    }
    let alive = true;
    setImg(null);
    invoke<string>('fetchimage', { url })
      .then((d) => {
        const val = d || null;
        remoteImgCache.set(url, val);
        if (alive) setImg(val);
      })
      .catch(() => {
        remoteImgCache.set(url, null);
      });
    return () => {
      alive = false;
    };
  }, [url]);
  return img;
}

/** 海报封面背景样式：有图用图，无图用标题渐变。 */
export function coverStyle(title: string, url?: string, img?: string | null): React.CSSProperties {
  return img ? { background: `url(${img}) center/cover` } : { background: gradientFor(title || '幕海') };
}

/** 秒 → mm:ss */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 从 MediaItem 取线路分组（供选集/线路切换）。 */
export function lineGroupsOf(item: {
  raw?: any;
  episodes?: { name: string; url: string }[];
}): { name: string; url: string }[][] {
  const g = item.raw?.lineGroups as { name: string; url: string }[][] | undefined;
  return g && g.length ? g : [item.episodes ?? []];
}

/**
 * 第26条：判断选集名称是「长名/日期名」还是「序列号」。
 * - 长名/日期名（如 2024-01-15、第01期·嘉宾）：一行 4 个，分段 1-40 / 41-80（每组 40）。
 * - 序列号（如 1、2、1080P 纯数字）：一行 5 个，分段 1-50 / 51-100（每组 50）。
 * 取前 10 集采样，过半命中即判定，避免个别异常集名干扰整体布局。
 */
export function isLongEpName(eps: { name?: string }[]): boolean {
  if (!eps.length) return false;
  const sample = eps.slice(0, 10).map((e) => (e.name || '').trim()).filter(Boolean);
  if (!sample.length) return false; // 没有名称 → 按序列号（用序号渲染）
  const dateOrLong = sample.filter((n) => {
    const dateLike = /^\d{4}[-/.年]\d{1,2}([-/.月]\d{1,2})?/.test(n) || /^\d{1,2}[-/.月]\d{1,2}/.test(n);
    return dateLike || n.length > 4;
  }).length;
  return dateOrLong > sample.length / 2;
}

/** 每组集数：长名 40、序列号 50。 */
export function epGroupSize(eps: { name?: string }[]): number {
  return isLongEpName(eps) ? 40 : 50;
}

/**
 * 第12条(v1.0.11)：从网盘源的长文件名里提取「短集号标签」，避免选集被撑成竖长条。
 * 盘搜/玩偶/多多等 JS 源把整段文件名当集名（如 S01E01.2160p.WEB-DL.DDP2.0.mkv），
 * 直接渲染会挤成竖条。这里优先抽 E 集号 / 第N集 / 纯数字，抽不到再截断成短标签。
 * @param name 原始集名
 * @param fallback 序号（1-based），用于实在抽不到时显示「第N集」
 */
export function epLabel(name: string | undefined, fallback: number): string {
  const n = (name || '').trim();
  if (!n) return String(fallback);
  // S01E02 / E02 / EP02（跳过季号 S01，取 E 后面的集号）
  let m = n.match(/(?:^|[^a-z])e(?:p)?\s*(\d{1,4})(?!\d)/i);
  if (m) return String(parseInt(m[1], 10));
  // 第3集 / 第03集
  m = n.match(/第\s*(\d{1,4})\s*集/);
  if (m) return String(parseInt(m[1], 10));
  // 文件名很长的纯数字开头（如 "01.xxx"）
  m = n.match(/^(\d{1,4})(?:\D|$)/);
  if (m && n.length > 6) return String(parseInt(m[1], 10));
  // 短名（≤4）直接用
  if (n.length <= 4) return n;
  // 实在抽不到：截断前 6 字符，至少不是竖长条
  return n.slice(0, 6);
}

