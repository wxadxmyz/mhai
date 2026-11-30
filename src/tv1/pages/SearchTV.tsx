// TV 搜索页 + 结果页：1:1 原型 §9 p-search / p-result。6列键盘 + 三栏，真源聚合。
// 热门墙词库来自云端（hot.json?suggest=1，每日更新），失败用内置经典片名兜底。
import { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateSearch, expandSources, type MediaItem, type SourceConfig } from '@/engine';
import { buildPinyinIndex, matchPinyin } from '@/lib/pinyinSearch';
import { fetchCloudSuggestNames } from '@/lib/suggestIndex';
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
  const [allNames, setAllNames] = useState<string[]>(HOT);
  const keys = [...LETTERS, ...DIGITS];
  // 云端词库（12h 缓存）异步加载，失败用内置热门词兜底；同时并入搜索历史。
  useEffect(() => {
    let alive = true;
    fetchCloudSuggestNames()
      .then((names) => {
        if (!alive) return;
        setAllNames(names.length ? Array.from(new Set([...names, ...HOT])) : HOT);
      })
      .catch(() => {
        /* 保留内置 HOT */
      });
    return () => {
      alive = false;
    };
  }, []);

  // 右侧墙：无输入显示热门词；输入字母/数字时按拼音首字母/名称/子序列实时联想。
  const pinyinIndex = useMemo(() => buildPinyinIndex(allNames), [allNames]);
  const wallWords = useMemo(() => {
    const q = value.trim();
    if (!q) return allNames.slice(0, 12);
    return matchPinyin(q, pinyinIndex).slice(0, 12);
  }, [value, allNames, pinyinIndex]);
  const wallTitle = value.trim() ? `相关推荐（${value.trim()}）` : '热门搜索';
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
              <span id="wallTitle">{wallTitle}</span>
            </div>
            <div id="wallTags">
              {wallWords.length ? (
                wallWords.map((h) => (
                  <span key={h} className="walltag" data-f onClick={() => onSearch(h)}>
                    {h}
                  </span>
                ))
              ) : (
                <span className="wall-empty">无匹配片名，按「搜索」全站查找</span>
              )}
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
  const [sites, setSites] = useState<{ id: string; name: string; count?: number; done?: boolean }[]>([]);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [activeSite, setActiveSite] = useState(0);
  const [loading, setLoading] = useState(true);
  const focusedOnce = useRef(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setSites([{ id: 'all', name: '全部' }]);
    setItems([]);
    setActiveSite(0);
    focusedOnce.current = false;
    (async () => {
      try {
        const ex = await expandSources(sources);
        // 谁先搜到就先显示谁：onPartial 实时刷新卡片，onSourceDone 逐个点亮左侧子站。
        // 与老仓库 SearchView 同一机制，慢源不阻塞快源。
        const r = await aggregateSearch(ex, keyword, {
          timeout: 18000,
          onPartial: (partial) => {
            if (!alive) return;
            setItems([...partial]);
            // 子站列表按实际返回结果逐步补齐（快的先出现），统计每个源的真实条数
            const counted = new Map<string, { name: string; count: number }>();
            partial.forEach((it) => {
              const p = counted.get(it.sourceId) ?? { name: it.sourceName || it.sourceId, count: 0 };
              p.count += 1;
              counted.set(it.sourceId, p);
            });
            setSites((prev) => {
              const doneMap = new Map(prev.filter((s) => s.done).map((s) => [s.id, s]));
              return [
                { id: 'all', name: '全部' },
                ...Array.from(counted.entries()).map(([id, v]) => ({
                  id,
                  name: v.name,
                  count: v.count,
                  done: doneMap.get(id)?.done ?? false,
                })),
              ];
            });
            if (!focusedOnce.current && partial.length) {
              focusedOnce.current = true;
              onFocusFirst?.();
            }
          },
          onSourceDone: (info) => {
            if (!alive) return;
            // 搜完的源：即使 0 结果也出现（标记完成，count 0），未完成的源不占位。
            setSites((prev) => {
              const exists = prev.find((s) => s.id === info.sourceId);
              const row = {
                id: info.sourceId,
                name: info.sourceName,
                count: info.count,
                done: true,
              };
              if (exists) return prev.map((s) => (s.id === info.sourceId ? { ...s, ...row } : s));
              return [...prev, row];
            });
          },
        });
        if (!alive) return;
        setItems(r.items);
        if (!focusedOnce.current) {
          focusedOnce.current = true;
          onFocusFirst?.();
        }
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
              <span
                className="sd"
                style={{ background: i === 0 ? '#8b93a7' : s.done === false && loading ? '#f0a742' : '#5b8cff' }}
              />
              {s.name}
              {s.count != null && <span className="cnt">{s.count}</span>}
              {s.done === false && loading && s.id !== 'all' && (
                <span className="cnt" title="搜索中" style={{ opacity: 0.6 }}>
                  …
                </span>
              )}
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
