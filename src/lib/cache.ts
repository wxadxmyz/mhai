// 缓存工具（手机版设置页用）：真实统计 + 真实清除。
// 对齐老仓库 SettingsPage.clearCache 的「前端清」策略——
// 原生 clear_webview_cache 在部分 ROM 上 clear_all_browsing_data 会让 App 被系统回收
// （表现为"清完回到桌面"），且新仓库里它已是 no-op，所以这里全部在前端完成。
import { clearProxiedCache, proxiedCacheBytes } from '@/shared/components/ProxiedImg';

/** 统计当前可被清掉的缓存字节数：localStorage + sessionStorage + 图片缓存。 */
export function calcCacheSize(): number {
  let bytes = 0;
  try {
    for (const k in localStorage) bytes += (localStorage[k]?.length || 0) + k.length;
  } catch {
    /* ignore */
  }
  try {
    for (const k in sessionStorage) bytes += (sessionStorage[k]?.length || 0) + k.length;
  } catch {
    /* ignore */
  }
  try {
    bytes += proxiedCacheBytes();
  } catch {
    /* ignore */
  }
  return bytes;
}

/**  humane 格式化：0M / 12.3M / 1.05G */
export function fmtCache(b: number): string {
  if (!b) return '0M';
  const m = b / 1024 / 1024;
  if (m >= 1024) return (m / 1024).toFixed(2) + 'G';
  return Math.round(m * 10) / 10 + 'M';
}

/**
 * 真实清除缓存（不动影视源/历史等配置，那属于"重置 APP"范畴）。
 * v1.0.12 第9条：原来用 localStorage.clear() 一锅端，会把源（mps_sources_*）和
 * 播放/主题设置一起清掉——这正是"清缓存后源全没"的根因。改为白名单保留配置类键，
 * 只清真正的临时缓存。源另有原生持久化兜底，双保险。
 */
const KEEP_PREFIXES = ['mps_sources_', 'rf_', 'mhai_'];
const KEEP_KEYS = new Set(['mps_sources_video']);

function clearLocalExceptKeep(): void {
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (KEEP_KEYS.has(k) || KEEP_PREFIXES.some((p) => k.startsWith(p))) continue;
      doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
}

export function clearCacheData(): void {
  clearLocalExceptKeep();
  try {
    clearProxiedCache();
  } catch {
    /* ignore */
  }
  try {
    indexedDB.databases?.().then((dbs) => dbs.forEach((d) => d.name && indexedDB.deleteDatabase(d.name)));
  } catch {
    /* ignore */
  }
}
