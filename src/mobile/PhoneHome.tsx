// 幕海手机端首页：固定展示 hot.json 热门数据（剧集/电影/综艺/动漫各 6 张，一行 3 个）。
// 数据来源 wu2000.top/hot.json（豆瓣每日热榜），与用户是否添加影视源无关——加源后首页不变样。
// 卡片点击分流：有源 → 搜索结果页；无源 → 搜索页（页内引导添加源链接）。
import { useEffect, useMemo, useState } from 'react';
import { expandSources, type SourceConfig } from '@/engine';
import { fetchHot, cacheReadStale, type HotData, type HotItem } from '@/lib/hot';
import { gradientFor, initial } from '@/lib/cover';
import { useRemoteImg } from './common';
import { PhoneIcon } from './icons';
import { recordSourceError } from '@/lib/sourceErrorLog';

const SECTIONS: { key: keyof HotData['categories']; title: string }[] = [
  { key: 'tv', title: '剧集' },
  { key: 'movie', title: '电影' },
  { key: 'variety', title: '综艺' },
  { key: 'anime', title: '动漫' },
];

// V1.0.20 第3条：比较两份热榜「实际展示出来」的内容是否一致。
// V1.0.19 只比片名，导致 Worker 换了海报(pic)/评分(rating)/banner 时仍替换 state → 回前台卡片闪。
// 现在比所有会渲染到屏幕的字段（片名/海报/评分/banner 的图与名），但忽略 updated/note 等
// 纯元数据——那些变了不影响画面，不该触发重渲染。展示内容一字不差才认为相同、不替换。
function sameHotContent(a: HotData, b: HotData): boolean {
  const shown = (d: HotData) => {
    const item = (x: HotItem) => `${x.name}|${x.pic ?? ''}|${x.rating ?? ''}`;
    const cats = SECTIONS.map((s) =>
      (d.categories?.[s.key] ?? []).slice(0, 6).map(item).join('|'),
    ).join('||');
    const banner = (d.banner ?? []).map(item).join('|');
    return cats + '##' + banner;
  };
  return shown(a) === shown(b);
}

function Poster({ item, onClick }: { item: HotItem; onClick: () => void }) {
  // 第6条(v1.0.9)：改用 useRemoteImg 的模块级缓存——首次加载后同 URL 不再重拉，
  // 从别的界面返回首页卡片直接命中缓存，封面不再闪回渐变/重新加载。
  const img = useRemoteImg(item.pic);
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
  activeStation = 'all',
  onStationChange,
}: {
  sources: SourceConfig[];
  onCardClick: (q: string) => void;
  onSearchOpen: () => void;
  onOpenSources: () => void;
  posterStyle?: 'grid3' | 'grid2' | 'list';
  // V1.0.19 第12条：选中的站点提升到 PhoneApp 持有，返回首页保留、搜索时透传给结果页过滤
  activeStation?: string;
  onStationChange?: (id: string) => void;
}) {
  // 首帧优先用缓存热榜，避免白屏；后台静默刷新。加载中不再显示长方形占据框。
  const [hotData, setHotData] = useState<HotData | null>(() => cacheReadStale());

  useEffect(() => {
    let alive = true;
    fetchHot()
      .then((d) => {
        if (!alive || !d) return;
        // V1.0.19 第9条：回前台再进软件闪一下首页卡片——首帧用 cacheReadStale() 渲染，
        // 这里 fetchHot() 返回后无条件 setHotData(d)，即使内容完全相同也触发重渲染/卡片跳变。
        // 比较四板块片名序列，一致就不替换，消除回前台的闪动。
        setHotData((prev) => {
          if (prev && sameHotContent(prev, d)) return prev;
          return d;
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 站点抽屉：保留点击「全部站点」弹出的交互（UI 原型里有）。
  const [stations, setStations] = useState<SourceConfig[]>([]);
  const [stationNonce, setStationNonce] = useState(0); // V1.0.20 第7条：手动刷新站点
  const [sheetOpen, setSheetOpen] = useState(false);
  // V1.0.19 第12条：activeStation 由 PhoneApp 受控，切页不丢、返回保留
  const setActiveStation = (id: string) => onStationChange?.(id);
  const activeStationName =
    activeStation === 'all' ? '全部站点' : (stations.find((s) => s.id === activeStation)?.name ?? '全部站点');

  // V1.0.20 第7条：站点抽屉要列出「所有站点名」。原来只展开一次 tvbox 聚合源，
  //   真机上原生 fetch 偶发失败/超时 → expandSources 回退成父源本身（只剩 gitee 一个）。
  //   现在：展开结果只有 1 个 yet 源是 tvbox 聚合源时，延迟重试一次，并把失败原因写进
  //   开发者面板的源错误区，用户能直接看到「站点展开失败」而不是莫名其妙只剩一个。
  useEffect(() => {
    let alive = true;
    if (!sources.length) {
      setStations([]);
      return;
    }
    const load = (retry: boolean) => {
      expandSources(sources, { limit: 60 })
        .then((ex) => {
          if (!alive) return;
          setStations(ex);
          // 展开只回退成 1 个 tvbox 父源，说明聚合配置拉取失败 → 重试一次 + 记日志
          if (!retry && ex.length === 1 && sources.some((s) => s.type === 'tvbox')) {
            recordSourceError('rule', '站点列表只展开出 1 个源，可能聚合配置拉取失败，正在重试', '站点展开', '重试');
            window.setTimeout(() => alive && load(true), 800);
          }
        })
        .catch((e) => {
          if (!alive) return;
          recordSourceError('rule', '站点展开失败：' + String(e?.message ?? e), '站点展开', '展开');
        });
    };
    load(false);
    return () => {
      alive = false;
    };
  }, [sources, stationNonce]);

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
              {/* V1.0.20 第7条：手动刷新站点列表（聚合源拉取失败时可重试） */}
              <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => setStationNonce((n) => n + 1)}>
                刷新
              </button>
            </div>
            <div className="set-row muted sm" style={{ padding: '4px 0' }}>
              共 {stations.length} 个站点 · 选中后搜索只显示该站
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
