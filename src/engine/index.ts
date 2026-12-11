// 引擎入口：工厂 + 跨源搜索聚合 + 源管理器
import { createAlistSource } from '@/engine/adapters/alist';
import { createMockSource } from '@/engine/adapters/mock';
import { createTvboxSource, expandTvboxSpiders, findSubConfigById } from '@/engine/adapters/tvbox';
import { createJsSource } from '@/engine/adapters/js';
import { createNormalSource } from '@/engine/adapters/normal';
import { expandLiveLine, probeLiveSubscription, errText, type LiveGroup } from '@/engine/live';
import { withTimeout } from '@/engine/http';
// V4.5.8 #16：弹幕自动注入包装层依赖
import { fetchDanmaku, getDanmakuConfig } from '@/engine/danmaku';
import { LiveChannelSource, MediaItem, MediaSource, SourceConfig, MediaType } from '@/engine/types';

export * from '@/engine/types';
// 直播解析：订阅 m3u/txt → 真实频道（三端播放器统一入口）。
export { parseLiveText, expandLiveLine, isDirectPlayableUrl, probeLiveSubscription } from '@/engine/live';
export type { LiveGroup } from '@/engine/live';
// 弹幕（重写版）：导出抓取与配置，供播放器 useDanmaku hook 按片名主动拉取。
export { fetchDanmaku, getDanmakuConfig, setDanmakuConfig, DEFAULT_DANMAKU_CONFIG } from '@/engine/danmaku';
export type { DanmakuConfig } from '@/engine/danmaku';

// ===== V3.6.5 源健康记忆（搜索体感 #149）=====
// 用 localStorage 记每个源的「连续失败次数」，让反复验证不可达的死源在后续搜索里
// 拿更短超时甚至直接跳过。
// v1.0.18 第9条：失败计数加时间戳并 30 分钟衰减清零——旧版计数永不衰减，
// 量子这类「临时故障/慢源」失败 3 次后被永久跳过（左侧子站再也不出现 = 用户所说"源没了"）。
// 衰减让临时故障源过半小时自动恢复探活机会；死源仍在单次会话内被快速跳过，不影响秒出。
const HEALTH_KEY = 'muhai_src_health';
const HEALTH_TTL_MS = 30 * 60 * 1000;
type HealthEntry = { count: number; ts: number };
type HealthMap = Record<string, HealthEntry>;

function readHealth(): HealthMap {
  try {
    const raw = JSON.parse(localStorage.getItem(HEALTH_KEY) || '{}') as Record<string, any>;
    const now = Date.now();
    const out: HealthMap = {};
    for (const [id, v] of Object.entries(raw || {})) {
      // 兼容旧格式（纯数字）：视为刚刚失败一次
      const count = typeof v === 'number' ? v : Number(v?.count) || 0;
      const ts = typeof v === 'number' ? now : Number(v?.ts) || 0;
      if (count > 0 && ts && now - ts > HEALTH_TTL_MS) continue; // 过期 → 丢弃（自动恢复）
      if (count > 0) out[id] = { count, ts };
    }
    return out;
  } catch {
    return {};
  }
}
function writeHealth(m: HealthMap) {
  try {
    localStorage.setItem(HEALTH_KEY, JSON.stringify(m));
  } catch {
    /* ignore */
  }
}
/** 取源连续失败次数（0 = 从未失败/已恢复） */
export function getSourceFailCount(id: string): number {
  return readHealth()[id]?.count ?? 0;
}
/** 源搜索成功 → 清零连续失败计数 */
export function markSourceOk(id: string) {
  const m = readHealth();
  if (m[id]) {
    delete m[id];
    writeHealth(m);
  }
}
/** 源搜索失败 → 连续失败计数 +1（盖时间戳用于 TTL 衰减） */
export function markSourceFail(id: string) {
  const m = readHealth();
  const prev = m[id]?.count ?? 0;
  m[id] = { count: prev + 1, ts: Date.now() };
  writeHealth(m);
}

