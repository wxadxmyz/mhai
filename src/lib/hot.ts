// A12：首页「豆瓣热门」数据层 —— 从订阅仓库拉取 hot.json，本地缓存 + 静默刷新。
//   hot.json 由仓库脚本（scripts/gen_hot.py 豆瓣版 / 手工策展）生成，每天刷新 Banner、15 天刷新四板块。
//   这里只负责「拉 + 缓存」，渲染在 Home.tsx。拉取失败不影响原聚合首页（Home.tsx 兜底仍显示源站内容）。

export interface HotItem {
  id: string;
  name: string;
  type?: string; // tv / movie / variety / anime
  year?: string;
  rating?: number;
  area?: string; // 内地 / 港澳 / 海外 …
  pic?: string; // 海报；空字符串时前端用渐变占位块
  desc?: string; // Banner 简介
}

export interface HotData {
  updated: string;
  refresh?: { banner?: string; categories?: string };
  note?: string;
  banner: HotItem[];
  categories: {
    tv: HotItem[];
    movie: HotItem[];
    variety: HotItem[];
    anime: HotItem[];
  };
}

// 首页热门数据源：优先走 Cloudflare Worker（自有域名 wu2000.top，边缘节点稳定可达，
// 且由 cron 每天定时重新爬取豆瓣，数据自动更新）。
// 备链为 gitee raw（Worker 不可用时兜底）。两者均可在设置里改 hotUrl 覆盖。
export const DEFAULT_HOT_URL = 'https://wu2000.top/hot.json';
export const FALLBACK_HOT_URL = 'https://gitee.com/xmyzjxn/muhai-vod/raw/master/hot.json';

const CACHE_KEY = 'muhai_hot_cache';
const TTL = 12 * 60 * 60 * 1000; // 12h：本地缓存有效期，期间不重复联网；过期后启动静默刷新

// 第5条(v1.0.10)：判断一份 hot 数据是否"板块残缺"——豆瓣挂掉时只有 movie 有数据，
// tv/variety/anime 全空。识别出来后丢弃旧缓存、立即联网拉新的四板块（TMDB）。
function isHotDataComplete(data: HotData | null | undefined): boolean {
  if (!data?.categories) return false;
  const filled = ['tv', 'movie', 'variety', 'anime'].filter(
    (k) => (data.categories as Record<string, unknown[]>)[k]?.length,
  );
  return filled.length >= 3;
}

function cacheRead(): HotData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj?.data && Date.now() - obj.ts < TTL && isHotDataComplete(obj.data)) return obj.data as HotData;
  } catch {
    /* ignore */
  }
  return null;
}

// 内置首帧兜底数据：首次安装无任何缓存时也能立即渲染卡片，杜绝"进软件一片空白、
// 反应好久才出卡片"（P68）。后台 fetchHot 成功后会被真实数据替换。
const BUILTIN_HOT: HotData = {
  updated: 'builtin',
  banner: [],
  categories: {
    tv: [
      { id: 'bt-tv-1', name: '庆余年', rating: 7.9 },
      { id: 'bt-tv-2', name: '漫长的季节', rating: 9.4 },
      { id: 'bt-tv-3', name: '狂飙', rating: 8.5 },
      { id: 'bt-tv-4', name: '琅琊榜', rating: 9.2 },
      { id: 'bt-tv-5', name: '甄嬛传', rating: 9.1 },
      { id: 'bt-tv-6', name: '人民的名义', rating: 8.3 },
    ],
    movie: [
      { id: 'bt-mv-1', name: '流浪地球', rating: 8.4 },
      { id: 'bt-mv-2', name: '满江红', rating: 7.4 },
      { id: 'bt-mv-3', name: '长安三万里', rating: 8.3 },
      { id: 'bt-mv-4', name: '封神第一部', rating: 7.8 },
      { id: 'bt-mv-5', name: '孤注一掷', rating: 7.3 },
      { id: 'bt-mv-6', name: '热烈', rating: 7.2 },
    ],
    variety: [
      { id: 'bt-va-1', name: '奔跑吧', rating: 7.0 },
      { id: 'bt-va-2', name: '极限挑战', rating: 8.2 },
      { id: 'bt-va-3', name: '你好星期六', rating: 7.1 },
      { id: 'bt-va-4', name: '王牌对王牌', rating: 7.5 },
      { id: 'bt-va-5', name: '舌尖上的中国', rating: 9.3 },
      { id: 'bt-va-6', name: '航拍中国', rating: 9.1 },
    ],
    anime: [
      { id: 'bt-an-1', name: '斗破苍穹', rating: 7.6 },
      { id: 'bt-an-2', name: '凡人修仙传', rating: 8.7 },
      { id: 'bt-an-3', name: '画江湖之不良人', rating: 8.5 },
      { id: 'bt-an-4', name: '一人之下', rating: 8.8 },
      { id: 'bt-an-5', name: '狐妖小红娘', rating: 8.1 },
      { id: 'bt-an-6', name: '完美世界', rating: 7.9 },
    ],
  },
};

