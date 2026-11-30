// 幕海手机端首页：1:1 按定版原型 §7/§8 重写（结构、类名、交互），接真实源数据。
// 数据来自 aggregateHomeCached（用户添加的影视源），不内置任何源；genre 归类到剧集/电影/综艺/动漫。
import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { aggregateHomeCached, expandSources, type SourceConfig } from '@/engine';
import type { MediaItem } from '@/engine';
import { gradientFor, initial } from '@/lib/cover';
import { useSettings } from '@/lib/settings';
import { PhoneIcon, PhoneIconDefs } from './icons';

const SECTIONS: { key: string; title: string; match: (g: string) => boolean }[] = [
  { key: 'tv', title: '剧集', match: (g) => /剧|连续剧|电视剧|TV|drama|国产|美剧|日剧|韩剧|泰剧/i.test(g) },
  { key: 'movie', title: '电影', match: (g) => /电影|movie|影片|动作|喜剧|爱情|科幻|恐怖|悬疑/i.test(g) },
  { key: 'variety', title: '综艺', match: (g) => /综艺|variety|真人秀|脱口秀/i.test(g) },
  { key: 'anime', title: '动漫', match: (g) => /动漫|动画|anime|二次元|番剧/i.test(g) },
];

function classify(g: string): string {
  for (const s of SECTIONS) if (s.match(g || '')) return s.key;
  // 未标注类型的条目按标题兜底归入电影，保证每类都有内容
  return 'movie';
}

function Poster({ item, onClick }: { item: MediaItem; onClick: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!item.cover) return;
    invoke<string>('fetchimage', { url: item.cover })
      .then((d) => alive && setImg(d))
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

export type PhoneTab = 'home' | 'live' | 'history' | 'settings';

export function PhoneHome({
  sources,
  onOpenDetail,
  onSearch,
  onOpenSources,
  onTab,
}: {
  sources: SourceConfig[];
  onOpenDetail: (it: MediaItem) => void;
  onSearch: (q: string) => void;
  onOpenSources: () => void;
  onTab: (t: PhoneTab) => void;
}) {
  const { settings } = useSettings();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [bannerIdx, setBannerIdx] = useState(0);
  const [stations, setStations] = useState<SourceConfig[]>([]);
  const [activeStation, setActiveStation] = useState<string>('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const bannerTimer = useRef<number | null>(null);

  // 热数据：真实源聚合首页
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

  // 站点列表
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

  // 四分类（按 activeStation 过滤）
  const groups = useMemo(() => {
    const g: Record<string, MediaItem[]> = { tv: [], movie: [], variety: [], anime: [] };
    const pool = activeStation === 'all' ? items : items.filter((it) => it.sourceId === activeStation);
    for (const it of pool) {
      const key = classify(it.genre || '');
      if (g[key].length < 12) g[key].push(it);
    }
    return g;
  }, [items, activeStation]);

  // banner：取评分最高/有封面的前几部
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
  const themeClass =
    settings.themeColor === 'green' ? ' theme-green' : settings.themeColor === 'blue' ? ' theme-blue' : '';

  return (
    <div className={`phone home-phone${themeClass}`}>
      <PhoneIconDefs />
      <div className="screen">
        <div className="page show" id="p-home">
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

          {loading && <div className="home-loading">正在加载内容…</div>}
          {failed && <div className="home-loading">内容加载失败，请检查网络或影视源</div>}
          {!loading && !failed && !items.length && <div className="home-loading">还没有影视源，点左上角图标添加</div>}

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
        </div>
      </div>

      {/* 底部 Tab（定版 §7：首页/直播/历史/设置，固定紫蓝） */}
      <div className="tabbar">
        <button className="on" onClick={() => onTab('home')}>
          <PhoneIcon name="i-home" />
          <span>首页</span>
        </button>
        <button onClick={() => onTab('live')}>
          <PhoneIcon name="i-live" />
          <span>直播</span>
        </button>
        <button onClick={() => onTab('history')}>
          <PhoneIcon name="i-history" />
          <span>历史</span>
        </button>
        <button onClick={() => onTab('settings')}>
          <PhoneIcon name="i-settings" />
          <span>设置</span>
        </button>
      </div>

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
    </div>
  );
}
