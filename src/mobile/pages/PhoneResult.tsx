// 手机端搜索结果页：1:1 原型 §7 p-result。真实 aggregateSearch 分片聚合，左侧源列可切换。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { aggregateSearch, expandSources, type MediaItem, type SourceConfig } from '@/engine';
import { coverStyle, useRemoteImg } from '../common';
import { PhoneIcon } from '../icons';

function ResCard({ item, onClick }: { item: MediaItem; onClick: () => void }) {
  const img = useRemoteImg(item.cover);
  return (
    <div className="res-card" onClick={onClick}>
      <div className="art" style={coverStyle(item.title, item.cover, img)}>
        {!img && item.title}
      </div>
      <div className="srcbg">{item.sourceName || '影视'}</div>
      <div className="nm">{item.title}</div>
    </div>
  );
}

// 第8/14条：搜索结果与子站选择缓存到模块级。从播放页返回时直接用缓存，
// 不再重新搜索（否则"返回还要再搜一遍"），并保留用户上次选中的子站。
// v1.0.15 第6条：doneSources 增加 error —— 逐源诊断，左侧子站显示每个源为何搜不出。
type SourceResult = { id: string; name: string; count: number; error?: string };
type ResultData = {
  items: MediaItem[];
  doneSources: SourceResult[];
  loading: boolean;
  activeSrc: string;
};
// v1.0.20 第2条根治：把「搜索任务」本身提升到模块级并共享。
// 旧版只共享结果数据、组件重挂时仍可能重新发起 aggregateSearch（尤其搜索未完成时
// 点卡片进播放→卸载→返回，effect 看到 loading=true 又重搜一遍，用户看到"重新加载"）。
// 现在：每个 ckey 对应一个共享任务，含结果数据与订阅者；组件挂载只是订阅+读快照，
//  卸载只退订、绝不停任务，后台继续跑完。返回时无论搜完没搜完都从同一任务续上，永不重复请求。
type SearchTask = {
  data: ResultData;
  listeners: Set<() => void>;
  started: boolean;
};
const resultTasks = new Map<string, SearchTask>();
const cacheKey = (keyword: string, sources: SourceConfig[]) =>
  `${keyword}::${sources.map((s) => s.id).sort().join(',')}`;
// 最近一次主动搜索 nonce：只有变大才清除任务、强制重搜；返回时 nonce 不变 → 复用任务。
let lastAppliedNonce = 0;

