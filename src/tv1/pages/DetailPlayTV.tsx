// TV 详情 + 加载 + 播放：1:1 原型 §9 p-detail / p-loading / p-play。真源详情 + HLS 播放。
import { useEffect, useMemo, useRef, useState } from 'react';
import { createSource, findSourceConfig, type MediaItem, type SourceConfig } from '@/engine';
import { resolvePlay } from '@/lib/player';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { fmtClock } from '@/mobile/common';
import { focusEl } from '../focus';
import { useDanmakuText } from '@/lib/useDanmaku';
import { DanmakuLayer } from '@/shared/components/Danmaku';

const SPEEDS = ['0.75', '1.0', '1.25', '1.5', '2.0'];
const SIZES = ['默认', '16:9', '4:3', '填充', '原始'];

export function TVDetail({
  item,
  sources,
  onPlay,
  onFav,
  toast,
}: {
  item: MediaItem;
  sources: SourceConfig[];
  onPlay: (it: MediaItem, epIndex: number) => void;
  onFav: () => void;
  toast: (m: string) => void;
}) {
  const [detail, setDetail] = useState<MediaItem>(item);
  const [lineIdx, setLineIdx] = useState(0);
  const [curEp, setCurEp] = useState(1);
  const groups = useMemo(() => {
    const g = item.raw?.lineGroups as { name: string; url: string }[][] | undefined;
    return g && g.length ? g : [item.episodes ?? []];
  }, [item]);
  const lineNames = ['默认线路', '备用线路', '轮播线路', '咪视界'];
  const totalEps = Math.max(1, groups[lineIdx]?.length || item.episodes?.length || 40);

  useEffect(() => {
    let alive = true;
    const cfg = findSourceConfig(sources, item.sourceId);
    if (cfg) {
      const src = createSource(cfg);
      if (src.getDetail) {
        src
          .getDetail(item.id)
          .then((d) => {
            if (!alive || !d) return;
            setDetail({ ...item, ...d, id: item.id, sourceId: item.sourceId, raw: { ...item.raw, ...d.raw } });
          })
          .catch(() => {});
      }
    }
    return () => {
      alive = false;
    };
  }, [item, sources]);

  const play = (epIdx: number) => {
    const ep = groups[lineIdx]?.[epIdx];
    const playing: MediaItem = { ...detail, playUrl: ep?.url || detail.playUrl };
    onPlay(playing, epIdx);
  };

  return (
    <div className="page show" id="p-detail">
      <div className="body-area">
        <div className="dt-wrap">
          <div className="dt-main">
            <div className="dt-left">
              <div className="pwin" data-f onClick={() => play(curEp - 1)}>
                <div className="play-ico">
                  <svg viewBox="0 0 24 24">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </div>
              </div>
            </div>
            <div className="dt-right">
              <h1>{detail.title}</h1>
              <div className="dt-meta-row">
                <div>
                  <b>来源</b>
                  <span className="gold">{detail.sourceName || '影视源'} · 多线</span>
                </div>
                <div>
                  <b>演员</b>
                  {detail.artist || '—'}
                </div>
                <div>
                  <b>导演</b>
                  {detail.desc ? detail.desc.slice(0, 30) : '—'}
                </div>
              </div>
              <div className="dt-desc">
                <span className="lbl">内容简介</span>
                {detail.desc || '暂无简介'}
              </div>
              <div className="dt-fn">
                <button className="primary" data-f onClick={() => play(curEp - 1)}>
                  播放
                </button>
                <button data-f onClick={() => toast('已倒序排列选集')}>
                  倒序
                </button>
                <button data-f onClick={onFav}>
                  加入收藏
                </button>
              </div>
            </div>
          </div>
          <div className="dt-block">
            <div className="seg-row" id="lineSeg">
              {lineNames.map((l, i) => (
                <div
                  key={l}
                  className={`seg${i === lineIdx ? ' on' : ''}`}
                  data-f
                  onClick={() => {
                    setLineIdx(i);
                    toast(`已切到 ${l}`);
                  }}
                >
                  {l}
                </div>
              ))}
            </div>
          </div>
          <div className="dt-block eps-block">
            <div className="eps-scroll">
              <div className="eps-grid" id="dEps">
                {Array.from({ length: totalEps }, (_, i) => (
                  <button
                    key={i}
                    data-f
                    className={curEp === i + 1 ? 'on' : ''}
                    onClick={() => {
                      setCurEp(i + 1);
                      play(i);
                    }}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TVLoading({ onDone }: { onDone: () => void }) {
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useEffect(() => {
    // 用 ref 固定回调：TVApp 时钟每秒重渲染会重建 onDone 引用，若作为依赖会不断重置定时器导致永远卡在加载页。
    const t = window.setTimeout(() => doneRef.current(), 1200);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="page show" id="p-loading">
      <div className="loading-wrap">
        <div className="spin" />
        <p id="loadTxt">正在解析播放地址…</p>
      </div>
    </div>
  );
}

export function TVPlay({
  item,
  sources,
  onBack,
  toast,
}: {
  item: MediaItem;
  sources: SourceConfig[];
  onBack: () => void;
  toast: (m: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(true);
  const [pct, setPct] = useState(34);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [sizeIdx, setSizeIdx] = useState(0);
  const [danmuOn, setDanmuOn] = useState(true);
  const { items: danmuItems } = useDanmakuText(item.title, danmuOn);
  const [headMark, setHeadMark] = useState(false);
  const [tailMark, setTailMark] = useState(false);
  const [epsOpen, setEpsOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const hideTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const videoEl = videoRef.current;
    resolvePlay(item, sources)
      .then((r) => {
        if (!alive || !r.playUrl || !videoEl) return;
        attachHlsWithBackend(videoEl, r.playUrl, {
          headers: r.raw?.headers as Record<string, string> | undefined,
          onError: () => toast('该线路无法播放'),
        });
        videoEl.play().catch(() => {});
      })
      .catch((e: any) => toast(e?.message || '解析失败'));
    return () => {
      alive = false;
      if (videoEl) detachHls(videoEl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.playUrl, sources]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) setPct((v.currentTime / v.duration) * 100);
    };
    v.addEventListener('timeupdate', onTime);
    return () => v.removeEventListener('timeupdate', onTime);
  }, []);

  const armHide = () => {
    setHidden(false);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setHidden(true), 4000);
  };
  useEffect(() => {
    armHide();
    return () => window.clearTimeout(hideTimer.current);
  }, []);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play()
        .then(() => setPlaying(true))
        .catch(() => {});
    } else {
      v.pause();
      setPlaying(false);
    }
    armHide();
  };

  const seek = (deltaSec: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + deltaSec));
    armHide();
    toast(`${deltaSec > 0 ? '快进' : '快退'} ${Math.abs(deltaSec)} 秒`);
  };

  const label = (s: string) => s;
  const btns: { label: string; action: () => void; first?: boolean }[] = [
    { label: '下集', action: () => toast('播放下一集'), first: true },
    { label: '上集', action: () => toast('上一集') },
    {
      label: '重播',
      action: () => {
        const v = videoRef.current;
        if (v) v.currentTime = 0;
        toast('已从头重播');
      },
    },
    {
      label: '选集',
      action: () => {
        setEpsOpen(true);
        armHide();
      },
    },
    { label: danmuOn ? '弹幕开' : '弹幕关', action: () => setDanmuOn(!danmuOn) },
    {
      label: SPEEDS[speedIdx],
      action: () => {
        setSpeedIdx((speedIdx + 1) % SPEEDS.length);
        toast('倍速 ' + SPEEDS[(speedIdx + 1) % SPEEDS.length]);
      },
    },
    {
      label: headMark ? '片头 ✓' : '片头',
      action: () => {
        setHeadMark(!headMark);
        toast(headMark ? '已取消片头' : '已记录片头位置');
      },
    },
    {
      label: tailMark ? '片尾 ✓' : '片尾',
      action: () => {
        setTailMark(!tailMark);
        toast(tailMark ? '已取消片尾' : '已记录片尾位置');
      },
    },
    {
      label: SIZES[sizeIdx],
      action: () => {
        setSizeIdx((sizeIdx + 1) % SIZES.length);
        toast('画面尺寸 ' + SIZES[(sizeIdx + 1) % SIZES.length]);
      },
    },
  ];

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seek(-10);
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        seek(10);
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        armHide();
        window.setTimeout(() => focusEl(document.querySelector<HTMLElement>('#playBtns [data-f]')), 10);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  return (
    <div className="page show" id="p-play">
      <div className={`player-scr${hidden ? ' ui-hide' : ''}`} id="playerScr" onClick={() => armHide()}>
        <video
          ref={videoRef}
          id="bgVideo"
          playsInline
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
        />
        <div className="big-title">{item.title}</div>
        {danmuOn && danmuItems.length > 0 && (
          <DanmakuLayer
            active={playing}
            seed={item.id}
            items={danmuItems}
            style={{ size: 24, color: '#fff', opacity: 100, speed: 5, area: 'full', outline: true }}
          />
        )}
        <div className="play-center-ico" id="playCenterIco" style={{ opacity: playing ? 0 : 1 }}>
          ▶
        </div>
        <div className="play-seek-hint" id="playSeekHint" />
        <div className="play-loading" id="playLoading">
          <div className="spin" />
          <span>加载中…</span>
        </div>
        <div className="play-ctr">
          <div className="play-bar">
            <span className="tm" id="playCur">
              {fmtClock((pct / 100) * 2702)}
            </span>
            <div className="track">
              <i id="playFill" style={{ width: `${pct}%` }} />
              <b id="playDot" style={{ left: `${pct}%` }} />
            </div>
            <span className="tm">45:02</span>
          </div>
          <div className="play-btns" id="playBtns">
            {btns.map((b, i) => (
              <button key={i} data-f id={b.first ? 'pbFirst' : undefined} onClick={b.action}>
                {label(b.label)}
              </button>
            ))}
          </div>
        </div>
        <div
          className="play-ep-overlay"
          id="playEpOverlay"
          onClick={(e) => e.target === e.currentTarget && setEpsOpen(false)}
          style={{ display: epsOpen ? 'flex' : 'none' }}
        >
          <div className="play-ep-grid" id="playEpGrid">
            {Array.from({ length: 40 }, (_, i) => (
              <button
                key={i}
                data-f
                onClick={() => {
                  setEpsOpen(false);
                  toast(`已切到第${i + 1}集`);
                  armHide();
                }}
              >
                第{i + 1}集
              </button>
            ))}
          </div>
        </div>
        <button
          data-f
          style={{
            position: 'absolute',
            top: 20,
            right: 46,
            zIndex: 10,
            background: 'rgba(0,0,0,.5)',
            color: '#fff',
            border: 0,
            borderRadius: 8,
            padding: '8px 16px',
          }}
          onClick={togglePlay}
        >
          {playing ? '暂停' : '播放'}
        </button>
        <button
          data-f
          style={{
            position: 'absolute',
            top: 20,
            left: 46,
            zIndex: 10,
            background: 'rgba(0,0,0,.5)',
            color: '#fff',
            border: 0,
            borderRadius: 8,
            padding: '8px 16px',
          }}
          onClick={onBack}
        >
          返回
        </button>
      </div>
    </div>
  );
}
