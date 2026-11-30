// 手机端竖屏播放器：1:1 原型 §7 p-player。真实 resolvePlay + HLS 后端，交互按定版。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MediaItem, SourceConfig } from '@/engine';
import { resolvePlay } from '@/lib/player';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { coverStyle, fmtClock, lineGroupsOf, useRemoteImg } from '../common';
import { PhoneIcon } from '../icons';

const QUALITIES = ['4K', '1080P', '720P', '480P', '360P'];
const SPEEDS = ['1.0x', '1.5x', '2.0x', '0.5x'];
const DECODES = ['硬解', '软解', '自动'];

export function PhonePlayer({
  item,
  sources,
  isFav,
  onToggleFav,
  onLandscape,
  onClose,
  toast,
  openSheet,
}: {
  item: MediaItem;
  sources: SourceConfig[];
  isFav: boolean;
  onToggleFav: () => void;
  onLandscape: (item: MediaItem, episodeIndex: number) => void;
  onClose: () => void;
  toast: (m: string) => void;
  openSheet: (title: string, body: React.ReactNode) => void;
}) {
  const groups = useMemo(() => lineGroupsOf(item), [item]);
  const [lineIdx, setLineIdx] = useState(0);
  const [epIdx, setEpIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(2779);
  const [quality, setQuality] = useState(0);
  const [decode, setDecode] = useState(0);
  const [fav, setFav] = useState(isFav);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const coverImg = useRemoteImg(item.cover);
  const episodes = groups[lineIdx] ?? [];
  const ep = episodes[epIdx];

  // 解析并挂载真实播放地址
  useEffect(() => {
    let alive = true;
    const videoEl = videoRef.current;
    setCur(0);
    const base: MediaItem = { ...item, playUrl: ep?.url ?? item.playUrl, id: ep?.url || item.id };
    resolvePlay(base, sources)
      .then((r) => {
        if (!alive || !r.playUrl || !videoEl) return;
        attachHlsWithBackend(videoEl, r.playUrl, {
          headers: r.raw?.headers as Record<string, string> | undefined,
          onError: () => toast('该线路无法播放，请换集或换线路'),
        });
        videoEl
          .play()
          .then(() => setPlaying(true))
          .catch(() => {});
      })
      .catch((e: any) => toast(e?.message || '解析播放地址失败'));
    return () => {
      alive = false;
      if (videoEl) detachHls(videoEl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, lineIdx, epIdx, sources]);

  // 进度/时长同步 + 控制条自动隐藏
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => setCur(v.currentTime || 0);
    const onMeta = () => setDur(Number.isFinite(v.duration) ? v.duration : 2779);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('loadedmetadata', onMeta);
    return () => {
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('loadedmetadata', onMeta);
    };
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !playing) return;
    stage.classList.remove('ui-hidden');
    const t = window.setTimeout(() => stage.classList.add('ui-hidden'), 4000);
    return () => window.clearTimeout(t);
  }, [playing, cur]);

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
  };

  const seek = (e: React.MouseEvent) => {
    const v = videoRef.current;
    const bar = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((e.clientX - bar.left) / bar.width) * 100));
    if (v && Number.isFinite(v.duration)) v.currentTime = (pct / 100) * v.duration;
    setCur((pct / 100) * dur);
  };

  // 双击暂停/播放（画面区）
  const lastTap = useRef(0);
  const doubleToggle = () => {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      togglePlay();
      lastTap.current = 0;
    } else {
      lastTap.current = now;
    }
  };

  const pickEp = (i: number) => {
    setEpIdx(i);
    toast(`播放第 ${i + 1} 集`);
  };

  const toggleFavLocal = () => {
    const next = !fav;
    setFav(next);
    onToggleFav();
    toast(next ? '已加入收藏' : '已取消收藏');
  };

  return (
    <div className="page show" id="p-player" style={{ paddingBottom: 0 }}>
      <div className="p-stage" ref={stageRef}>
        <video
          ref={videoRef}
          className="p-video"
          playsInline
          onClick={doubleToggle}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            background: '#000',
          }}
        />
        <div
          className="ph-art"
          id="pArt"
          style={{ display: playing ? 'none' : undefined, ...coverStyle(item.title, item.cover, coverImg) }}
        />
        <div className="p-top">
          <button className="back" onClick={onClose}>
            <PhoneIcon name="i-back" />
          </button>
          <div className="ttl" id="pTitle">
            {item.title} · 第{String(epIdx + 1).padStart(2, '0')}集
          </div>
          <button className="act" onClick={() => toast('投屏功能')}>
            <PhoneIcon name="i-cast" />
          </button>
          <button
            className={`act${fav ? ' on' : ''}`}
            id="pFav"
            onClick={toggleFavLocal}
            style={fav ? { color: 'var(--gold)' } : undefined}
          >
            <PhoneIcon name="i-star" />
          </button>
        </div>
        <button className="p-big" id="pBig" onClick={togglePlay}>
          <PhoneIcon name={playing ? 'i-pause' : 'i-play'} />
        </button>
        <div className="p-ctrl">
          <span className="t">{fmtClock(cur)}</span>
          <div className="bar" onClick={seek}>
            <i style={{ width: `${dur ? (cur / dur) * 100 : 0}%` }} />
            <b style={{ left: `${dur ? (cur / dur) * 100 : 0}%` }} />
          </div>
          <span className="t">{fmtClock(dur)}</span>
          <button className="rot" onClick={() => onLandscape(item, epIdx)}>
            <PhoneIcon name="i-expand" />
          </button>
        </div>
      </div>

      <div className="p-info">
        <div className="t1" id="pName">
          {item.title}
        </div>
        <div className="qlt-line">
          <span
            className="qlt"
            onClick={() => {
              setQuality((quality + 1) % QUALITIES.length);
              toast('清晰度：' + QUALITIES[(quality + 1) % QUALITIES.length]);
            }}
          >
            {QUALITIES[quality]}
          </span>
        </div>
        <div className="meta">
          {item.score && <span className="score">★ {item.score}</span>}
          {item.year && <span>{item.year}</span>}
          <span>{item.genre || '影视'}</span>
        </div>
        <div className="desc">{item.desc || '暂无简介'}</div>
      </div>

      <div className="p-func">
        <div
          className="f"
          onClick={() =>
            openSheet(
              '缓存',
              <>
                <div className="ps-group">
                  <div className="gt">缓存清晰度</div>
                  <div className="ps-pill">
                    <button className="on">720P</button>
                    <button>480P</button>
                    <button>360P</button>
                  </div>
                </div>
                <div className="ps-group">
                  <div className="gt">缓存后续集数</div>
                  <div className="ps-pill">
                    <button>开启</button>
                    <button className="on">关闭</button>
                  </div>
                </div>
                <div className="ps-acts">
                  <button
                    onClick={() => {
                      toast('已加入缓存队列');
                      document.querySelector('#ov')?.classList.remove('show');
                    }}
                  >
                    开始缓存
                  </button>
                </div>
              </>,
            )
          }
        >
          <span className="ib">
            <PhoneIcon name="i-download" />
          </span>
          缓存
        </div>
        <div
          className="f"
          id="decodeBtn"
          onClick={() => {
            setDecode((decode + 1) % DECODES.length);
            toast('解码：' + DECODES[(decode + 1) % DECODES.length]);
          }}
        >
          <span className="ib">
            <PhoneIcon name="i-sliders" />
          </span>
          <span id="decodeLbl">{DECODES[decode]}</span>
        </div>
        <div className="f" onClick={() => toast('投屏功能')}>
          <span className="ib">
            <PhoneIcon name="i-cast" />
          </span>
          投屏
        </div>
        <div
          className="f"
          onClick={() =>
            openSheet(
              '播放设置',
              <>
                <div className="ps-group">
                  <div className="gt">内核 / 解码</div>
                  <div className="ps-pill">
                    {['系统', 'IJK硬解', 'IJK软解', 'EXO'].map((s, i) => (
                      <button
                        key={s}
                        className={i === 1 ? 'on' : ''}
                        onClick={(e) => {
                          const p = e.currentTarget.parentNode;
                          p?.querySelectorAll('button').forEach((b) => b.classList.remove('on'));
                          e.currentTarget.classList.add('on');
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ps-group">
                  <div className="gt">画面缩放</div>
                  <div className="ps-pill">
                    {['原始', '适应', '拉伸', '裁剪'].map((s, i) => (
                      <button
                        key={s}
                        className={i === 0 ? 'on' : ''}
                        onClick={(e) => {
                          e.currentTarget.parentNode
                            ?.querySelectorAll('button')
                            .forEach((b) => b.classList.remove('on'));
                          e.currentTarget.classList.add('on');
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ps-group">
                  <div className="gt">倍速</div>
                  <div className="ps-pill">
                    {SPEEDS.map((s, i) => (
                      <button
                        key={s}
                        className={i === 0 ? 'on' : ''}
                        onClick={(e) => {
                          e.currentTarget.parentNode
                            ?.querySelectorAll('button')
                            .forEach((b) => b.classList.remove('on'));
                          e.currentTarget.classList.add('on');
                          toast('倍速：' + s);
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ps-skip-wrap">
                  <div className="ps-skip" onClick={() => toast('片头：未设置')}>
                    <span>片头</span>
                    <span className="sv">未设置</span>
                  </div>
                  <div className="ps-skip" onClick={() => toast('片尾：未设置')}>
                    <span>片尾</span>
                    <span className="sv">未设置</span>
                  </div>
                </div>
                <div className="ps-acts">
                  <button onClick={() => toast('重播')}>重播</button>
                  <button onClick={() => toast('刷新')}>刷新</button>
                </div>
              </>,
            )
          }
        >
          <span className="ib">
            <PhoneIcon name="i-settings" />
          </span>
          设置
        </div>
      </div>

      <div className="p-lines">
        <span className="lab">线路</span>
        {groups.map((g, i) => (
          <span
            key={i}
            className={`p-cap${i === lineIdx ? ' on' : ''}`}
            onClick={() => {
              setLineIdx(i);
              setEpIdx(0);
              toast(`切换线路：${i + 1}`);
            }}
          >
            {i === 0 ? '播放' : `线路${i + 1}`}
          </span>
        ))}
      </div>
      <div className="p-eps-h">
        <span>选集</span>
        <span
          className="more"
          onClick={() =>
            openSheet(
              `选集 · 全 ${episodes.length} 集`,
              <div className="fs-epgrid">
                {episodes.map((_, i) => (
                  <button
                    key={i}
                    className={i === epIdx ? 'on' : ''}
                    onClick={() => {
                      pickEp(i);
                      document.querySelector('#ov')?.classList.remove('show');
                    }}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>,
            )
          }
        >
          更多 ›
        </span>
      </div>
      <div className="p-eps" id="pEps">
        {episodes.slice(0, 30).map((_, i) => (
          <button key={i} className={i === epIdx ? 'on' : ''} onClick={() => pickEp(i)}>
            {i + 1}
          </button>
        ))}
        {!episodes.length && <div className="home-loading">该源未提供选集</div>}
      </div>
    </div>
  );
}