// V4.5.8 #16：原工厂改名为 createSourceRaw，下面包一层弹幕自动注入。
function createSourceRaw(cfg: SourceConfig): MediaSource {
  switch (cfg.type) {
    case 'alist':
      return createAlistSource(cfg);
    case 'tvbox':
      return createTvboxSource(cfg);
    case 'js':
      return createJsSource(cfg);
    case 'csp':
      // 影视仓 csp 源已在 V3.8.3 移除；保留枚举值仅用于历史配置反序列化不报错，
      // 实际加载时显式提示用户删除该源。
      throw new Error('影视仓 csp 源（csp_*）已在 V3.8.3 移除，请删除该源后重试');
    case 'normal':
      return createNormalSource(cfg);
    case 'mock':
      return createMockSource(cfg);
    case 'lives-direct':
      // v1.0.13 第6条：直播源此前没有工厂分支 → 健康检测/搜索都走到 default throw，
      // 直播源被标记"异常"。补上分支，走直播专用源（lives()/test()）。
      return createLivesDirectSource(cfg);
    default:
      throw new Error(`未知源类型: ${(cfg as any).type}`);
  }
}

// V4.5.8 #16：弹幕自动注入包装层。
// createSource 是所有源的唯一工厂入口（搜索/详情/播放都经它），在此包装一次覆盖
// normal/js/tvbox/alist 全部源类型。仅在详情里检测到弹幕配置开启、且详情尚未带弹幕时抓取。
export function createSource(cfg: SourceConfig): MediaSource {
  const src = createSourceRaw(cfg);
  if (!src.getDetail) return src;
  const originalGetDetail = src.getDetail.bind(src);
  return {
    ...src,
    async getDetail(itemId: string): Promise<MediaItem> {
      const detail = await originalGetDetail(itemId);
      try {
        const dmCfg = getDanmakuConfig();
        if (dmCfg?.enabled && detail?.title && !detail.danmaku?.length) {
          const items = await fetchDanmaku(detail.title, dmCfg);
          if (items.length) return { ...detail, danmaku: items };
        }
      } catch {
        /* 弹幕失败不影响详情 */
      }
      return detail;
    },
  };
}

// V3.9.0 #2：按 sourceId 查找源配置，兼容 tvbox 聚合源展开出的子站 ID。
// tvbox 聚合源（如 M3U8+drpy 合在一起的配置）会在搜索/详情阶段把条目标记成
// 子站 ID（形如 `s_xxx::drpy_jyzy`，`::` 前是父级配置 id）。
// 这里优先返回**具体子站配置**（name / api / spider 都对位），让详情/播放精确路由；
// 子站索引未命中时回退父级，保留兜底。
export function findSourceConfig(sources: SourceConfig[], sourceId: string | undefined): SourceConfig | undefined {
  if (!sourceId) return undefined;
  const exact = sources.find((s) => s.id === sourceId);
  if (exact) return exact;
  const sep = sourceId.indexOf('::');
  if (sep > 0) {
    // 优先命中已展开的具体子站（详情/播放路由到该子站，不会广播到其它子站）
    const sub = findSubConfigById(sourceId);
    if (sub) return sub;
    const parentId = sourceId.slice(0, sep);
    return sources.find((s) => s.id === parentId);
  }
  return undefined;
}

// 把 tvbox 配置展开为子站列表（供搜索页左侧源栏等使用）。
// 非 tvbox 源原样返回；limit 用于限制子站数量（首页聚合等场景）。
export async function expandSources(sources: SourceConfig[], opts: { limit?: number } = {}): Promise<SourceConfig[]> {
  // V1.0.21 第10条：直播源不进「全部站点」影视站点列表。此前只按 enabled 过滤，
  // 直播源（usage=live / type=lives-direct）混进来，展开失败还会回退成父源本身 → 冒出 gitee 子站。
  const active = sources
    .filter((s) => s.enabled && s.usage !== 'live' && s.type !== 'lives-direct')
    .sort((a, b) => a.priority - b.priority);
  const out: SourceConfig[] = [];
  for (const s of active) {
    if (s.type === 'tvbox') {
      try {
        const subs = await expandTvboxSpiders(s);
        out.push(...(opts.limit ? subs.slice(0, opts.limit) : subs));
      } catch {
        out.push(s); // 展开失败回退为配置本身
      }
    } else {
      out.push(s);
    }
  }
  return out;
}

// V3.3.4 #11：视频不再跨源去重——同名剧每个源各出一条。旧实现按 `标题|备注` 只保留
// 最早返回源的一条，其余源的同名条目被丢弃（注释写"保留多源备选"但实际没保留），
// 导致左侧子站栏计数为 0、无法换源播放。现在：视频条目全保留；音乐仍按 标题|艺术家
// 去重（多源同一首歌没必要重复出现）。
function dedupe(items: MediaItem[]): MediaItem[] {
  const map = new Map<string, MediaItem>();
  const out: MediaItem[] = [];
  for (const it of items) {
    if (it.mediaType === 'video') {
      out.push(it);
      continue;
    }
    const key = `${it.title}|${it.artist ?? ''}`;
    if (!map.has(key)) {
      map.set(key, it);
      out.push(it);
    }
  }
  return out;
}

