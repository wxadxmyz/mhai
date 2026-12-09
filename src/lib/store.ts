import { useCallback, useSyncExternalStore } from 'react';
import { createSource, invalidateEngineCache, SourceConfig, SourceType, uuid } from '@/engine';
import { readSourcesPersisted, writeSourcesPersisted } from '@/lib/persistentStore';

const PREFIX = 'mps_sources_';

export interface SourceForm {
  name: string;
  type: SourceType;
  baseUrl: string;
  token?: string;
  mountPath?: string;
  usage?: 'vod' | 'live';
}

// 单例仓库：按 appKey 维护唯一内存态。所有 useSources(appKey) 调用共享同一实例，
// 任一处（导入页 / 源管理 / 主页）增删改都会触发全部消费者重新渲染，
// 根治"在导入页添加源后主页不刷新"的问题。持久化仍交给 localStorage。
type Listener = () => void;

interface StoreState {
  sources: SourceConfig[];
}

// 注意：按用户要求（v2.5.9）不再内置任何默认源。首次启动若 localStorage 为空则返回空列表，
// 由用户通过「导入 json 源 → 手动粘贴」自行导入（如量子单线路源）。

const stores = new Map<string, { state: StoreState; listeners: Set<Listener> }>();

// v1.0.13 第1/2条：原生 hydrate 竞态防护。
// - hydratedOnce：hydrate 只允许成功执行一次，避免主题色变化等触发重复覆盖。
// - userTouched：一旦用户增删改源，内存态即为权威，hydrate 不得再用旧快照覆盖。
// - hydratePromise：并发调用共享同一次读取。
let hydratedOnce = false;
let userTouched = false;
let hydratePromise: Promise<void> | null = null;

/** 安全通知：单个 listener 抛错不能中断整条通知链（否则 commit 抛出、调用方的关弹窗语句不执行）。 */
function notify(store: { state: StoreState; listeners: Set<Listener> }) {
  store.listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignore：某个消费者渲染异常不影响其它订阅者 */
    }
  });
}

// v1.0.18 第1条：快照信封——localStorage 与原生文件都写 { v, updatedAt, sources }。
// 恢复时按 updatedAt 仲裁取新者，彻底替代 v1.0.15~v1.0.17 反复改的「按数量/按 localStorage 权威」
// 猜测逻辑（那些逻辑在「原生快照源更多但更旧」时反而覆盖新源，正是反复丢源的根因）。
// 兼容旧数据：解析到裸数组时视为 updatedAt=0。
interface SourceEnvelope {
  v: number;
  updatedAt: number;
  sources: SourceConfig[];
}
const ENV_VER = 2;

function packEnvelope(sources: SourceConfig[], updatedAt: number): string {
  return JSON.stringify({ v: ENV_VER, updatedAt, sources } as SourceEnvelope);
}

