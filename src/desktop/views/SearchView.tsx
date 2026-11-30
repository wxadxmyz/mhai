// 桌面端搜索页（定版 §11）：搜索历史 + 热门关键词 + 结果网格。
// 接真实 aggregateSearch 跨源搜索；空值不跳转、只 toast（对齐定版）。
// 热门关键词来自云端词库（hot.json?suggest=1，每日更新），失败回退历史词。
import { useEffect, useState } from 'react';
import { aggregateSearch, MediaItem, SourceConfig } from '@/engine';
import { PosterCard } from '@/desktop/components/PosterCard';
import { fetchCloudSuggestNames } from '@/lib/suggestIndex';
import { toast } from '@/lib/toast';

export function SearchView({
  sources,
  history,
  initialQuery,
  onAddSearch,
  onClearHistory,
  onOpenDetail,
}: {
  sources: SourceConfig[];
  history: string[];
  initialQuery?: string;
  onAddSearch: (kw: string) => void;
  onClearHistory: () => void;
  onOpenDetail: (item: MediaItem) => void;
}) {
  const [kw, setKw] = useState(initialQuery ?? '');
  const [results, setResults] = useState<MediaItem[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [hotWords, setHotWords] = useState<string[]>([]);

  // 云端热门词库（12h 缓存）异步加载，失败则热门区回退历史词。
  useEffect(() => {
    let alive = true;
    fetchCloudSuggestNames()
      .then((names) => alive && names.length && setHotWords(names.slice(0, 8)))
      .catch(() => {
        /* 回退历史词 */
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (initialQuery) {
      setKw(initialQuery);
      doSearch(initialQuery);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const doSearch = async (q?: string) => {
    const key = (q ?? kw).trim();
    if (!key) {
      toast('请输入搜索内容');
      return;
    }
    setKw(key);
    onAddSearch(key);
    setSearched(true);
    setLoading(true);
    setResults([]);
    try {
      const r = await aggregateSearch(sources, key, {
        onPartial: (items) => setResults([...items]),
      });
      setResults(r.items);
    } catch {
      /* 保留已到达的部分结果 */
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="d-search-page">
      <div className="d-search-box">
        <div className="d-field">
          <svg className="d-i">
            <use href="#i-search" />
          </svg>
          <input
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && doSearch()}
            placeholder="输入片名，回车搜索"
          />
        </div>
        <button className="d-btn-primary" onClick={() => doSearch()}>
          搜索
        </button>
      </div>

      {!searched && (
        <>
          <div className="d-sec-head">
            <span className="d-bar" />
            <h2>搜索历史</h2>
            <span className="d-more" onClick={onClearHistory}>
              清空
            </span>
          </div>
          <div className="d-chipset">
            {history.length ? (
              history.map((h) => (
                <span className="d-chip" key={h} onClick={() => doSearch(h)}>
                  {h}
                </span>
              ))
            ) : (
              <span style={{ color: 'var(--muted)', fontSize: '.8rem' }}>暂无历史</span>
            )}
          </div>
          <div className="d-sec-head">
            <span className="d-bar" />
            <h2>热门搜索</h2>
          </div>
          <div className="d-chipset">
            {(hotWords.length ? hotWords : history.slice(0, 8)).map((h, i) => (
              <span className="d-chip d-hot" key={h} onClick={() => doSearch(h)}>
                <b>{i + 1}</b>
                {h}
              </span>
            ))}
          </div>
        </>
      )}

      {searched && (
        <>
          <div className="d-result-head">{loading ? '搜索中…' : `找到 ${results.length} 个与「${kw}」相关的结果`}</div>
          <div className="d-cardgrid">
            {results.map((m, i) => (
              <PosterCard key={`${m.id}-${i}`} item={m} onOpen={onOpenDetail} />
            ))}
          </div>
          {!loading && results.length === 0 && (
            <div className="d-empty" style={{ gridColumn: '1/-1' }}>
              没有找到相关内容，换个关键词试试
            </div>
          )}
        </>
      )}
    </div>
  );
}
