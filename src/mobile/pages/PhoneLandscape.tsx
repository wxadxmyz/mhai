// 手机端横屏播放器：1:1 原型 §7 fsPlayer（画面在手机框内旋转90°）。点播+直播双模式，含小锁/双击/滑动/片头片尾。
import { useEffect, useRef, useState } from 'react';
import type { LiveChannelSource, MediaItem, SourceConfig } from '@/engine';
import { resolvePlay } from '@/lib/player';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { fmtClock, lineGroupsOf } from '../common';
import { PhoneIcon } from '../icons';
import { useDanmakuText } from '@/lib/useDanmaku';
import { DanmakuLayer } from '@/shared/components/Danmaku';

const QUALITIES = ['4K', '1080P', '720P', '480P', '360P'];
const SPEEDS = ['1.0x', '1.5x', '2.0x', '0.5x'];
const SIZES = ['默认', '16:9', '4:3', '填充', '原始', '剪裁'];

export function PhoneLandscape({
  mode,
  item,
  episodeIndex,
  channel,
  sources,
  onClose,
  toast,
}: {
  mode: 'vod' | 'live';
  item?: MediaItem;
  episodeIndex?: number;
  channel?: LiveChannelSource;
  sources: SourceConfig[];
  onClose: () => void;
  toast: (m: string) => void;
}) {
  const groups = useMemoGroups(item);
  const totalEps = groups.reduce((n, g) => n + g.length, 0) || 20;
  const [ep, setEp] = useState((episodeIndex ?? 0) + 1);
  const [play, setPlay] = useState(true);
  const [locked, setLocked] = useState(false);
  const [showLock, setShowLock] = useState(true);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(2779);
  const [qual, setQual] = useState(1);
  const [speed, setSpeed] = useState(0);
  const [size, setSize] = useState(0);
  const [danmu, setDanmu] = useState(false);
  const { items: danmuItems } = useDanmakuText(item?.title, danmu && mode === 'vod');
  const [markHead, setMarkHead] = useState<number | null>(null);
  const [markTail, setMarkTail] = useState<number | null>(null);
  const [sheet, setSheet] = useState<{ title: string; body: 'eps' | 'set' | 'channel' | 'cast' } | null>(null);
  const [activeCat, setActiveCat] = useState('频道名称');
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const lockTimer = useRef<number | undefined>(undefined);

  // 真实播放地址
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let url = '';
        // 网盘直链必须带 Cookie/UA/Referer，否则 403——resolvePlay 把 headers 放进 raw.headers，
        // 竖屏 PhonePlayer 已透传，横屏这里此前漏传导致网盘/需鉴权源在横屏黑屏，补齐。
        let playHeaders: Record<string, string> | undefined;
        if (mode === 'live') {
          url = channel?.url || '';
          playHeaders = channel?.headers;
        } else if (item) {
          const g = lineGroupsOf(item);
          const e = g[0]?.[ep - 1];
          const base: MediaItem = { ...item, playUrl: e?.url || item.playUrl };
          const r = await resolvePlay(base, sources);
          url = r.playUrl || '';
          playHeaders =
            (r.raw?.headers as Record<string, string> | undefined) ??
            (item.raw?.headers as Record<string, string> | undefined);
        }
        const v = videoRef.current;
        if (!alive || !v || !url) return;
        attachHlsWithBackend(v, url, {
          headers: playHeaders,
          onError: () => toast('该线路无法播放'),
        });
        v.play().catch(() => {});
      } catch {
        /* 忽略 */
      }
    })();
    const videoEl = videoRef.current;
    return () => {
      alive = false;
      if (videoEl) detachHls(videoEl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, ep, item?.id, channel?.url, sources]);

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

  // 控制条 4 秒自动隐藏
  const armHide = () => {
    const el = document.getElementById('fsPlayer');
    el?.classList.remove('hide-ui');
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => el?.classList.add('hide-ui'), 4000);
  };
  useEffect(() => {
    armHide();
    return () => window.clearTimeout(hideTimer.current);
  }, []);

  const toggleLock = () => {
    const next = !locked;
    setLocked(next);
    setShowLock(true);
    window.clearTimeout(lockTimer.current);
    lockTimer.current = window.setTimeout(() => setShowLock(false), 4000);
    toast(next ? '已锁定屏幕 · 点画面显示小锁' : '已解锁');
  };

  const seek = (e: React.MouseEvent) => {
    const v = videoRef.current;
    const bar = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((e.clientX - bar.left) / bar.width) * 100));
    if (v && Number.isFinite(v.duration)) v.currentTime = (pct / 100) * v.duration;
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused)
      v.play()
        .then(() => setPlay(true))
        .catch(() => {});
    else {
      v.pause();
      setPlay(false);
    }
  };

  // 双击：点播暂停/播放；直播提示不支持
  const lastTap = useRef(0);
  const onVideoClick = () => {
    armHide();
    const now = Date.now();
    if (now - lastTap.current < 300) {
      lastTap.current = 0;
      if (mode === 'live') return toast('直播为实时播放，不支持暂停/快进');
      togglePlay();
    } else {
      lastTap.current = now;
    }
  };

  const setSkip = (kind: 'head' | 'tail') => {
    if (mode === 'live') return;
    const val = Math.floor(cur);
    if (kind === 'head') setMarkHead((m) => (m === null ? val : null));
    else setMarkTail((m) => (m === null ? val : null));
    toast(
      `${kind === 'head' ? '片头' : '片尾'}已${(kind === 'head' ? markHead : markTail) === null ? '设置' : '取消'} · ${fmtClock(val)}`,
    );
  };

  const nextEp = () => {
    if (mode === 'live') return toast('下一个频道');
    setEp((e) => Math.min(totalEps, e + 1));
    toast(`下一集 · 第${Math.min(totalEps, ep + 1)}集`);
  };
  const prevEp = () => {
    if (mode === 'live') return toast('上一个频道');
    setEp((e) => Math.max(1, e - 1));
    toast(`上一集 · 第${Math.max(1, ep - 1)}集`);
  };

  const cats = ['频道名称', 'CCTV', '卫视', '地方'];
  const chNames = ['CCTV1', 'CCTV2', 'CCTV5', '湖南卫视', '浙江卫视', '东方卫视', '北京卫视'];

  return (
    <div className={`fs show${mode === 'live' ? ' live-mode' : ''}${locked ? ' fs-locked' : ''}`} id="fsPlayer">
      <div className="fs-rot-wrap">
        <div className="fs-rot">
          {/* 画面底 */}
          <div className="fs-video" id="fsVideo" onClick={onVideoClick}>
            <video
              ref={videoRef}
              playsInline
              style={{ width: '100%', height: '100%', objectFit: size === 1 ? 'contain' : 'cover' }}
            />
            <div className="hint">
              点击画面显示/隐藏控制条
              <br />
              双击播放 / 暂停
            </div>
            {danmu && danmuItems.length > 0 && (
              <DanmakuLayer
                active={play}
                seed={`${item?.id || ''}-${ep}`}
                items={danmuItems}
                style={{ size: 18, color: '#fff', opacity: 100, speed: 5, area: 'full', outline: true }}
              />
            )}
          </div>

          {/* 直播横屏专用 */}
          <div className="ls-watermark">
            <span className="cctv">CCTV</span>
            <span className="cn">{(channel?.name || 'CCTV1').replace(/\D/g, '') || '1'}</span>
          </div>
          <div className="ls-top">
            <button className="back" onClick={onClose}>
              <PhoneIcon name="i-back" />
            </button>
            <div className="ch">
              <b>{channel?.name || 'CCTV1'}</b>
              <small>[1280X720]</small>
            </div>
            <span className="sp" />
            <span className="rate">480B/s</span>
          </div>
          <div className="ls-buf" style={{ display: play ? 'none' : undefined }}>
            <div className="dots">
              <i />
              <i />
              <i />
            </div>
            开始缓冲，请稍等~
          </div>
          <button className="ls-play" onClick={toggleLock} style={{ opacity: showLock ? 1 : 0.25 }}>
            <PhoneIcon name={locked ? 'i-lock' : 'i-lock-open'} />
          </button>
          <div className="ls-side">
            <button onClick={() => toast('投屏功能')}>
              <PhoneIcon name="i-tv" />
              TV
            </button>
            <button onClick={() => setSheet({ title: '选台', body: 'channel' })}>
              <PhoneIcon name="i-grid" />
              选台
            </button>
            <button
              onClick={() => {
                onClose();
                toast('已开启画中画小窗 · 可在屏幕上拖动');
              }}
            >
              <PhoneIcon name="i-pip" />
              小窗
            </button>
          </div>

          {/* 点播横屏专用 */}
          <div className="fs-top" id="fsTop">
            <button className="back" onClick={onClose}>
              <PhoneIcon name="i-back" />
            </button>
            <span className="ttl">
              {item?.title || '幕海'} · 第{String(ep).padStart(2, '0')}集
            </span>
            <span className="chip">{QUALITIES[qual]}</span>
            <button className="act" onClick={() => toast('投屏功能')}>
              <PhoneIcon name="i-cast" />
            </button>
          </div>
          <button className="fs-center" onClick={togglePlay}>
            <PhoneIcon name={play ? 'i-pause' : 'i-play'} />
          </button>
          <div className="fs-ctl" id="fsCtl">
            <div className="fs-pbar">
              <span className="t">{fmtClock(cur)}</span>
              <div className="fs-bar" onClick={seek}>
                <i style={{ width: `${dur ? (cur / dur) * 100 : 0}%` }} />
                <b style={{ left: `${dur ? (cur / dur) * 100 : 0}%` }} />
              </div>
              <span className="t">{fmtClock(dur)}</span>
            </div>
            <div className="fs-rows">
              <div className="side">
                <button className="fs-btn" onClick={toggleLock}>
                  <PhoneIcon name={locked ? 'i-lock' : 'i-lock-open'} />锁
                </button>
                <button className="fs-btn" onClick={prevEp}>
                  <PhoneIcon name="i-back" />
                  上集
                </button>
                <button className="fs-btn" onClick={nextEp}>
                  <PhoneIcon name="i-chev" />
                  下集
                </button>
                <button
                  className="fs-btn"
                  onClick={() => {
                    setCur(0);
                    toast('已从头重播');
                  }}
                >
                  <PhoneIcon name="i-refresh" />
                  重播
                </button>
              </div>
              <div className="side">
                <button
                  className="fs-txt"
                  onClick={() => {
                    setDanmu(!danmu);
                    toast(danmu ? '弹幕已关' : '弹幕已开');
                  }}
                >
                  弹幕{danmu ? '开' : '关'}
                </button>
                <button
                  className="fs-txt"
                  onClick={() => {
                    setSpeed((speed + 1) % SPEEDS.length);
                    toast('倍速 ' + SPEEDS[(speed + 1) % SPEEDS.length]);
                  }}
                >
                  {SPEEDS[speed]}
                </button>
                <button
                  className="fs-txt"
                  onClick={() => setSkip('head')}
                  style={{ color: markHead !== null ? 'var(--accent)' : undefined }}
                >
                  片头
                </button>
                <button
                  className="fs-txt"
                  onClick={() => setSkip('tail')}
                  style={{ color: markTail !== null ? 'var(--accent)' : undefined }}
                >
                  片尾
                </button>
                <button
                  className="fs-txt"
                  onClick={() => {
                    setQual((qual + 1) % QUALITIES.length);
                    toast('清晰度：' + QUALITIES[(qual + 1) % QUALITIES.length]);
                  }}
                >
                  {QUALITIES[qual]}
                </button>
                <button className="fs-txt" onClick={() => setSheet({ title: '选集', body: 'eps' })}>
                  选集
                </button>
                <button
                  className="fs-txt"
                  onClick={() => {
                    setSize((size + 1) % SIZES.length);
                    toast('画面尺寸：' + SIZES[(size + 1) % SIZES.length]);
                  }}
                >
                  {SIZES[size]}
                </button>
              </div>
            </div>
          </div>

          {/* 横屏内浮层 */}
          {sheet && (
            <div className="fs-ov show" onClick={(e) => e.target === e.currentTarget && setSheet(null)}>
              <div className="fs-sheet">
                <div className="fs-sh">
                  <h4>{sheet.title}</h4>
                </div>
                {sheet.body === 'eps' && (
                  <div className="fs-epgrid">
                    {Array.from({ length: totalEps }, (_, i) => (
                      <button
                        key={i}
                        className={ep === i + 1 ? 'on' : ''}
                        onClick={() => {
                          setEp(i + 1);
                          setSheet(null);
                          toast(`播放第${i + 1}集`);
                        }}
                      >
                        {i + 1}
                      </button>
                    ))}
                  </div>
                )}
                {sheet.body === 'channel' && (
                  <>
                    <div className="ch-cat">
                      {cats.map((c) => (
                        <span key={c} className={activeCat === c ? 'on' : ''} onClick={() => setActiveCat(c)}>
                          {c}
                        </span>
                      ))}
                    </div>
                    <div className="ch-col">
                      {chNames.map((n) => (
                        <div
                          key={n}
                          className="ch-item"
                          onClick={() => {
                            setSheet(null);
                            toast('切换到 ' + n);
                          }}
                        >
                          {n}
                        </div>
                      ))}
                    </div>
                  </>
                )}
                {sheet.body === 'cast' && <div className="home-loading">正在搜索可投屏设备…</div>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function useMemoGroups(item?: MediaItem) {
  return item ? lineGroupsOf(item) : [];
}