function unpackEnvelope(raw: string | null): { sources: SourceConfig[]; updatedAt: number } | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (Array.isArray(j)) return { sources: j, updatedAt: 0 }; // 旧格式：裸数组
    if (j && Array.isArray(j.sources)) {
      return { sources: j.sources, updatedAt: Number(j.updatedAt) || 0 };
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** 只保留用户源；过滤历史内置占位源（不误伤用户自己加的 lives-direct 直播源）。 */
function userSources(list: SourceConfig[]): SourceConfig[] {
  return (Array.isArray(list) ? list : []).filter(
    (s: SourceConfig) => s.baseUrl !== 'built-in://lives' && s.name !== '幕海·内置直播',
  );
}

function readPersisted(appKey: string): SourceConfig[] {
  const env = unpackEnvelope(localStorage.getItem(PREFIX + appKey));
  return env ? userSources(env.sources) : [];
}

/** v1.0.18 第1条：读取带时间戳的本地快照，供 hydrate 仲裁。 */
function readPersistedWithTs(appKey: string): { sources: SourceConfig[]; updatedAt: number } {
  const env = unpackEnvelope(localStorage.getItem(PREFIX + appKey));
  return env ? { sources: userSources(env.sources), updatedAt: env.updatedAt } : { sources: [], updatedAt: 0 };
}

function getStore(appKey: string) {
  let s = stores.get(appKey);
  if (!s) {
    s = { state: { sources: readPersisted(appKey) }, listeners: new Set() };
    stores.set(appKey, s);
  }
  return s;
}

// v1.0.13 第1/2条：原生文件写入串行队列。
// 连续快速 add/remove 会产生多次异步写，若不排队，先发起的写可能后落盘、
// 用旧快照覆盖新数据（表现：删了又出现、数量对不上）。队列保证按调用顺序落盘。
let persistChain: Promise<unknown> = Promise.resolve();
// v1.0.18 第1条：最近一次源快照信封 + 其时间戳，供强制落盘/仲裁使用。
let lastSourcesJson = '';
let lastUpdatedAt = 0;

function persist(appKey: string, sources: SourceConfig[]) {
  // v1.0.18 第1条：每次写都盖时间戳。localStorage 与原生文件写「同一份带时间戳的信封」，
  //   恢复时按 updatedAt 取新者——即使某一份在杀进程时停留在旧快照，也不会用旧的覆盖新的。
  const ts = Date.now();
  lastUpdatedAt = ts;
  const json = packEnvelope(sources, ts);
  lastSourcesJson = json;
  try {
    // 第一写入点：localStorage 同步写。
    localStorage.setItem(PREFIX + appKey, json);
  } catch {
    /* ignore */
  }
  // 第二写入点：原生文件（AppConfig 目录），排队串行写，防 WebView 缓存/localStorage 被清。
  const snap = json;
  persistChain = persistChain.then(() => writeSourcesPersisted(snap)).catch(() => undefined);
}

/**
 * v1.0.15 第1条：强制把最新源快照落到原生文件，并等待完成。
 * UI 在「搜索页加源」等紧接着可能清后台的路径里 await 它，确保写入窗口关闭前已落盘。
 */
export async function flushSourcesPersisted(): Promise<void> {
  try {
    await persistChain;
    if (lastSourcesJson) await writeSourcesPersisted(lastSourcesJson);
  } catch {
    /* ignore */
  }
}

function commit(appKey: string, next: SourceConfig[], opts: { persist?: boolean } = {}) {
  userTouched = true;
  const s = getStore(appKey);
  s.state = { sources: next };
  // v1.0.16 第1条：health 等「运行时状态」写回时传 persist:false，只更新内存+localStorage，
  // 不碰原生文件写队列与 lastSourcesJson。根因：加源后 health 异步 commit 会在
  // flushSourcesPersisted() 之后再次触发原生写，搜索页加源→搜索→播放→清后台时这次写被
  // 杀进程打断，原生文件停留在旧快照，重进丢源（直播 tab 加完停住故不丢）。
  if (opts.persist !== false) {
    persist(appKey, next);
  } else {
    // v1.0.18 第1条：health 回写也盖新时间戳写信封，但不碰原生文件写队列。
    // 关键：health 属于「运行时状态」，它把本地快照时间推进，确保仲裁时本地这份是较新的；
    // 但绝不让 health 的一堆异步写挤进原生文件队列、把加源快照冲掉。
    const ts = Date.now();
    lastUpdatedAt = ts;
    const json = packEnvelope(next, ts);
    lastSourcesJson = json;
    try {
      localStorage.setItem(PREFIX + appKey, json);
    } catch {
      /* ignore */
    }
  }
  // v1.0.12 第13条：源变更后统一清所有聚合缓存，首页/点播/直播重新拉取
  try {
    invalidateEngineCache();
  } catch {
    /* ignore */
  }
  notify(s);
}

/**
 * v1.0.12 第9条：App 启动时从原生持久化恢复源。
 *
 * v1.0.15 第1条（实测锁定的竞态修复）：
 *   症状——搜索页加源→搜索→播放→清后台→重进源丢失；源管理加源不丢。
 *   根因——persist() 写原生文件是异步串行链，加源后若进程在写完前被清后台杀掉，
 *          原生文件还是旧快照；而本函数无条件用原生文件覆盖 localStorage（同步写、几乎不丢），
 *          于是重进时被旧快照冲掉。源管理入口停留久、原生写已完成，故不丢。
 *   修法——不再让原生文件单方面权威：比较 localStorage 与原生文件，取「源更多」的一份；
 *          同时读之前先记下内存态（可能已被用户 add 过），若 userTouched 则完全跳过。
 *          这样原生文件滞后时，localStorage 的新源不会被覆盖。
 */
export function hydratePersistedSources(appKey: string): Promise<void> {
  // 只跑一次；并发调用共享同一 Promise；用户已操作则直接跳过覆盖。
  if (hydratedOnce || userTouched) return Promise.resolve();
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await readSourcesPersisted();
      // 读取期间用户可能已经增删改 —— 此时内存态为权威，绝不再用旧快照覆盖。
      if (userTouched) return;
      const native = raw ? unpackEnvelope(raw) : null;
      const local = readPersistedWithTs(appKey);

      // v1.0.18 第1条：按 updatedAt 仲裁（根治反复丢源）。
      // - 两份都有：取时间戳较新的一份（不再按数量、不再盲信 localStorage）。
      // - 只有一份：取有的那份。
      // - 都为旧格式(ts=0)：优先 localStorage（它同步写、通常更贴近真实操作）。
      // 这样：杀进程时原生滞后 → 本地新快照胜出；localStorage 被 ROM 清 → 原生快照兜底。
      let winner: SourceConfig[];
      let winnerTs: number;
      if (native && local.sources.length) {
        if (local.updatedAt >= native.updatedAt) {
          winner = local.sources;
          winnerTs = local.updatedAt;
        } else {
          winner = userSources(native.sources);
          winnerTs = native.updatedAt;
        }
      } else if (native) {
        winner = userSources(native.sources);
        winnerTs = native.updatedAt;
      } else {
        winner = local.sources;
        winnerTs = local.updatedAt;
      }

      const s = getStore(appKey);
      s.state = { sources: winner };
      const json = packEnvelope(winner, winnerTs);
      lastSourcesJson = json;
      lastUpdatedAt = winnerTs;
      try {
        localStorage.setItem(PREFIX + appKey, json);
      } catch {
        /* ignore */
      }
      // 让两份尽快一致：把胜出的（较新）快照补写到落后的一份。
      writeSourcesPersisted(json).catch(() => undefined);
      notify(s);
    } catch {
      /* ignore：原生文件损坏则用 localStorage 的现有值 */
    } finally {
      hydratedOnce = true;
    }
  })();
  return hydratePromise;
}

