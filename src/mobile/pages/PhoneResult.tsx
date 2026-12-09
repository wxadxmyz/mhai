// 手机端搜索结果页：1:1 原型 §7 p-result。真实 aggregateSearch 分片聚合，左侧源列可切换。
import { useEffect, useMemo, useRef, useState } from 'react';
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
type ResultCache = {
  items: MediaItem[];
  doneSources: SourceResult[];
  loading: boolean;
  activeSrc: string;
};
const resultCache = new Map<string, ResultCache>();
const cacheKey = (keyword: string, sources: SourceConfig[]) =>
  `${keyword}::${sources.map((s) => s.id).sort().join(',')}`;
// v1.0.18 第10条：把「最近一次主动搜索 nonce」与缓存一起提升到模块级统一维护。
// 旧版在【渲染期】执行 `lastAppliedNonce = refreshKey; resultCache.delete(ckey)`，
// React 18 StrictMode 双渲染/并发渲染下副作用时机不稳，出现「返回仍重搜」。
// 现在改成：只有 nonce 真的变大时（主动搜索）才清「该关键词的新 key」缓存，
// 且这个判断放到挂载时的 useRef 里做一次，渲染期绝不改模块变量。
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
  // v1.0.18 第10条：挂载时一次性决定是否重搜——用 ref 标记「已处理本次挂载」，
  // 渲染期（含 StrictMode 双渲染）绝不重复清缓存、不重复改模块变量。
  // 语义：refreshKey 变大 = 用户主动重新搜索 → 清缓存重搜；从播放页返回 nonce 不变 → 用缓存。
  const mountDoneRef = useRef(false);
  if (!mountDoneRef.current) {
    mountDoneRef.current = true;
    if (refreshKey > lastAppliedNonce) {
      lastAppliedNonce = refreshKey;
      resultCache.delete(ckey);
    }
  }
  const cached = resultCache.get(ckey);
  const isFresh = !cached;
  const [items, setItems] = useState<MediaItem[]>(cached?.items ?? []);
  const [doneSources, setDoneSources] = useState<SourceResult[]>(cached?.doneSources ?? []);
  const [loading, setLoading] = useState(isFresh || !!cached?.loading);
  // V1.0.19 第12条：新搜索（缓存被清）时用首页选中的站点过滤；从缓存恢复时保留缓存里的子站
  const [activeSrc, setActiveSrc] = useState<string>(cached?.activeSrc ?? initialStation);

  // 子站选择变化时更新缓存（第14条：返回后仍停留在选中的子站）
  useEffect(() => {
    const c = resultCache.get(ckey);
    if (c) c.activeSrc = activeSrc;
  }, [activeSrc, ckey]);

  useEffect(() => {
    // 已有缓存且已完成 → 直接复用，不重新请求（第8条：从播放页返回）
    const c = resultCache.get(ckey);
    if (c && !c.loading) {
      setItems(c.items);
      setDoneSources(c.doneSources);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setItems([]);
    setDoneSources([]);
    // V1.0.19 第12条：新搜索按首页选中的站点过滤（不再无条件改回 all）
    setActiveSrc(initialStation);
    const entry: ResultCache = { items: [], doneSources: [], loading: true, activeSrc: initialStation };
    resultCache.set(ckey, entry);
    (async () => {
      try {
        const ex = await expandSources(sources);
        const r = await aggregateSearch(ex, keyword, {
          timeout: 18000,
          onSourceDone: (info) => {
            // V1.0.19 第2条：缓存写入不受 alive 限制——从结果页进播放后组件会卸载，
            // 但后台搜索仍须把结果写进模块级缓存，返回时才是搜完的、不再闪一下重搜。
            // 只有 setState 才判断 alive（卸载后 setState 无意义）。
            // v1.0.15 第6条：保留每个源的错误原因，供左侧逐源诊断展示。
            const next = [
              ...entry.doneSources.filter((s) => s.id !== info.sourceId),
              { id: info.sourceId, name: info.sourceName, count: info.count, error: info.error },
            ];
            entry.doneSources = next;
            if (alive) setDoneSources([...next]);
          },
          onPartial: (partial) => {
            entry.items = [...partial];
            if (alive) setItems([...partial]);
          },
        });
        // 最终结果始终写入缓存（即使已卸载），setState 才受 alive 控制
        entry.items = r.items;
        if (alive) setItems(r.items);
        // v1.0.15 第6条：把聚合层 errors（{sourceId, sourceName, message}[]）里
        // 还没记录的源补进逐源诊断；已有 error 的不覆盖。
        if (r.errors?.length) {
          const merged = [...entry.doneSources];
          for (const err of r.errors) {
            const existing = merged.find((s) => s.id === err.sourceId || s.name === err.sourceName);
            if (existing) {
              if (!existing.error) existing.error = err.message;
            } else {
              merged.push({ id: err.sourceId || `err:${err.sourceName}`, name: err.sourceName, count: 0, error: err.message });
            }
          }
          entry.doneSources = merged;
          if (alive) setDoneSources([...merged]);
        }
      } catch {
        /* 搜索失败保留空结果 */
      } finally {
        entry.loading = false;
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [ckey]);

  const shown = useMemo(
    () => (activeSrc === 'all' ? items : items.filter((i) => i.sourceId === activeSrc)),
    [items, activeSrc],
  );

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
