// 手机端搜索结果页：1:1 原型 §7 p-result。真实 aggregateSearch 分片聚合，左侧源列可切换。
import { useEffect, useMemo, useState } from 'react';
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
type ResultCache = {
  items: MediaItem[];
  doneSources: { id: string; name: string; count: number }[];
  loading: boolean;
  activeSrc: string;
};
const resultCache = new Map<string, ResultCache>();
const cacheKey = (keyword: string, sources: SourceConfig[]) =>
  `${keyword}::${sources.map((s) => s.id).sort().join(',')}`;
// 第10条：模块级记住"最近一次主动搜索"的 nonce。PhoneResult 挂载时若 refreshKey 比它新，
// 说明是重新点卡片（要重搜）→ 删缓存；否则是从播放页返回（用缓存）。
let lastAppliedNonce = 0;

export function PhoneResult({
  keyword,
  sources,
  onOpenDetail,
  onBack,
  onSearch,
  resultStyle = 'grid2',
  refreshKey = 0,
}: {
  keyword: string;
  sources: SourceConfig[];
  onOpenDetail: (it: MediaItem) => void;
  onBack: () => void;
  onSearch: () => void;
  resultStyle?: 'grid2' | 'list';
  refreshKey?: number;
}) {
  const ckey = cacheKey(keyword, sources);
  // 第10条：refreshKey 比模块记录新 → 重新点卡片/重新搜索 → 删缓存强制重搜；
  // 否则（从播放页返回，refreshKey 不变）→ 用缓存（第8/14条）。
  const isFreshSearch = refreshKey > lastAppliedNonce;
  if (isFreshSearch) {
    lastAppliedNonce = refreshKey;
    resultCache.delete(ckey);
  }
  const cached = resultCache.get(ckey);
  const [items, setItems] = useState<MediaItem[]>(cached?.items ?? []);
  const [doneSources, setDoneSources] = useState<{ id: string; name: string; count: number }[]>(cached?.doneSources ?? []);
  const [loading, setLoading] = useState(isFreshSearch || !cached ? true : cached.loading);
  const [activeSrc, setActiveSrc] = useState<string>(cached?.activeSrc ?? 'all');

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
    setActiveSrc('all');
    const entry: ResultCache = { items: [], doneSources: [], loading: true, activeSrc: 'all' };
    resultCache.set(ckey, entry);
    (async () => {
      try {
        const ex = await expandSources(sources);
        const r = await aggregateSearch(ex, keyword, {
          timeout: 18000,
          onSourceDone: (info) => {
            if (!alive) return;
            const next = [
              ...entry.doneSources.filter((s) => s.id !== info.sourceId),
              { id: info.sourceId, name: info.sourceName, count: info.count },
            ];
            entry.doneSources = next;
            setDoneSources([...next]);
          },
          onPartial: (partial) => {
            if (!alive) return;
            entry.items = [...partial];
            setItems([...partial]);
          },
        });
        if (alive) {
          entry.items = r.items;
          setItems(r.items);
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
          {doneSources
            .filter((s) => s.count > 0)
            .map((s) => (
              <div key={s.id} className={`src${activeSrc === s.id ? ' on' : ''}`} onClick={() => setActiveSrc(s.id)}>
                <span className="sd" style={{ background: 'var(--accent2)' }} />
                {s.name}
              </div>
            ))}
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
