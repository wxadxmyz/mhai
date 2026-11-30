// 桌面首页（定版 §11）：4 个分类，每个一行5个、两行10张竖卡。
// 接真实源首页聚合 aggregateHomeCached；无源时由上层切到无源页，这里负责有源内容。
import { useEffect, useMemo, useState } from 'react';
import { aggregateHomeCached, MediaItem } from '../../engine';
import { SourceConfig } from '../../engine';
import { PosterCard } from '../components/PosterCard';

const HOME_CATS = ['剧集', '电影', '综艺', '动漫'] as const;

/** 把源返回的 genre/备注归类到四个定版分类；无法判断的按标题关键词猜，仍不行归"电影"。 */
function classify(item: MediaItem): (typeof HOME_CATS)[number] {
  const g = `${item.genre ?? ''} ${item.artist ?? ''} ${(item.raw as any)?.vod_class ?? ''}`;
  if (/剧集|电视剧|连续剧|剧|tv/i.test(g)) return '剧集';
  if (/综艺|真人秀|variety/i.test(g)) return '综艺';
  if (/动漫|动画|anime|卡通/i.test(g)) return '动漫';
  if (/电影|影片|movie|正片/i.test(g)) return '电影';
  const eps = item.episodes?.length ?? 0;
  if (eps > 1) return '剧集';
  return '电影';
}

export function HomeView({
  sources,
  onOpenDetail,
  onSearch,
}: {
  sources: SourceConfig[];
  onOpenDetail: (item: MediaItem) => void;
  onSearch: () => void;
}) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    aggregateHomeCached(sources, { timeout: 20000, onPartial: (part) => alive && setItems([...part]) })
      .then((r) => {
        if (!alive) return;
        setItems(r.items);
        setLoading(false);
      })
      .catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sources]);

  const grouped = useMemo(() => {
    const map: Record<string, MediaItem[]> = { 剧集: [], 电影: [], 综艺: [], 动漫: [] };
    for (const it of items) map[classify(it)].push(it);
    return map;
  }, [items]);

  return (
    <div id="p-home-content">
      {loading && items.length === 0 && <div className="d-empty">正在加载源首页推荐…</div>}
      {!loading && items.length === 0 && (
        <div className="d-empty">
          源已添加，但首页暂无推荐内容。可点右上角搜索查找影片。
          <div style={{ marginTop: 16 }}>
            <button className="d-btn-primary" onClick={onSearch}>
              去搜索
            </button>
          </div>
        </div>
      )}
      {HOME_CATS.map((cat) => {
        const arr = grouped[cat];
        if (!arr.length) return null;
        // 定版：每个分类固定两行 10 张，不足循环补足
        const list = Array.from({ length: 10 }, (_, i) => arr[i % arr.length]);
        return (
          <div className="d-hrow" key={cat}>
            <div className="d-sec-head">
              <span className="d-bar" />
              <h2>{cat}</h2>
              <span className="d-more" onClick={onSearch}>
                查看全部 ›
              </span>
            </div>
            <div className="d-cardgrid d-home-grid">
              {list.map((m, i) => (
                <PosterCard key={`${m.id}-${i}`} item={m} onOpen={onOpenDetail} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
