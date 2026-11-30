// 幕海手机端首页内容：1:1 按定版原型 §7/§8（结构、类名、交互），接真实源数据。
// 外层 .phone/.screen/tabbar/浮层由 PhoneApp 提供；本组件只渲染首页 .page 与站点选择浮层。
// 数据来自 aggregateHomeCached（用户添加的影视源），不内置任何源；genre 归类到剧集/电影/综艺/动漫。
import { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateHomeCached, expandSources, type SourceConfig } from '@/engine';
import type { MediaItem } from '@/engine';
import { gradientFor, initial } from '@/lib/cover';
import { PhoneIcon } from './icons';
import { PhoneEmptyFull } from './PhoneEmpty';

const SECTIONS: { key: string; title: string; match: (g: string) => boolean }[] = [
  { key: 'tv', title: '剧集', match: (g) => /剧|连续剧|电视剧|TV|drama|国产|美剧|日剧|韩剧|泰剧/i.test(g) },
  { key: 'movie', title: '电影', match: (g) => /电影|movie|影片|动作|喜剧|爱情|科幻|恐怖|悬疑/i.test(g) },
  { key: 'variety', title: '综艺', match: (g) => /综艺|variety|真人秀|脱口秀/i.test(g) },
  { key: 'anime', title: '动漫', match: (g) => /动漫|动画|anime|二次元|番剧/i.test(g) },
];

function classify(g: string): string {
  for (const s of SECTIONS) if (s.match(g || '')) return s.key;
  return 'movie';
}

function Poster({ item, onClick }: { item: MediaItem; onClick: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!item.cover) return;
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<string>('fetchimage', { url: item.cover! }))
      .then((d) => alive && d && setImg(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.cover]);
  return (
    <div className="poster" onClick={onClick}>
      <div
        className="art"
        style={img ? { background: `url(${img}) center/cover` } : { background: gradientFor(item.title) }}
      >
        {!img && <span>{initial(item.title)}</span>}
      </div>
      {item.score && <div className="score">★ {item.score}</div>}
      <div className="name">{item.title}</div>
    </div>
  );
}