export function useSources(appKey: string) {
  const store = getStore(appKey);

  const subscribe = useCallback(
    (cb: Listener) => {
      store.listeners.add(cb);
      return () => {
        store.listeners.delete(cb);
      };
    },
    [store],
  );

  const getSnapshot = useCallback(() => store.state, [store]);

  const state = useSyncExternalStore(subscribe, getSnapshot);
  const sources = state.sources;

  const add = useCallback(
    (form: SourceForm) => {
      const cur = getStore(appKey).state.sources;
      const id = uuid();
      const cfg: SourceConfig = {
        id,
        name: form.name,
        type: form.type,
        baseUrl: form.baseUrl,
        token: form.token,
        usage: form.usage,
        enabled: true,
        priority: cur.length,
        extra: form.mountPath ? { mountPath: form.mountPath } : undefined,
      };
      // 先以 checking 入库（列表显示"检测中"）
      commit(appKey, [...cur, cfg]);
      // v1.0.12 第11条：只在「添加源」时做一次真实连通性检测，进入源管理页不检测。
      // 检测完把结果写回 extra.health，列表按结果显示 正常/异常。
      void (async () => {
        let health: 'ok' | 'fail' = 'fail';
        try {
          health = (await createSource(cfg).test()) ? 'ok' : 'fail';
        } catch {
          health = 'fail';
        }
        const now = getStore(appKey).state.sources;
        if (now.some((x) => x.id === id)) {
          commit(
            appKey,
            now.map((x) =>
              x.id === id ? { ...x, extra: { ...(x.extra || {}), health } } : x,
            ),
            { persist: false }, // health 只更新内存+localStorage（带新时间戳），不进写队列
          );
          // v1.0.18 第1条：health 回写后再强制落盘一次，让原生文件也拿到「带健康状态的最终快照」。
          // 有时间戳仲裁后，这次写是「新盖旧」，不会再出现旧快照覆盖新源。
          void flushSourcesPersisted();
        }
      })();
    },
    [appKey],
  );

  const update = useCallback(
    (id: string, patch: Partial<SourceConfig>) => {
      const cur = getStore(appKey).state.sources;
      commit(
        appKey,
        cur.map((x) => (x.id === id ? { ...x, ...patch } : x)),
      );
    },
    [appKey],
  );

  const remove = useCallback(
    (id: string) => {
      const cur = getStore(appKey).state.sources;
      commit(
        appKey,
        cur.filter((x) => x.id !== id),
      );
    },
    [appKey],
  );

  const toggle = useCallback(
    (id: string) => {
      const cur = getStore(appKey).state.sources;
      commit(
        appKey,
        cur.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)),
      );
    },
    [appKey],
  );

  const move = useCallback(
    (id: string, dir: -1 | 1) => {
      const cur = getStore(appKey).state.sources;
      const sorted = [...cur].sort((a, b) => a.priority - b.priority);
      const i = sorted.findIndex((x) => x.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= sorted.length) return;
      const pa = sorted[i].priority;
      sorted[i].priority = sorted[j].priority;
      sorted[j].priority = pa;
      commit(appKey, sorted);
    },
    [appKey],
  );

  const importSources = useCallback(
    (json: string): { added: number; skipped: number; errors: string[] } => {
      try {
        const arr = JSON.parse(json);
        if (!Array.isArray(arr)) return { added: 0, skipped: 0, errors: ['应为源数组 JSON'] };
        const valid = arr.filter((r: any) => r?.type && r?.baseUrl);
        const cur = getStore(appKey).state.sources;
        // 本次已导入的 + 仓库已有的，合并为去重基准。
        // 修复：导入 JSON（导出时必带 id）时，旧写法把 `...r` 放在 `id: uuid()` 之后，
        //   导致新源沿用旧 id → 与仓库里同 id 的行撞 React key → 只渲染出一行，看起来「加不进去」。
        //   现在强制用 uuid() 覆盖外部 id，并按 name+baseUrl 与现有源去重，避免堆重复行。
        const keyOf = (s: any) => `${String(s?.name ?? '').trim()}||${String(s?.baseUrl ?? '').trim()}`;
        const seen = new Set<string>(cur.map(keyOf));
        let skipped = 0;
        const incoming: SourceConfig[] = [];
        for (const r of valid as any[]) {
          const k = keyOf(r);
          if (seen.has(k)) {
            skipped++;
            continue;
          } // 已有同名同地址的源，跳过
          seen.add(k);
          incoming.push({
            ...r,
            id: uuid(), // 强制新 id：不信任 JSON 里的 id（否则与现有行撞 key）
            enabled: r.enabled !== false,
            priority: cur.length + incoming.length,
          });
        }
        if (incoming.length) commit(appKey, [...cur, ...incoming]);
        const errors: string[] = [];
        if (arr.length - valid.length > 0) errors.push('已跳过无效条目');
        if (skipped > 0) errors.push(`已跳过 ${skipped} 个已存在的源`);
        return { added: incoming.length, skipped, errors };
      } catch (e: any) {
        return { added: 0, skipped: 0, errors: [e?.message ?? '解析失败'] };
      }
    },
    [appKey],
  );

  const exportSources = useCallback((): string => {
    return JSON.stringify(getStore(appKey).state.sources, null, 2);
  }, [appKey]);

  // 重置 APP：清空全部源（内存 + 持久化），回到无源状态
  const clearAll = useCallback(() => {
    commit(appKey, []);
  }, [appKey]);

  const test = useCallback(async (cfg: SourceConfig): Promise<boolean> => {
    try {
      return await createSource(cfg).test();
    } catch {
      return false;
    }
  }, []);

  return { sources, add, update, remove, toggle, move, importSources, exportSources, test, clearAll };
}
