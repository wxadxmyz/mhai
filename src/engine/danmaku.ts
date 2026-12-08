// ============================================================================
// 弹幕抓取模块（幕海 v4.5.8 · 稳妥版）
// 放置路径：src/engine/danmaku.ts
//
// 作用：按影片片名搜索 B 站视频，取回对应的弹幕 XML，解析成 string[]，
//       供播放器渲染层（detail.danmaku）直接飘屏。
//
// 数据来源链路：
//   片名 → api.bilibili.com/x/web-interface/search/type 拿 bvid
//        → api.bilibili.com/x/web-interface/view 拿 cid
//        → comment.bilibili.com/{cid}.xml 拿弹幕（<d>...</d> 节点）
//
// V4.5.8 稳妥版改动：所有请求优先走 Rust 后端代理 invoke('fetchmedia', {url, headers})，
// 绕开 Android WebView 的 CORS 与自定义头限制（B站搜索必须带 Referer + Cookie，
// 裸 fetch 在 WebView 里既跨域又无法可靠带自定义头）。非 Tauri 环境（开发/测试）降级原生 fetch。
// ============================================================================

import { invoke } from '@tauri-apps/api/core';
import { markMedia } from '@/lib/mediaProbe';

/** 弹幕源配置（从 all-sources.json 的特殊条目解析而来） */
export interface DanmakuConfig {
  /** 是否启用全局自动弹幕 */
  enabled: boolean;
  /** 弹幕接口提供方：当前支持 'bilibili'，预留扩展 */
  provider: 'bilibili';
  /** 每条影片最多取多少条弹幕（B站 XML 通常 1000 条上限），默认 300 */
  maxCount?: number;
  /** 搜索结果标题与片名的最低相似度阈值 0~1，低于则跳过，默认 0.3 */
  minSimilarity?: number;
  /** 弹幕缓存时长（小时），默认 24 */
  cacheHours?: number;
}

const BILI_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// ---------- 配置读写（由 all-sources.json 顶层 danmaku 字段写入） ----------
const DM_KEY = 'mps_danmaku_config';

