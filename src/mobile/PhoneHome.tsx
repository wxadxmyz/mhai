// 幕海手机端首页：固定展示 hot.json 热门数据（剧集/电影/综艺/动漫各 6 张，一行 3 个）。
// 数据来源 wu2000.top/hot.json（豆瓣每日热榜），与用户是否添加影视源无关——加源后首页不变样。
// 卡片点击分流：有源 → 搜索结果页；无源 → 搜索页（页内引导添加源链接）。
import { useEffect, useMemo, useState } from 'react';
import { expandSources, type SourceConfig } from '@/engine';
import { fetchHot, cacheReadStale, type HotData, type HotItem } from '@/lib/hot';
import { gradientFor, initial } from '@/lib/cover';
import { PhoneIcon } from './icons';

const SECTIONS: { key: keyof HotData['categories']; title: string }[] = [
  { key: 'tv', title: '剧集' },
  { key: 'movie', title: '电影' },
  { key: 'variety', title: '综艺' },
  { key: 'anime', title: '动漫' },
];

function Poster({ item, onClick }: { item: HotItem; onClick: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!item.pic) return;
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<string>('fetchimage', { url: item.pic! }))
      .then((d) => alive && d && setImg(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.pic]);
  return (
    <div className="poster" onClick={onClick}>
      <div
        className="art"
        style={img ? { background: `url(${img}) center/cover` } : { background: gradientFor(item.name) }}
      >
        {!img && <span>{initial(item.name)}</span>}
      </div>
      {item.rating ? <div className="score">★ {item.rating}</div> : null}
      <div className="name">{item.name}</div>
    </div>
  );
}

export function PhoneHome({
  sources,
  onCardClick,
  onSearchOpen,
  onOpenSources,
  posterStyle = 'grid3',
}: {
  sources: SourceConfig[];
  onCardClick: (q: string) => void;
  onSearchOpen: () => void;
  onOpenSources: () => void;
  posterStyle?: 'grid3' | 'grid2' | 'list';
}) {
  // 首帧优先用缓存热榜，避免白屏；后台静默刷新。加载中不再显示长方形占据框。
  const [hotData, setHotData] = useState<HotData | null>(() => cacheReadStale());

  useEffect(() => {
    let alive = true;
    fetchHot()
      .then((d) => {
        if (alive && d) setHotData(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 站点抽屉：保留点击「全部站点」弹出的交互（UI 原型里有）。
  const [stations, setStations] = useState<SourceConfig[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [activeStation, setActiveStation] = useState<string>('all');
  const activeStationName =
    activeStation === 'all' ? '全部站点' : (stations.find((s) => s.id === activeStation)?.name ?? '全部站点');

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

  const sections = useMemo(
    () =>
      SECTIONS.map((sec) => ({
        ...sec,
        list: (hotData?.categories[sec.key] ?? []).slice(0, 6),
      })).filter((sec) => sec.list.length > 0),
    [hotData],
  );

  return (
    <>
      <div className="glow" />
      <div className="hd">
        <div className="home-logo" title="幕海 · 源管理" onClick={onOpenSources}>
          <img className="circle-img" src="/circle.apng" alt="幕海" />
          <span className="circle-ring" />
        </div>
        <div className="ht-search" onClick={onSearchOpen}>
          <PhoneIcon name="i-search" size={15} />
          <span className="ph">搜索影片、演员</span>
        </div>
        <div className="ht-source" onClick={() => setSheetOpen(true)}>
          <span className="dot" />
          <span className="nm">{activeStationName}</span>
          <PhoneIcon name="i-chev" size={13} />
        </div>
      </div>

      {sections.map((sec) => (
        <div key={sec.key}>
          <div className="sec">
            <h3>{sec.title}</h3>
          </div>
          <div className={`grid${posterStyle === 'list' ? ' grid-list' : posterStyle === 'grid2' ? ' grid-2' : ''}`}>
            {sec.list.map((it) => (
              <Poster key={it.id} item={it} onClick={() => onCardClick(it.name)} />
            ))}
          </div>
        </div>
      ))}

      {sheetOpen && (
        <div className="ov show" onClick={() => setSheetOpen(false)}>
          <div className="sheet sheet-third" onClick={(e) => e.stopPropagation()}>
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
            {!stations.length && (
              <div className="set-row">
                <span className="lbl muted">还没有影视源，添加后可选站点</span>
              </div>
            )}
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