export function PhoneHome({
  sources,
  onOpenDetail,
  onSearch,
  onOpenSources,
  onAddSource,
  onImportSource,
}: {
  sources: SourceConfig[];
  onOpenDetail: (it: MediaItem) => void;
  onSearch: (q: string) => void;
  onOpenSources: () => void;
  onAddSource: () => void;
  onImportSource: () => void;
}) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [bannerIdx, setBannerIdx] = useState(0);
  const [stations, setStations] = useState<SourceConfig[]>([]);
  const [activeStation, setActiveStation] = useState<string>('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const bannerTimer = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailed(false);
    if (!sources.length) {
      setItems([]);
      setLoading(false);
      return;
    }
    aggregateHomeCached(sources, { timeout: 20000, limit: 60 })
      .then((r) => {
        if (!alive) return;
        setItems(r.items);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setFailed(true);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [sources]);

  useEffect(() => {
    let alive = true;
    if (!sources.length) {
      setStations([]);
      return;
    }
    expandSources(sources, { limit: 60 })
      .then((ex) => alive && setStations(ex))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sources]);

  const groups = useMemo(() => {
    const g: Record<string, MediaItem[]> = { tv: [], movie: [], variety: [], anime: [] };
    const pool = activeStation === 'all' ? items : items.filter((it) => it.sourceId === activeStation);
    for (const it of pool) {
      const key = classify(it.genre || '');
      if (g[key].length < 12) g[key].push(it);
    }
    return g;
  }, [items, activeStation]);

  const banners = useMemo(() => {
    const withCover = items.filter((it) => it.cover).slice(0, 5);
    return withCover.length ? withCover : items.slice(0, 5);
  }, [items]);

  useEffect(() => {
    if (bannerTimer.current) window.clearInterval(bannerTimer.current);
    if (banners.length < 2) return;
    bannerTimer.current = window.setInterval(() => setBannerIdx((i) => (i + 1) % banners.length), 4000);
    return () => {
      if (bannerTimer.current) window.clearInterval(bannerTimer.current);
    };
  }, [banners.length]);

  const banner = banners[bannerIdx];
  const activeStationName =
    activeStation === 'all' ? '全部站点' : (stations.find((s) => s.id === activeStation)?.name ?? '全部站点');

  return (
    <>
      <div className="glow" />
      <div className="hd">
        <div className="home-logo" title="幕海 · 源管理" onClick={onOpenSources}>
          <img className="circle-img" src="/circle.apng" alt="幕海" />
          <span className="circle-ring" />
        </div>
        <div className="ht-search" onClick={() => onSearch('')}>
          <PhoneIcon name="i-search" size={15} />
          <span className="ph">搜索影片、演员</span>
        </div>
        <div className="ht-source" onClick={() => setSheetOpen(true)}>
          <span className="dot" />
          <span className="nm">{activeStationName}</span>
          <PhoneIcon name="i-chev" size={13} />
        </div>
      </div>

      {banner && (
        <div className="banner" onClick={() => onOpenDetail(banner)}>
          <div className="art" />
          <div className="in">
            <span className="tag">官方推荐</span>
            <div className="title">{banner.title}</div>
            <div className="sub">{banner.artist || banner.year || '精彩内容 · 立即观看'}</div>
          </div>
          <div className="dots">
            {banners.map((_, i) => (
              <i key={i} className={i === bannerIdx ? 'on' : ''} />
            ))}
          </div>
        </div>
      )}

      {!sources.length ? (
        // 第8条原型：无源 = 整页引导，没有卡片、没有方块
        <PhoneEmptyFull onAdd={onAddSource} onImport={onImportSource} />
      ) : (
        <>
          {loading && <div className="home-loading">正在加载内容…</div>}
          {failed && <div className="home-loading">内容加载失败，请检查网络或影视源</div>}
          {!loading && !failed && !items.length && (
            <div className="home-loading">该源暂时没有聚合到内容，换个源或稍后重试</div>
          )}
        </>
      )}

      {SECTIONS.map((sec) => (
        <div key={sec.key}>
          {groups[sec.key].length > 0 && (
            <>
              <div className="sec">
                <h3>{sec.title}</h3>
                <span className="more" onClick={() => onSearch(sec.title)}>
                  更多 <PhoneIcon name="i-chev" size={13} />
                </span>
              </div>
              <div className="grid">
                {groups[sec.key].map((it) => (
                  <Poster key={`${it.sourceId}:${it.id}`} item={it} onClick={() => onOpenDetail(it)} />
                ))}
              </div>
            </>
          )}
        </div>
      ))}

      {sheetOpen && (
        <div className="ov show" onClick={() => setSheetOpen(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="handle" />
            <div className="sh">
              <h4>选择站点</h4>
              <span className="x" onClick={() => setSheetOpen(false)}>
                <PhoneIcon name="i-x" size={16} />
              </span>
            </div>
            <div
              className="set-row"
              style={{ cursor: 'pointer' }}
              onClick={() => {
                setActiveStation('all');
                setSheetOpen(false);
              }}
            >
              <span className="lbl">全部站点</span>
              <span className="val">聚合 {activeStation === 'all' && <PhoneIcon name="i-check" size={16} />}</span>
            </div>
            {stations.map((s) => (
              <div
                className="set-row"
                key={s.id}
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setActiveStation(s.id);
                  setSheetOpen(false);
                }}
              >
                <span className="lbl">{s.name}</span>
                <span className="val">
                  {(s as any).parentName || '子站'} {activeStation === s.id && <PhoneIcon name="i-check" size={16} />}
                </span>
              </div>
            ))}
            <div className="btns">
              <button className="btn" onClick={() => setSheetOpen(false)}>
                完成
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