export function setDanmakuConfig(cfg: DanmakuConfig) {
  try {
    localStorage.setItem(DM_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

export function getDanmakuConfig(): DanmakuConfig {
  try {
    const raw = localStorage.getItem(DM_KEY);
    return raw ? { ...DEFAULT_DANMAKU_CONFIG, ...(JSON.parse(raw) as DanmakuConfig) } : { ...DEFAULT_DANMAKU_CONFIG };
  } catch {
    return { ...DEFAULT_DANMAKU_CONFIG };
  }
}

/**
 * 默认弹幕配置（重写版）：不依赖任何影视源 / all-sources.json。
 * 老实现仅从 all-sources.json 的 danmaku 字段写入配置，新仓库不内置任何源，
 * 导致 getDanmakuConfig() 永远为 null、弹幕永不拉取——这是「视频里根本没弹幕」的根因。
 * 重写后默认启用，用户可在设置里关闭。
 */
export const DEFAULT_DANMAKU_CONFIG: DanmakuConfig = {
  enabled: true,
  provider: 'bilibili',
  maxCount: 300,
  minSimilarity: 0.2,
  cacheHours: 24,
};

/** 生成一个随机 buvid3（B站搜索接口风控需要带 cookie，否则 412） */
function randomBuvid(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s + 'infoc';
}

/** 简单标题清洗：去 HTML 标签、去集数/花絮后缀噪音，用于相似度比较 */
function cleanTitle(t: string): string {
  return String(t || '')
    .replace(/<[^>]*>/g, '')
    .replace(/【[^】]*】|\[[^\]]*\]/g, '')
    .replace(/(第?\d+集?|全集|正片|预告|花絮|解说|混剪|影视|电视剧|动漫|完整版)/g, '')
    .replace(/[\s\-—_:：·,.，。!！?？]/g, '')
    .toLowerCase()
    .trim();
}

/** 计算两个字符串的简单包含相似度（0~1） */
function similarity(a: string, b: string): number {
  const x = cleanTitle(a);
  const y = cleanTitle(b);
  if (!x || !y) return 0;
  // v1.0.17 C9-①：清洗后过短的标题（如 "on"、"1"）是噪声，不参与匹配。
  //   旧逻辑逐字命中率会把 2 字英文噪声算成满分，导致搜「仙逆」命中无关视频 → 弹幕内容对不上。
  if (x.length < 2 || y.length < 2) return 0;
  if (x === y) return 1;
  // v1.0.18 第7条：包含匹配优先，且【短片名被完整包含】视为高相似。
  //   旧版 `shorter.length/longer.length` 对「仙逆」vs「仙逆171集王林…」只给 0.09，
  //   低于阈值 0.2 → 所有合法结果被过滤 → 弹幕为空/极少，这是弹幕不对的真正根因。
  const shorter = x.length <= y.length ? x : y;
  const longer = x.length > y.length ? x : y;
  if (longer.includes(shorter)) {
    // 短片名被完整包含：≤4字的【中文】短串（如"仙逆""庆余年"）给高分，避免长标题稀释。
    // 纯英文短串（如"on"）不给高分——防止命中含 o/n 的杂乱标题（V1.0.17 的噪声问题）。
    const hasCJK = /[\u4e00-\u9fa5]/.test(shorter);
    if (hasCJK && shorter.length <= 4) return 0.9;
    return shorter.length / longer.length;
  }
  // 逐字命中率要求短串至少有 60% 的字命中（防 "on" 之类噪声误命中）。
  let hit = 0;
  for (const ch of shorter) if (longer.includes(ch)) hit++;
  const ratio = hit / shorter.length;
  if (ratio < 0.6) return 0;
  return (hit / Math.max(shorter.length, longer.length)) * ratio;
}

// ---------- 内存缓存（避免同一片名反复请求触发 B站风控） ----------
const dmCache = new Map<string, { ts: number; items: string[] }>();
const DM_CACHE_KEY = 'mps_danmaku_cache';

function cacheGet(key: string, hours: number): string[] | null {
  const v = dmCache.get(key);
  if (v && Date.now() - v.ts <= hours * 3600 * 1000) return v.items;
  // 内存未命中 → 读 localStorage 持久化缓存（重写：重启 App 后仍可用，避免每次都打 B站接口触发风控）
  try {
    const raw = localStorage.getItem(DM_CACHE_KEY);
    if (raw) {
      const all = JSON.parse(raw) as Record<string, { ts: number; items: string[] }>;
      const hit = all[key];
      if (hit && Date.now() - hit.ts <= hours * 3600 * 1000) {
        dmCache.set(key, hit);
        return hit.items;
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}
function cacheSet(key: string, items: string[], hours: number) {
  const v = { ts: Date.now(), items };
  dmCache.set(key, v);
  try {
    const raw = localStorage.getItem(DM_CACHE_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, { ts: number; items: string[] }>) : {};
    all[key] = v;
    // 只保留最近 60 部，避免 localStorage 膨胀
    const keys = Object.keys(all)
      .sort((a, b) => all[b].ts - all[a].ts)
      .slice(0, 60);
    const trimmed: typeof all = {};
    keys.forEach((k) => (trimmed[k] = all[k]));
    localStorage.setItem(DM_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    /* ignore */
  }
}

/** 把后端 fetchmedia 返回的 base64（{data,url} JSON 或纯字符串）解成 UTF-8 文本 */
function decodeFetchmediaResult(r: unknown): string {
  let b64 = '';
  if (typeof r === 'string') {
    const s = r.trim();
    if (s.startsWith('{')) {
      try {
        b64 = String((JSON.parse(s) as any)?.data ?? '');
      } catch {
        return '';
      }
    } else {
      b64 = s;
    }
  } else {
    b64 = String((r as any)?.data ?? '');
  }
  if (!b64) return '';
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

/**
 * 带超时的文本请求（稳妥版：优先后端 fetchmedia 代理绕开 WebView CORS + 支持自定义头，
 * 非 Tauri 环境降级原生 fetch）。
 */
async function fetchText(url: string, headers: Record<string, string>, timeout = 12000): Promise<string> {
  // V4.5.10 #弹幕：优先走后端专用 fetchtext——它禁用 reqwest 自动解压、手动解 B站 raw deflate。
  // （旧 fetchmedia 走 reqwest ZlibDecoder 解不开 raw deflate，弹幕一直为空）
  try {
    const text = await Promise.race([
      invoke<string>('fetchtext', { url, headers }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('proxy timeout')), timeout)),
    ]);
    if (text) return text;
  } catch {
    /* fetchtext 不可用（旧版后端）→ 继续降级 */
  }
  // 兜底：旧版 fetchmedia 代理（真机 WebView 裸 fetch 会踩跨域，且 B站需自定义头）
  try {
    const r = await Promise.race([
      invoke<unknown>('fetchmedia', { url, headers, body: null }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('proxy timeout')), timeout)),
    ]);
    const text = decodeFetchmediaResult(r);
    if (text) return text;
  } catch {
    /* 代理失败 → 降级原生 fetch（开发/浏览器环境） */
  }
  // 降级：原生 fetch（仅非 Tauri / 代理不可用时走到）
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 按片名抓取 B 站弹幕。
 * @param title 影片片名
 * @param cfg 弹幕配置
 * @returns 弹幕文本数组；失败返回空数组（静默降级，不影响播放）
 */
export async function fetchDanmaku(title: string, cfg: DanmakuConfig = getDanmakuConfig()): Promise<string[]> {
  // v1.0.16 A8：弹幕全链路诊断——开发者调试面板可见每一步卡点。
  const diag = (tag: string, text: string) => markMedia('info', '弹幕·' + tag, text);
  if (!cfg?.enabled || !title) {
    diag('未启用', `enabled=${cfg?.enabled} title=${title || '(空)'}`);
    return [];
  }
  const maxCount = cfg.maxCount ?? 300;
  const minSim = cfg.minSimilarity ?? 0.2;
  const cacheHours = cfg.cacheHours ?? 24;

  const cached = cacheGet(title, cacheHours);
  if (cached) {
    diag('命中缓存', `「${title}」 ${cached.length} 条`);
    return cached;
  }
  diag('开始拉取', `「${title}」 minSim=${minSim} maxCount=${maxCount}`);

  try {
    // 1) 搜索视频（B站风控：需 Referer + buvid3 cookie）
    const kw = encodeURIComponent(title);
    const searchUrl =
      `https://api.bilibili.com/x/web-interface/search/type` + `?search_type=video&keyword=${kw}&page=1`;
    const searchHeaders: Record<string, string> = {
      'User-Agent': BILI_UA,
      Referer: 'https://search.bilibili.com/',
      Cookie: `buvid3=${randomBuvid()}`,
    };
    const searchText = await fetchText(searchUrl, searchHeaders);
    if (!searchText) {
      diag('搜索空', `fetchtext 返回空串（接口被拦/超时）· ${searchUrl}`);
      return [];
    }
    diag('搜索响应', `收到 ${searchText.length} 字节 · 前80字=${searchText.slice(0, 80)}`);
    let searchJson: any;
    try {
      searchJson = JSON.parse(searchText);
    } catch (e) {
      diag('解析失败', `搜索响应非 JSON：${String(e)} · 前120字=${searchText.slice(0, 120)}`);
      return [];
    }
    const code = searchJson?.code;
    const results: any[] = searchJson?.data?.result ?? [];
    diag('搜索结果', `code=${code} results=${results.length}（code=-412 即B站风控）`);
    if (!results.length) return [];

    // v1.0.18 第7条：多视频聚合弹幕（根治「只有二十几条且不对」）。
    //   旧版只取相似度最高的 1 个视频——该视频弹幕库常常是空的（实测仙逆首个结果 cid 只有空容器），
    //   于是只剩二十几条。现在取相似度达标的前 N 个视频，逐个取弹幕并合并去重，凑够 maxCount。
    // 2) 按相似度排序，收集达标的候选（最多 5 个）
    const scored = results
      .map((r) => ({ r, score: similarity(title, r.title ?? '') }))
      .filter((x) => x.score >= minSim && x.r?.bvid)
      .sort((a, b) => b.score - a.score);
    const MAX_VIDEOS = 5;
    const picked = scored.slice(0, MAX_VIDEOS);
    diag('相似度', `达标视频=${picked.length} 最高分=${picked[0]?.score.toFixed(3) ?? 0} 首条=${picked[0]?.r?.title ?? '(无)'}`.slice(0, 180));
    if (!picked.length) return [];

    // 解析单个 <d> 节点的工具
    const parseXml = (xml: string): string[] => {
      const matches = xml.match(/<d\s+p=["'][^"']*["']\s*>\s*([^<]*?)\s*<\/d>/g)
        ?? xml.match(/<d\s+p=[^>]*>\s*([^<]*?)\s*<\/d>/g)
        ?? [];
      return matches
        .map((m) => {
          const inner = m.replace(/^<d\s+p=["'][^"']*["']\s*>/, '').replace(/<\/d>$/, '');
          return inner
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .trim();
        })
        .filter(Boolean);
    };

    // 3) 逐个视频：bvid → cid → 弹幕 XML → 解析，合并去重
    const merged: string[] = [];
    const seen = new Set<string>();
    let usedVideos = 0;
    for (const { r } of picked) {
      if (merged.length >= maxCount) break;
      const bvid = r.bvid;
      try {
        const viewText = await fetchText(
          `https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`,
          {
            'User-Agent': BILI_UA,
            Referer: 'https://www.bilibili.com/',
            Cookie: `buvid3=${randomBuvid()}`,
          },
        );
        if (!viewText) continue;
        const cid = JSON.parse(viewText)?.data?.cid;
        if (!cid) continue;
        const xml = await fetchText(`https://comment.bilibili.com/${cid}.xml`, {
          'User-Agent': BILI_UA,
          Referer: 'https://www.bilibili.com/',
        });
        if (!xml) continue;
        const got = parseXml(xml);
        if (!got.length) continue;
        usedVideos++;
        for (const t of got) {
          if (seen.has(t)) continue;
          seen.add(t);
          merged.push(t);
          if (merged.length >= maxCount) break;
        }
        diag('聚合', `视频${usedVideos} cid=${cid} +${got.length} 条，累计 ${merged.length}`);
      } catch {
        /* 单个视频失败不影响其他视频 */
      }
    }
    diag('完成', `「${title}」 聚合 ${usedVideos} 个视频 → ${merged.length} 条弹幕${merged.length ? '（已缓存）' : '（0条）'}`);
    if (merged.length) cacheSet(title, merged, cacheHours);
    return merged;
  } catch (e) {
    // 网络失败 / 风控 / 解析失败：静默降级，绝不影响播放
    diag('异常', `「${title}」 ${String(e)}`);
    return [];
  }
}
