// 手机端公共工具：远程图片加载（走 Rust fetchimage 代理，避免跨域/防盗链）。
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { gradientFor } from '@/lib/cover';

/** 加载远程封面为 dataURL；失败返回 null（调用方用渐变兜底）。 */
export function useRemoteImg(url?: string): string | null {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setImg(null);
    if (!url) return;
    invoke<string>('fetchimage', { url })
      .then((d) => alive && d && setImg(d))
      .catch(() => {});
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
