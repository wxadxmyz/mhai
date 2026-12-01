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

export function PhoneResult({
  keyword,
  sources,
  onOpenDetail,
  onBack,
  onSearch,
  resultStyle = 'grid2',
}: {
  keyword: string;
  sources: SourceConfig[];
  onOpenDetail: (it: MediaItem) => void;
  onBack: () => void;
  onSearch: () => void;
  resultStyle?: 'grid2' | 'list';
}) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [doneSources, setDoneSources] = useState<{ id: string; name: string; count: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSrc, setActiveSrc] = useState<string>('all');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setItems([]);
    setDoneSources([]);
    setActiveSrc('all');
    (async () => {
      try {
        const ex = await expandSources(sources);
        const r = await aggregateSearch(ex, keyword, {
          timeout: 18000,
          onSourceDone: (info) => {
            if (!alive) return;
            setDoneSources((prev) => [
              ...prev.filter((s) => s.id !== info.sourceId),
              { id: info.sourceId, name: info.sourceName, count: info.count },
            ]);
          },
          onPartial: (partial) => alive && setItems([...partial]),
        });
        if (alive) setItems(r.items);
      } catch {
        /* 搜索失败保留空结果 */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [keyword, sources]);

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
          {shown.map((it, i) => (
            <ResCard key={`${it.sourceId}:${it.id}:${i}`} item={it} onClick={() => onOpenDetail(it)} />
          ))}
          {!loading && !shown.length && <div className="home-loading">没有找到相关资源</div>}
        </div>
      </div>
    </div>
  );
}