export function PhoneResult({
  keyword,
  sources,
  onOpenDetail,
  onBack,
  onSearch,
  resultStyle = 'grid2',
  refreshKey = 0,
  initialStation = 'all',
}: {
  keyword: string;
  sources: SourceConfig[];
  onOpenDetail: (it: MediaItem) => void;
  onBack: () => void;
  onSearch: () => void;
  resultStyle?: 'grid2' | 'list';
  refreshKey?: number;
  // V1.0.19 第12条：首页选中的站点透传过来，结果页只显示该站点的内容
  initialStation?: string;
}) {
  const ckey = cacheKey(keyword, sources);
  // v1.0.20 第2条根治：挂载时一次性处理 nonce。
  //   nonce 变大（用户主动搜/点卡片）→ 清掉该 ckey 的旧任务，强制重搜；
  //   nonce 不变（从播放页返回）→ 保留任务，续上后台那次搜索，绝不重新发起。
  const mountDoneRef = useRef(false);
  if (!mountDoneRef.current) {
    mountDoneRef.current = true;
    if (refreshKey > lastAppliedNonce) {
      lastAppliedNonce = refreshKey;
      resultTasks.delete(ckey);
    }
  }

  // 取得（或新建）该 ckey 的共享任务。任务只在模块级创建一次，组件卸载不影响它。
  let task = resultTasks.get(ckey);
  if (!task) {
    task = {
      data: { items: [], doneSources: [], loading: true, activeSrc: initialStation },
      listeners: new Set(),
      started: false,
    };
    resultTasks.set(ckey, task);
  }
  const taskRef = useRef(task);
  taskRef.current = task;

  // 订阅任务：任务数据每次变化都会通知，组件重新读取快照重渲染。
  const subscribe = useCallback((cb: () => void) => {
    const t = taskRef.current;
    t.listeners.add(cb);
    return () => { t.listeners.delete(cb); };
  }, []);
  const getSnapshot = useCallback(() => taskRef.current.data, []);
  const data = useSyncExternalStore(subscribe, getSnapshot);

  const items = data.items;
  const doneSources = data.doneSources;
  const loading = data.loading;
  const [activeSrc, setActiveSrc] = useState<string>(data.activeSrc || initialStation);

  // 通知该任务的所有订阅者。关键：useSyncExternalStore 靠 getSnapshot 返回值
  // 引用变化触发重渲染，所以每次数据更新都要换一个新的 data 对象引用。
  const notifyTask = () => {
    const t = taskRef.current;
    t.data = { ...t.data };
    t.listeners.forEach((l) => { try { l(); } catch { /* ignore */ } });
  };

  // 子站选择变化时写回任务（返回后仍停留在选中的子站）
  useEffect(() => {
    taskRef.current.data.activeSrc = activeSrc;
  }, [activeSrc]);

  useEffect(() => {
    const t = taskRef.current;
    // 任务已启动过（含正在跑/已跑完）→ 直接订阅读快照，绝不重复发起搜索。
    // 这正是"点卡片进播放时还在搜索中→返回"的场景：后台那次仍在写同一个任务。
    if (t.started) return;
    t.started = true;
    t.data.items = [];
    t.data.doneSources = [];
    t.data.loading = true;
    t.data.activeSrc = initialStation;
    notifyTask();

    (async () => {
      try {
        const ex = await expandSources(sources);
        const r = await aggregateSearch(ex, keyword, {
          timeout: 18000,
          onSourceDone: (info) => {
            // 写任务数据不受组件卸载影响，后台跑完的结果始终进任务，返回时才是搜完的。
            const next = [
              ...t.data.doneSources.filter((s) => s.id !== info.sourceId),
              { id: info.sourceId, name: info.sourceName, count: info.count, error: info.error },
            ];
            t.data.doneSources = next;
            notifyTask();
          },
          onPartial: (partial) => {
            t.data.items = [...partial];
            notifyTask();
          },
        });
        t.data.items = r.items;
        if (r.errors?.length) {
          const merged = [...t.data.doneSources];
          for (const err of r.errors) {
            const existing = merged.find((s) => s.id === err.sourceId || s.name === err.sourceName);
            if (existing) {
              if (!existing.error) existing.error = err.message;
            } else {
              merged.push({ id: err.sourceId || `err:${err.sourceName}`, name: err.sourceName, count: 0, error: err.message });
            }
          }
          t.data.doneSources = merged;
        }
      } catch {
        /* 搜索失败保留空结果 */
      } finally {
        t.data.loading = false;
        notifyTask();
      }
    })();
    // 无 cleanup：任务在模块级持续，卸载只由订阅的 unsubscribe 退订，不影响后台搜索。
  }, [ckey]);

  // V1.0.21 第6条：恢复"干净的搜索结果"——规则在搜不到时塞进来的诊断假条目（vod_id 为空、
  // 或标题带搜索无结果/诊断字样）不再渲染成可点的影视卡片。真实条目一定有 id。
  const shown = useMemo(() => {
    const real = items.filter((i) => {
      if (!i.id) return false; // 诊断假条目 vod_id 为空
      if (/搜索无结果|未提供选集|解析异常|下载失败|诊断详情|分享无文件/.test(i.title)) return false;
      return true;
    });
    return activeSrc === 'all' ? real : real.filter((i) => i.sourceId === activeSrc);
  }, [items, activeSrc]);

  return (
    <div className="page show" id="p-result">
      <div className="res-top">
        <div className="iconbtn" onClick={onBack}>
          <PhoneIcon name="i-back" />
        </div>
        <div className="kw" id="resKw">
          {keyword}
        </div>
        <div className="iconbtn" onClick={onSearch}>
          <PhoneIcon name="i-search" />
        </div>
      </div>
      <div className="res-count">
        {loading ? '搜索中…' : `搜索(${shown.length}${items.length !== shown.length ? `/${items.length}` : ''})`}
      </div>
      <div className="res-body">
        <div className="src-col">
          <div className={`src${activeSrc === 'all' ? ' on' : ''}`} onClick={() => setActiveSrc('all')}>
            <span className="sd" style={{ background: 'var(--accent)' }} />
            全部
          </div>
          {/* v1.0.15 第6条：逐源诊断——所有源都显示（含失败的），失败源给出原因。
              有结果的源点击可筛选；失败源点击展开诊断文字。 */}
          {doneSources.map((s) => {
            const failed = s.count === 0 && !!s.error;
            const isDiag = activeSrc === `diag:${s.id}`;
            return (
              <div key={s.id}>
                <div
                  className={`src${activeSrc === s.id ? ' on' : ''}${failed ? ' src-fail' : ''}`}
                  onClick={() => (failed ? setActiveSrc(isDiag ? 'all' : `diag:${s.id}`) : setActiveSrc(s.id))}
                >
                  <span className="sd" style={{ background: failed ? '#e05555' : s.count > 0 ? 'var(--accent2)' : 'var(--muted)' }} />
                  <span className="src-name">{s.name}</span>
                  {failed && <span className="src-badge">!</span>}
                </div>
                {failed && isDiag && <div className="src-diag">{s.error}</div>}
              </div>
            );
          })}
        </div>
        <div className={`res-grid${resultStyle === 'list' ? ' res-list' : ''}`}>
          {shown.map((it) => (
            // 第7条：key 去掉易变索引 i——分批追加时索引变化会让已有卡片被卸载重建、封面闪回横条。
            <ResCard key={`${it.sourceId}:${it.id}`} item={it} onClick={() => onOpenDetail(it)} />
          ))}
          {!loading && !shown.length && <div className="home-loading">没有找到相关资源</div>}
        </div>
      </div>
    </div>
  );
}
