// TV 搜索页 + 结果页：1:1 原型 §9 p-search / p-result。6列键盘 + 三栏，真源聚合。
import { useEffect, useMemo, useState } from 'react';
import { aggregateSearch, expandSources, type MediaItem, type SourceConfig } from '@/engine';
import { UniCard } from '../common';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const DIGITS = '0123456789'.split('');
const HOT = [
  '两京十五日',
  '哪吒之魔童闹海',
  '庆余年',
  '繁花',
  '狂飙',
  '莲花楼',
  '八仙',
  '唐人街探案',
  '三体',
  '山海情',
  '长风渡',
  '琅琊榜',
];

export function TVSearch({
  history,
  onSearch,
  onClearHistory,
  onRemoteSearch,
}: {
  history: string[];
  onSearch: (kw: string) => void;
  onClearHistory: () => void;
  onRemoteSearch: () => void;
}) {
  const [value, setValue] = useState('');
  const keys = [...LETTERS, ...DIGITS];
  const wallWords = HOT;
  const press = (k: string) => {
    if (k === '搜索') {
      if (!value.trim()) return;
      onSearch(value.trim());
    } else if (k === '清空') setValue('');
    else if (k === '删除') setValue((v) => v.slice(0, -1));
    else if (k === '远程搜索') onRemoteSearch();
    else setValue((v) => v + k);
  };

  return (
    <div className="page show" id="p-search">
      <div className="ph">
        <h2>搜索</h2>
      </div>
      <div className="body-area">
        <div className="search-wrap">
          <div className="sc-col sc-left">
            <div className="sc-title">
              搜索历史{' '}
              <span className="sc-clear" data-f onClick={onClearHistory}>
                清空
              </span>
            </div>
            <div className="hist-box" id="histTags">
              {history.length ? (
                history.map((h) => (
                  <span key={h} className="histag" data-f onClick={() => onSearch(h)}>
                    {h}
                  </span>
                ))
              ) : (
                <div className="hist-empty">暂无搜索历史，搜索后自动记录</div>
              )}
            </div>
          </div>
          <div className="sc-col sc-main">
            <div className="kb-display">
              <span id="kbText">{value}</span>
              <span className="caret" />
            </div>
            <div className="kb-grid" id="kbGrid">
              {keys.map((k) => (
                <div key={k} className="kb-key" data-f onClick={() => press(k)}>
                  {k}
                </div>
              ))}
            </div>
            <div className="kb-fn" id="kbFn">
              <div className="kb-key fn" data-f onClick={() => press('删除')}>
                删除
              </div>
              <div className="kb-key fn" data-f onClick={() => press('清空')}>
                清空
              </div>
              <div className="kb-key fn primary" data-f onClick={() => press('搜索')}>
                搜索
              </div>
              <div className="kb-key fn" data-f onClick={() => press('远程搜索')}>
                远程搜索
              </div>
            </div>
          </div>
          <div className="sc-col sc-right">
            <div className="sc-title">
              <span id="wallTitle">热门搜索</span>
            </div>
            <div id="wallTags">
              {wallWords.map((h) => (
                <span key={h} className="walltag" data-f onClick={() => onSearch(h)}>
                  {h}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TVResult({
  keyword,
  sources,
  onOpenItem,
  onFocusFirst,
}: {
  keyword: string;
  sources: SourceConfig[];
  onOpenItem: (it: MediaItem) => void;
  onFocusFirst?: () => void;
}) {
  const [sites, setSites] = useState<{ id: string; name: string }[]>([]);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [activeSite, setActiveSite] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setSites([]);
    setItems([]);
    setActiveSite(0);
    (async () => {
      try {
        const ex = await expandSources(sources);
        const r = await aggregateSearch(ex, keyword, { timeout: 18000 });
        if (!alive) return;
        const bySource = new Map<string, MediaItem[]>();
        r.items.forEach((it) => bySource.set(it.sourceId, [...(bySource.get(it.sourceId) ?? []), it]));
        setSites([
          { id: 'all', name: '全部' },
          ...Array.from(bySource.entries()).map(([id, list]) => ({
            id,
            name: list[0]?.sourceName || id,
            count: list.length,
          })),
        ]);
        setItems(r.items);
        onFocusFirst?.();
      } catch {
        /* ignore */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword, sources]);

  const shown = useMemo(() => {
    const cur = sites[activeSite];
    if (!cur || cur.id === 'all') return items;
    return items.filter((i) => i.sourceId === cur.id);
  }, [items, sites, activeSite]);

  return (
    <div className="page show" id="p-result">
      <div className="ph">
        <h2>搜索结果：{keyword}</h2>
      </div>
      <div className="result-wrap">
        <div className="src-sites" id="siteList">
          {sites.map((s, i) => (
            <div key={s.id} className={`site${i === activeSite ? ' on' : ''}`} data-f onClick={() => setActiveSite(i)}>
              <span className="sd" style={{ background: i === 0 ? '#8b93a7' : '#5b8cff' }} />
              {s.name}
              {(s as any).count != null && <span className="cnt">{(s as any).count}</span>}
            </div>
          ))}
        </div>
        <div className="result-list">
          <div className="uni-grid" id="resGrid">
            {shown.map((it, i) => (
              <UniCard key={`${it.sourceId}:${it.id}:${i}`} item={it} index={i} onClick={() => onOpenItem(it)} />
            ))}
            {!loading && !shown.length && (
              <div className="hist-empty" style={{ gridColumn: '1/-1' }}>
                没有找到相关资源
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
