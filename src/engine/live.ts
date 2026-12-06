// 直播解析引擎：把 tvbox 配置 lives[] 里的「订阅地址」展开成可直接播放的真实频道。
//
// 背景（用户实测 all-live.json 看不了的根因）：
//   用户添加的 all-live.json 是 tvbox 配置，其 lives[] 里每条 url 都是 .m3u 订阅文件
//   （iptv.m3u / huyayqk.m3u / tv.m3u …），不是 m3u8 流。旧代码只把 lives[] 原样返回，
//   三端播放器直接把订阅地址塞给 hls.js → 拿到的是文本列表不是媒体 → 黑屏。
//   老仓库 features/live/Live.tsx 里有 parseM3U 展开层，三端 1:1 重写时丢失。
//
// 本模块统一提供：订阅文本抓取（后端代理跟随 302）→ m3u/txt 解析 → 相对路径/自定义头
// 归一化 → 同名换源聚合。三端 UI 只需调用 aggregateLivesExpanded 即可拿到真实频道。
import { invoke } from '@tauri-apps/api/core';
import type { LiveChannelSource } from '@/engine/types';

// ─────────────────────────────────────────────────────────────
// 订阅文本抓取：优先后端代理（Gitee raw 302 → 签名 CDN，浏览器裸 fetch 会被 CORS 拦），
// 非 Tauri 环境降级原生 fetch。带超时，避免单条坏源拖垮整个列表。
// ─────────────────────────────────────────────────────────────
/**
 * v1.0.15 第2条：统一的错误序列化。
 * Tauri 把 Rust 的 Err(String) 当 rejection 抛给前端时，e 本身是字符串（没有 .message）；
 * 直接读 e?.message 会拿到 undefined → 诊断只剩兜底文案「订阅加载失败」。
 * 这里把字符串 / Error / 任意对象都转成可读文案，保证真实失败原因能透到诊断区。
 */