// 跨源搜索：并发请求所有启用源，按优先级合并。
// V3.3.1 #5：加 onPartial —— 每完成一个源就把当前已有结果推给调用方，
// 谁快谁先上，不再干等最慢的源（旧实现 Promise.all 全部回来才一次性渲染，
// 只要有一个源慢/死，用户就得对着空白转圈等满超时）。单源超时 30s → 10s。
export async function aggregateSearch(
  sources: SourceConfig[],
  keyword: string,
  opts: {
    timeout?: number;
    page?: number;
    mediaType?: MediaType;
    onPartial?: (items: MediaItem[]) => void;
    onProgress?: (done: number, total: number) => void;
    /**
     * V4.1.7：某一个源刚刚结束（成功 / 失败 / 超时 / 被判死源跳过）时回调。
     * 旧实现只回传「已完成数量 / 总数」，UI 无法知道**具体是哪个源**完成了，
     * 只能一开始就把全部子站铺满左侧；有了它，UI 就能做到「搜完一个、出现一个」。
     */
    onSourceDone?: (info: { sourceId: string; sourceName: string; count: number; error?: string }) => void;
  } = {},
): Promise<{ items: MediaItem[]; errors: { sourceId: string; sourceName: string; message: string }[] }> {
  const active = sources.filter((s) => s.enabled).sort((a, b) => a.priority - b.priority);

  // 按源下标分桶：emit 时按下标（= 优先级）顺序展开，
  // 这样"谁快谁先上"的同时，最终列表顺序不会被响应速度打乱。
  const buckets: MediaItem[][] = active.map(() => []);
  const errors: { sourceId: string; sourceName: string; message: string }[] = [];

  const emit = () => {
    if (!opts.onPartial) return;
    const list = buckets.flat();
    const shown = opts.mediaType ? list.filter((it) => it.mediaType === opts.mediaType) : list;
    opts.onPartial(dedupe(shown));
  };

  // V3.6.5：进度回调——done = 已 settle 的源数；total = 启用源总数
  let settled = 0;
  const total = active.length;
  const progress = () => opts.onProgress?.(settled, total);
  progress();

  await Promise.all(
    active.map(async (s, i) => {
      // V4.1.7：本源的错误信息（成功路径保持 ''，finally 里据此区分「有结果」与「失败」）
      let errMsg = '';
      try {
        // V3.7.0 A2：单源超时上限由 6s 提到 18s。注意这是「上限」不是「等待」——
        // 快源（如 360≈2s）经 onPartial 秒出，慢源最多用到 18s，不会拖慢快源。
        // 配合 A1（drpy 引擎并发）后，7 个串行 drpy 源总耗时 ≤ ~14s，全部能在此窗口内返回。
        // V3.6.5 源健康记忆：连续失败 ≥3 次的死源直接跳过；失败过的源给更短超时，
        // 让死源不再拖满整次搜索。首次/健康的源用默认 18s 超时。
        const fails = getSourceFailCount(s.id);
        let perTimeout = opts.timeout ?? 18000;
        if (fails >= 5) {
          // v1.0.18 第9条：死源门槛 3→5，且计数 30 分钟自动清零（见 readHealth），
          // 避免量子这类慢源/临时故障被永久跳过。
          return; // 跳过死源（settled 由下面的 finally 统一累加，避免重复计数）
        } else if (fails > 0) {
          // v1.0.18 第9条：失败源超时 3s→10s。量子接口本就慢，3s 必 timeout 形成
          // 「失败→更短超时→再失败」死循环；10s 给慢源合理窗口。
          perTimeout = Math.min(perTimeout, 10000);
        }
        // V3.6.5 #2 搜索分页：把 page 透传给 search(keyword, page)（drpy/tvbox 等支持分页的源生效）
        const items = await withTimeout(createSource(s).search(keyword, opts.page ?? 1), perTimeout);
        buckets[i] = items;
        markSourceOk(s.id); // 成功 → 重置连续失败计数
        emit(); // 这个源一回来就先把它的结果显示出去
      } catch (e: any) {
        // V3.7.0 A3：区分「超时」与「真死」。withTimeout 抛 Error('timeout') 表示源只是慢/
        // 被引擎串行排队饿死，不应累计成死源——否则快源修好后，慢源会被永久跳过（旧实现
        // 把超时与 404/域名失败一视同仁 +1，≥3 次即死，正是「搜几次后源越来越少」的根因）。
        // 只有网络错误/404/域名失联等「真死」才计入连续失败。
        const isTimeout = e?.message === 'timeout';
        if (!isTimeout) markSourceFail(s.id);
        errMsg = e?.message ?? '搜索失败';
        errors.push({ sourceId: s.id, sourceName: s.name, message: errMsg });
      } finally {
        settled += 1;
        progress();
        // V4.1.7：上报「这个源结束了」——count 为该源实际带回的条数（0 = 空结果/失败）
        opts.onSourceDone?.({
          sourceId: s.id,
          sourceName: s.name,
          count: buckets[i]?.length ?? 0,
          error: errMsg || undefined,
        });
      }
    }),
  );

  let items = dedupe(buckets.flat());
  if (opts.mediaType) items = items.filter((it) => it.mediaType === opts.mediaType);
  return { items, errors };
}

