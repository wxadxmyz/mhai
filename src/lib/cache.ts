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

/** 真实清除缓存（不动影视源/历史等配置，那属于"重置 APP"范畴）。 */
export function clearCacheData(): void {
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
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