export function errText(e: any): string {
  if (e == null) return '';
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message || String(e);
  if (typeof e?.message === 'string' && e.message) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

async function fetchLiveText(url: string, headers?: Record<string, string>): Promise<string> {
  let lastErr: any;
  try {
    // fetchtext 复用后端 RAW_CLIENT：默认跟随重定向 + 手动解 gzip/raw-deflate，
    // 正好覆盖 Gitee raw→签名 CDN 的 302 与部分订阅的压缩响应。
    const text = await Promise.race([
      invoke<string>('fetchtext', { url, headers: headers ?? null }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('代理超时')), 15000)),
    ]);
    if (text) return text;
    // v1.0.15 第2条：后端返回空串也视为失败，带上订阅地址，别静默走降级。
    lastErr = new Error('后端抓取返回空内容');
  } catch (e) {
    lastErr = e;
  }
  try {
    const res = await fetch(url, { redirect: 'follow', headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (e) {
    // v1.0.15 第2条：把订阅地址和两端错误都带出去，让诊断能区分「手机网络到不了」还是「App 代理失败」。
    const detail = errText(lastErr ?? e);
    throw new Error(`抓取订阅失败（${url.slice(0, 100)}）：${detail}`);
  }
}

/**
 * v1.0.13 第6条：直播订阅源健康探测。
 * 抓取订阅地址文本并解析，能拿到至少一条频道视为正常。
 * 用于源管理「添加时检测」——lives-direct 没有 createSource 工厂分支，
 * 必须走这条专用通道，否则会被当未知类型误判为异常。
 */
export async function probeLiveSubscription(url: string): Promise<boolean> {
  if (!url) return false;
  try {
    const text = await fetchLiveText(url);
    if (!text || !text.trim()) return false;
    // 纯 m3u8 单流或 m3u/txt 订阅列表：能解析出至少一条即算正常。
    if (parseLiveText(text, url).length > 0) return true;
    return isDirectPlayableUrl(url);
  } catch {
    return false;
  }
}

/** 判断 url 是否为「可直接播放的媒体流」（而非需要展开的 m3u/txt 订阅列表）。 */
export function isDirectPlayableUrl(url: string): boolean {
  const u = (url || '').split('?')[0].toLowerCase();
  // .m3u8 是 HLS 播放列表（可直接播）；.m3u/.txt 是频道订阅列表（需展开）。
  if (/\.m3u8$/.test(u)) return true;
  if (/\.(mp4|flv|mkv|avi|ts|webm|mov)$/.test(u)) return true;
  // 无扩展名但路径含 live.m3u8 / index.m3u8 等片段
  if (/\.m3u8/i.test(url)) return true;
  return false;
}

/** 把相对地址解析为绝对地址（订阅里的 ts/m3u8 常写相对路径）。 */
function absolutize(ref: string, base: string): string {
  if (/^https?:\/\//i.test(ref) || /^[a-z]+:\/\//i.test(ref)) return ref;
  try {
    return new URL(ref, base).toString();
  } catch {
    return ref;
  }
}

/** 从 #EXTINF 属性里提取频道自定义头（影视仓 M3U 常见写法）。 */
function headersFromExtinf(line: string): Record<string, string> | undefined {
  const ua =
    line.match(/http-user-agent="([^"]*)"/i) || line.match(/user-agent="([^"]*)"/i) || line.match(/ua="([^"]*)"/i);
  const rf =
    line.match(/http-referer="([^"]*)"/i) || line.match(/http-referrer="([^"]*)"/i) || line.match(/referer="([^"]*)"/i);
  const og = line.match(/http-origin="([^"]*)"/i) || line.match(/origin="([^"]*)"/i);
  const h: Record<string, string> = {};
  if (ua) h['User-Agent'] = ua[1];
  if (rf) h['Referer'] = rf[1];
  if (og) h['Origin'] = og[1];
  return Object.keys(h).length ? h : undefined;
}

/**
 * 解析 m3u / txt 订阅文本为真实频道列表。
 * 支持 #EXTINF 的 tvg-logo / group-title / 自定义头，相对路径，同名频道换源聚合。
 */
export function parseLiveText(text: string, baseUrl: string): LiveChannelSource[] {
  const lines = String(text || '').split(/\r?\n/);
  const raw: LiveChannelSource[] = [];
  let name = '';
  let logo = '';
  let group = '';
  let curHeaders: Record<string, string> | undefined;

  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (!t) continue;
    if (t.startsWith('#EXTINF')) {
      const lm = t.match(/tvg-logo="([^"]*)"/i) || t.match(/tvg-logo=([^\s,]+)/i);
      logo = lm ? lm[1] : '';
      const gm = t.match(/group-title="([^"]*)"/i);
      group = gm ? gm[1] : '';
      const idx = t.lastIndexOf(',');
      name = idx >= 0 ? t.slice(idx + 1).trim() : '';
      curHeaders = headersFromExtinf(t);
      continue;
    }
    if (t.startsWith('#')) continue; // #EXTM3U / #EXT-X-* 等标签跳过

    // URL 行：绝对地址，或「频道名,地址」格式，或相对路径
    let url = '';
    let lineName = name;
    if (/^[a-z]+:\/\//i.test(t)) {
      url = t;
    } else {
      const m = t.match(/,\s*([a-z]+:\/\/\S+)\s*$/i);
      if (m) {
        url = m[1];
        if (!name) lineName = t.slice(0, t.lastIndexOf(',')).trim();
      } else if (/\.(m3u8|ts|mp4|flv)(\?|$)/i.test(t) || /^\//.test(t)) {
        url = t; // 相对路径，下面 absolutize
      }
    }
    if (!url) continue;
    url = absolutize(url, baseUrl);
    raw.push({
      name: lineName || url,
      url,
      group: group || undefined,
      logo: logo || undefined,
      headers: curHeaders,
    });
    name = '';
    logo = '';
    group = '';
    curHeaders = undefined;
  }

  // 同名频道合并为换源列表（url 保持主地址）
  const map = new Map<string, LiveChannelSource>();
  for (const c of raw) {
    const hit = map.get(c.name);
    if (hit) {
      hit.sources = hit.sources ?? [];
      if (!hit.sources.includes(c.url) && hit.url !== c.url) hit.sources.push(c.url);
      if (!hit.logo && c.logo) hit.logo = c.logo;
      if (!hit.group && c.group) hit.group = c.group;
      if (!hit.headers && c.headers) hit.headers = c.headers;
    } else {
      map.set(c.name, { ...c });
    }
  }
  return Array.from(map.values());
}

/**
 * 展开单条订阅：直接可播的流原样返回；.m3u/.txt 订阅则抓取并解析成真实频道。
 * 订阅条目自带的 ua/headers 会继承给展开出的每个频道（虎牙等源要求 okHttp UA）。
 */
export async function expandLiveLine(line: LiveChannelSource): Promise<LiveChannelSource[]> {
  if (isDirectPlayableUrl(line.url)) return [line];
  const inherited: Record<string, string> = { ...(line.headers ?? {}) };
  const extraUa = (line as any).ua;
  if (extraUa && !inherited['User-Agent']) inherited['User-Agent'] = String(extraUa);

  const text = await fetchLiveText(line.url, Object.keys(inherited).length ? inherited : undefined);
  const channels = parseLiveText(text, line.url);
  // v1.0.14 直播诊断：原来静默 return []，展开层看不到失败原因。抛错让
  // aggregateLivesExpanded 的 catch 把「订阅地址 + 抓到多少字节 + 解析 0 频道」记进 errors。
  if (!channels.length) {
    throw new Error(`订阅展开后没有频道（抓到 ${text.length} 字节，地址 ${line.url.slice(0, 120)}）`);
  }
  return channels.map((c) => ({
    ...c,
    group: c.group || line.name,
    lineName: line.name,
    type: line.type,
    playerType: line.playerType,
    headers: { ...inherited, ...(c.headers ?? {}) },
  }));
}

export interface LiveGroup {
  sourceId: string;
  sourceName: string;
  channels: LiveChannelSource[];
}