// 首页聚合：并发拉取所有启用源首页推荐，合并去重。
// v3.2.2：① 放开子站上限（每配置默认取前 50 个子站，仓库仍是 1 个源）；
//         ② 渐进式渲染——每完成一个子站即通过 onPartial 推送，谁快谁先上，不等最慢；
//         ③ 单源超时默认 20s，死/慢源更快放弃，不阻塞整页。
export async function aggregateHome(
  sources: SourceConfig[],
  opts: { timeout?: number; limit?: number; onPartial?: (items: MediaItem[]) => void } = {},
): Promise<{ items: MediaItem[]; errors: { sourceId: string; sourceName: string; message: string }[] }> {
  const active = sources.filter((s) => s.enabled).sort((a, b) => a.priority - b.priority);
  const expanded = await expandSources(active, { limit: opts.limit ?? 50 });
  const errors: { sourceId: string; sourceName: string; message: string }[] = [];
  const results = await Promise.all(
    expanded.map(async (s) => {
      try {
        const src = createSource(s);
        if (!src.home) {
          const e = { sourceId: (s as any).parentId ?? s.id, sourceName: s.name, message: '该源不支持首页' };
          errors.push(e);
          return { ok: false as const, e };
        }
        const items = await withTimeout(src.home(), opts.timeout ?? 20000);
        opts.onPartial?.(items);
        return { ok: true as const, items };
      } catch (e: any) {
        const err = {
          sourceId: (s as any).parentId ?? s.id,
          sourceName: s.name,
          message: e?.message ?? '首页加载失败',
        };
        errors.push(err);
        return { ok: false as const, err };
      }
    }),
  );
  const items = results.flatMap((r) => (r.ok ? r.items : []));
  const map = new Map<string, MediaItem>();
  for (const it of items) {
    const key = `${it.title}|${it.artist ?? ''}`;
    if (!map.has(key)) map.set(key, it);
  }
  return { items: Array.from(map.values()), errors };
}

// v3.0.2 Q26/Q27：首页缓存——模块级内存缓存 + localStorage 带有效期(10min)。
const HOME_CACHE_TTL = 10 * 60 * 1000;
let _homeCache: { key: string; ts: number; data: { items: MediaItem[]; errors: any[] } } | null = null;
function homeCacheKey(sources: SourceConfig[]): string {
  return sources
    .filter((s) => s.enabled)
    .sort((a, b) => a.priority - b.priority)
    .map((s) => s.id)
    .join('|');
}
function homeReadLocal(key: string): { items: MediaItem[]; errors: any[] } | null {
  try {
    const raw = localStorage.getItem('muhai_home_cache');
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj?.key === key && Date.now() - obj.ts < HOME_CACHE_TTL) return obj.data;
  } catch {
    /* ignore */
  }
  return null;
}
function homeWriteLocal(key: string, data: { items: MediaItem[]; errors: any[] }) {
  try {
    localStorage.setItem('muhai_home_cache', JSON.stringify({ key, ts: Date.now(), data }));
  } catch {
    /* ignore */
  }
}
export async function aggregateHomeCached(
  sources: SourceConfig[],
  opts: { timeout?: number; limit?: number; force?: boolean; onPartial?: (items: MediaItem[]) => void } = {},
): Promise<{ items: MediaItem[]; errors: any[]; fromCache: boolean }> {
  const key = homeCacheKey(sources);
  if (!opts.force && _homeCache && _homeCache.key === key && Date.now() - _homeCache.ts < HOME_CACHE_TTL) {
    return { ..._homeCache.data, fromCache: true };
  }
  if (!opts.force) {
    const local = homeReadLocal(key);
    if (local) {
      _homeCache = { key, ts: Date.now(), data: local };
      return { ...local, fromCache: true };
    }
  }
  const r = await aggregateHome(sources, opts);
  _homeCache = { key, ts: Date.now(), data: { items: r.items, errors: r.errors } };
  homeWriteLocal(key, { items: r.items, errors: r.errors });
  return { ...r, fromCache: false };
}