// V3.6.6 B3：读「过期缓存」——忽略 TTL，只要有历史数据就返回。
// 配合 stale-while-revalidate：首帧先用旧数据渲染（不白屏），后台再静默刷新。
// 无任何缓存时返回内置兜底数据（P68：首帧立即有卡片，不空白）。
export function cacheReadStale(): HotData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return BUILTIN_HOT;
    const obj = JSON.parse(raw);
    if (obj?.data) return obj.data as HotData;
  } catch {
    /* ignore */
  }
  return BUILTIN_HOT;
}

function cacheWrite(data: HotData) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    /* ignore */
  }
}

// V3.6.6 B2：单链拉取（带超时）。抽出便于主备链并行竞速。
// 超时 8s → 4s：主链「慢但不失败」时不再白等满 8 秒才轮到备链。
function fetchOne(url: string, timeoutMs = 4000): Promise<HotData> {
  return new Promise<HotData>((resolve, reject) => {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
    fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((data: HotData) => {
        if (!data?.categories) throw new Error('bad payload');
        // 第5条(v1.0.10)：主备链竞速时，拒绝"只剩电影"的残缺数据（豆瓣/旧 gitee 快照），
        // 保证竞速胜出的一定是完整的四板块（TMDB 主链），不再让残数据覆盖好数据。
        if (!isHotDataComplete(data)) throw new Error('incomplete categories');
        resolve(data);
      })
      .catch(reject)
      .finally(() => window.clearTimeout(timer));
  });
}

// V3.6.6 B2：主备链并行竞速——两条同时发，谁先成功用谁（慢的那条自然被忽略）。
// 最坏耗时由「8s + 8s 串行 ≈ 16s」降到「≈ 4s（单链超时）」。
// Promise.any 在 Android WebView(Chrome 85+)/现代浏览器可用；不支持时回退手写竞速。
function anyOf<T>(ps: Promise<T>[]): Promise<T> {
  const P: any = Promise;
  if (typeof P.any === 'function') return P.any(ps);
  return new Promise<T>((resolve, reject) => {
    let failed = 0;
    for (const p of ps) {
      p.then(resolve).catch(() => {
        if (++failed === ps.length) reject(new Error('all failed'));
      });
    }
  });
}

/** 拉取首页推荐数据。force=true 跳过本地缓存直接联网。失败返回 null（调用方兜底用聚合首页）。 */
export async function fetchHot(force = false): Promise<HotData | null> {
  if (!force) {
    const cached = cacheRead();
    if (cached) return cached; // TTL 内：直接用，不联网
  }
  try {
    // 主备链并行竞速；任一条成功即返回。默认链与备链都不可用时才落到下面的兜底。
    const data = await anyOf([fetchOne(DEFAULT_HOT_URL), fetchOne(FALLBACK_HOT_URL)]);
    cacheWrite(data);
    return data;
  } catch {
    // 两条都失败 → 回退到任何已有缓存（含过期），保证有内容可显示
    return cacheRead() ?? cacheReadStale();
  }
}

/** 归一化剧名，用于跨数据源同名匹配（去空格、转小写、去括号与年份后缀）。 */
export function normalizeTitle(t?: string | null): string {
  if (!t) return '';
  return t
    .replace(/\s+/g, '')
    .replace(/[（(][^()]*[)）]/g, '') // 去括号及内容，如 (2024) / （国语）
    .replace(/\b(?:19|20)\d{2}\b/g, '') // 去 4 位年份
    .trim()
    .toLowerCase();
}

let _doubanMap: Map<string, string> | null = null;

/**
 * V3.3.8 Bug 4：从首页热榜（豆瓣封面）构建「归一化剧名 → 豆瓣封面URL」映射。
 * 豆瓣图床（img*.doubanio.com）在用户手机可达，作为单源 / 图床不通时的兜底图源。
 * 用本地缓存，未拉过热榜时返回空映射（调用方应异步 refreshDoubanCoverMap 补全）。
 */
export function getDoubanCoverMap(): Map<string, string> {
  const data = cacheRead();
  if (!data) {
    _doubanMap = null;
    return new Map();
  } // 缓存空 → 返回空，待 refresh 后重建
  if (_doubanMap) return _doubanMap;
  const map = new Map<string, string>();
  const items: HotItem[] = [
    ...(data.banner ?? []),
    ...(data.categories?.tv ?? []),
    ...(data.categories?.movie ?? []),
    ...(data.categories?.variety ?? []),
    ...(data.categories?.anime ?? []),
  ];
  for (const it of items) {
    if (it?.pic && it.name) {
      const k = normalizeTitle(it.name);
      if (k && !map.has(k)) map.set(k, it.pic);
    }
  }
  _doubanMap = map;
  return map;
}

/** 异步刷新豆瓣封面映射（热榜缓存为空时补全一次），返回新映射。 */
export async function refreshDoubanCoverMap(): Promise<Map<string, string>> {
  await fetchHot(false); // 主链/备链失败时回退到任何已有缓存，不会抛错
  _doubanMap = null;
  return getDoubanCoverMap();
}
