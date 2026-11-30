// TV 首页 + 无源页：1:1 原型 §9 p-home / p-nosrc。真源聚合，5列卡片，遥控器分类切换。
import { useEffect, useMemo, useState } from 'react';
import { aggregateHomeCached, type MediaItem, type SourceConfig } from '@/engine';
import { TVTopBar, UniCard } from '../common';
import { focusEl } from '../focus';

function matchCat(g: string, cat: string): boolean {
  if (cat === '首页') return true;
  if (cat === '剧集') return /剧|连续剧|电视剧|TV|drama|国产|美剧|日剧|韩剧/i.test(g);
  if (cat === '电影') return /电影|movie|动作|喜剧|爱情|科幻|恐怖|悬疑/i.test(g);
  if (cat === '综艺') return /综艺|variety|真人秀|脱口秀/i.test(g);
  if (cat === '动漫') return /动漫|动画|anime|二次元|番剧/i.test(g);
  return false;
}

export function HomeTV({
  sources,
  hasSource,
  clock,
  onOpenItem,
  onGo,
}: {
  sources: SourceConfig[];
  hasSource: boolean;
  clock: string;
  onOpenItem: (it: MediaItem) => void;
  onGo: (p: string) => void;
}) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [cat, setCat] = useState('首页');

  useEffect(() => {
    let alive = true;
    if (!sources.length) {
      setItems([]);
      return;
    }
    aggregateHomeCached(sources, { timeout: 20000, limit: 100 })
      .then((r) => alive && setItems(r.items))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [sources]);

  const shown = useMemo(() => {
    const pool = items.filter((it) => matchCat(it.genre || '', cat));
    return (pool.length ? pool : items).slice(0, 20);
  }, [items, cat]);

  useEffect(() => {
    if (!hasSource || cat !== '首页' || !shown.length) return;
    const t = window.setTimeout(() => focusEl(document.querySelector<HTMLElement>('#homeList [data-f]')), 60);
    return () => window.clearTimeout(t);
  }, [hasSource, cat, shown.length]);

  if (!hasSource) {
    return (
      <div className="page show" id="p-nosrc">
        <TVTopBar hasSource={false} clock={clock} activeCat="首页" onCat={() => {}} onGo={onGo} />
        <div className="nosrc-center">
          <div className="nosrc-msg">当前暂无可用源</div>
          <div className="nosrc-add" data-f onClick={() => onGo('settings')}>
            ＋ 添加源
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page show" id="p-home">
      <TVTopBar
        hasSource
        clock={clock}
        activeCat={cat}
        onCat={(c) => {
          setCat(c);
        }}
        onGo={onGo}
      />
      <div className="list-scroll uni-grid" id="homeList">
        {shown.map((it, i) => (
          <UniCard key={`${it.sourceId}:${it.id}:${i}`} item={it} index={i} onClick={() => onOpenItem(it)} />
        ))}
        {!shown.length && (
          <div className="hist-empty" style={{ gridColumn: '1/-1' }}>
            还没有内容，请先在设置里添加影视源
          </div>
        )}
      </div>
    </div>
  );
}