// 直播源聚合：收集所有启用源的 lives[]（tvbox 聚合源 + lives-direct 直连订阅源）
// 问题 #3 修复：直播源聚合结果模块级缓存，避免 Live 组件每次 mount 重复拉取
// （切 Tab 出去再回来会重新挂载，无缓存则又要等几秒才出源列表）。
// key 用"生效直播源 id 升序拼接"，源变化即失效。
let _livesCache: { key: string; data: { groups: LiveGroup[]; errors: string[] } } | null = null;
function livesCacheKey(sources: SourceConfig[]): string {
  return sources
    .filter((s) => s.enabled && (s.type === 'tvbox' || s.type === 'lives-direct'))
    .sort((a, b) => a.priority - b.priority)
    .map((s) => s.id)
    .join('|');
}

/** 直播源类型：tvbox 聚合配置 + lives-direct 直连订阅地址。 */
function isLiveSource(s: SourceConfig): boolean {
  return s.enabled && (s.type === 'tvbox' || s.type === 'lives-direct');
}

// lives-direct：baseUrl 本身就是一条 m3u/txt 订阅地址，包装成 MediaSource.lives()
function createLivesDirectSource(cfg: SourceConfig): MediaSource {
  return {
    async search() {
      return [];
    },
    async getPlayUrl() {
      return { url: '' };
    },
    async test() {
      // v1.0.13 第6条：真实探测订阅地址——能抓到文本且解析出频道才算正常，
      // 让源管理「正常/异常」标签真实反映直播源可用性。
      return probeLiveSubscription(cfg.baseUrl);
    },
    async lives() {
      return [{ name: cfg.name, url: cfg.baseUrl }];
    },
  };
}

export async function aggregateLives(
  sources: SourceConfig[],
  opts: { force?: boolean } = {},
): Promise<{ groups: LiveGroup[]; errors: string[] }> {
  const key = livesCacheKey(sources);
  if (!opts.force && _livesCache && _livesCache.key === key) return _livesCache.data;
  const active = sources.filter(isLiveSource).sort((a, b) => a.priority - b.priority);
  const groups: LiveGroup[] = [];
  const errors: string[] = [];
  await Promise.all(
    active.map(async (s) => {
      try {
        const src = s.type === 'lives-direct' ? createLivesDirectSource(s) : createSource(s);
        if (!src.lives) return;
        const channels = await src.lives();
        if (channels.length) {
          groups.push({ sourceId: s.id, sourceName: s.name, channels });
        } else if (s.usage === 'live' || s.type === 'lives-direct') {
          // v1.0.14 直播诊断：声明为直播用途的源却没解析出任何订阅地址，记一条原因，
          // 避免「空 groups + 空 errors」让用户永远看不到为什么直播页是空的。
          // 影视 tvbox 源（无 lives[]）属正常，不记。
          errors.push(`${s.name}：未从该源解析到任何订阅地址（检查地址是否为有效的 tvbox 配置或 m3u 订阅）`);
        }
      } catch (e: any) {
        // v1.0.15 第2条：统一序列化，避免 Tauri 字符串 rejection 被吞成兜底文案。
        errors.push(`${s.name}：${errText(e) || '直播源加载失败'}`);
      }
    }),
  );
  const data = { groups, errors };
  _livesCache = { key, data };
  return data;
}

// ─────────────────────────────────────────────────────────────
// 三端统一直播聚合入口：拿 lives[]（订阅地址）→ 展开每条订阅 → 真实频道。
// 老代码把 .m3u 订阅地址直接当流播放 → 黑屏；这里补上丢失的展开层。
// 独立缓存：key 用生效直播源 id + baseUrl，源变化或 force 时重新展开。
// ─────────────────────────────────────────────────────────────
let _expandedCache: { key: string; data: { groups: LiveGroup[]; errors: string[] } } | null = null;
function expandedCacheKey(sources: SourceConfig[]): string {
  return sources
    .filter(isLiveSource)
    .sort((a, b) => a.priority - b.priority)
    .map((s) => `${s.id}:${s.baseUrl}`)
    .join('|');
}

export async function aggregateLivesExpanded(
  sources: SourceConfig[],
  opts: { force?: boolean } = {},
): Promise<{ groups: LiveGroup[]; errors: string[] }> {
  const key = expandedCacheKey(sources);
  if (!opts.force && _expandedCache && _expandedCache.key === key) return _expandedCache.data;

  const base = await aggregateLives(sources, opts);
  const groups: LiveGroup[] = [];
  const errors: string[] = [...base.errors];

  await Promise.all(
    base.groups.map(async (g) => {
      const expanded: LiveChannelSource[] = [];
      const results = await Promise.all(
        g.channels.map((line) =>
          expandLiveLine(line).catch((e: any) => {
            // v1.0.15 第2条：用 errText 序列化，字符串 rejection / Error / 对象都能读出真实原因，
            // 不再一律显示兜底的「订阅加载失败」。
            errors.push(`${g.sourceName} / ${line.name}：${errText(e) || '订阅加载失败'}`);
            return [] as LiveChannelSource[];
          }),
        ),
      );
      for (const r of results) expanded.push(...r);
      if (expanded.length) groups.push({ sourceId: g.sourceId, sourceName: g.sourceName, channels: expanded });
    }),
  );
  const data = { groups, errors };
  _expandedCache = { key, data };
  return data;
}

/**
 * v1.0.12 第13条：加源/删源/更新源后统一清所有聚合缓存。
 * 虽然缓存 key 按源 id 拼接会自动失效，但 localStorage 的 muhai_home_cache 带 TTL，
 * 删源后若源集合回到旧组合，仍可能命中过期缓存；直播展开缓存也可能残留旧频道。
 * 源变更后主动清空，保证首页/点播/直播重新拉取。
 */
export function invalidateEngineCache(): void {
  _homeCache = null;
  _livesCache = null;
  _expandedCache = null;
  try {
    localStorage.removeItem('muhai_home_cache');
  } catch {
    /* ignore */
  }
}

// 源管理器：内存态，持久化由上层（localStorage / 文件）负责
export class SourceManager {
  private list: SourceConfig[] = [];

  setAll(list: SourceConfig[]) {
    this.list = [...list];
  }
  getAll(): SourceConfig[] {
    return [...this.list].sort((a, b) => a.priority - b.priority);
  }
  get(id: string): SourceConfig | undefined {
    return this.list.find((s) => s.id === id);
  }
  add(cfg: SourceConfig): void {
    this.list.push(cfg);
  }
  update(id: string, patch: Partial<SourceConfig>): void {
    const i = this.list.findIndex((s) => s.id === id);
    if (i >= 0) this.list[i] = { ...this.list[i], ...patch };
  }
  remove(id: string): void {
    this.list = this.list.filter((s) => s.id !== id);
  }
  toggle(id: string): void {
    const s = this.get(id);
    if (s) s.enabled = !s.enabled;
  }
  move(id: string, dir: -1 | 1): void {
    const sorted = this.getAll();
    const i = sorted.findIndex((s) => s.id === id);
    if (i < 0) return;
    const j = i + dir;
    if (j < 0 || j >= sorted.length) return;
    const a = sorted[i],
      b = sorted[j];
    const pa = a.priority;
    a.priority = b.priority;
    b.priority = pa;
  }

  async test(id: string): Promise<boolean> {
    const s = this.get(id);
    if (!s) return false;
    return createSource(s).test();
  }

  export(): string {
    return JSON.stringify(this.getAll(), null, 2);
  }
  import(json: string): { added: number; errors: string[] } {
    const errors: string[] = [];
    let added = 0;
    try {
      const arr = JSON.parse(json);
      if (!Array.isArray(arr)) throw new Error('应为源数组');
      for (const raw of arr) {
        if (!raw?.type || !raw?.baseUrl) {
          errors.push(`跳过无效源: ${JSON.stringify(raw).slice(0, 60)}`);
          continue;
        }
        this.add({ enabled: true, priority: this.list.length + 1, name: '导入源', ...raw });
        added++;
      }
    } catch (e: any) {
      errors.push(e?.message ?? '解析失败');
    }
    return { added, errors };
  }
}
