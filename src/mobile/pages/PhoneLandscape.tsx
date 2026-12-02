// 手机端横屏播放器：1:1 原型 §7 fsPlayer（画面在手机框内旋转90°）。点播+直播双模式。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveChannelSource, MediaItem, SourceConfig } from '@/engine';
import { resolvePlay } from '@/lib/player';
import { attachHlsWithBackend, detachHls, getLevels, getCurrentLevel, setLevel } from '@/lib/hlsPlayer';
import type { PlaybackSnapshot } from '../playback';
import { pushBackHandler } from '@/lib/backStack';
import { useDisableSwipeBack } from '@/lib/swipeBack';
import { fmtClock, lineGroupsOf, epGroupSize, isLongEpName } from '../common';
import { PhoneIcon } from '../icons';
import { PhoneCastSheet } from '../PhoneCastSheet';
import { useDanmakuText } from '@/lib/useDanmaku';
import { DanmakuLayer } from '@/shared/components/Danmaku';

const SPEEDS = [1, 1.5, 2, 0.5];
const SIZES = [
  { label: '默认', fit: 'cover' },
  { label: '16:9', fit: 'contain' },
  { label: '4:3', fit: 'contain' },
  { label: '填充', fit: 'fill' },
  { label: '原始', fit: 'none' },
  { label: '剪裁', fit: 'cover' },
];

export function PhoneLandscape({
  mode,
  item,
  episodeIndex,
  channel,
  sources,
  onClose,
  toast,
  playback,
  onProgress,
  openSheet,
}: {
  mode: 'vod' | 'live';
  item?: MediaItem;
  episodeIndex?: number;
  channel?: LiveChannelSource;
  sources: SourceConfig[];
  onClose: () => void;
  toast: (m: string) => void;
  playback?: PlaybackSnapshot;
  onProgress?: (patch: Partial<PlaybackSnapshot>) => void;
  openSheet: (title: string, body: React.ReactNode) => void;
}) {
  // 横屏播放器期间禁用边缘滑动返回，画面内左右滑专用于快进/快退
  useDisableSwipeBack();
  const groups = useMemo(() => lineGroupsOf(item ?? { episodes: [] }), [item]);
  const totalEps = groups.reduce((n, g) => n + g.length, 0) || 20;
  const [ep, setEp] = useState((playback?.epIdx ?? episodeIndex ?? 0) + 1);
  const [play, setPlay] = useState(playback?.playing ?? true);
  const [locked, setLocked] = useState(false);
  const [showLock, setShowLock] = useState(true);
  const [cur, setCur] = useState(playback?.time ?? 0);
  const [dur, setDur] = useState(2779);
  const [speedIdx, setSpeedIdx] = useState(() => {
    const i = SPEEDS.indexOf(playback?.speed ?? 1);
    return i >= 0 ? i : 0;
  });
  const [size, setSize] = useState(0);
  const [danmu, setDanmu] = useState(false);
  const { items: danmuItems } = useDanmakuText(item?.title, danmu && mode === 'vod');
  const [markHead, setMarkHead] = useState<number | null>(null);
  const [markTail, setMarkTail] = useState<number | null>(null);
  // 第3条(v1.0.9)：ref 持有最新标记，供只挂载一次的 timeupdate 监听器读取，实现真自动跳过
  const markHeadRef = useRef<number | null>(null);
  const markTailRef = useRef<number | null>(null);
  const autoSkippedRef = useRef<{ head: boolean; tail: boolean }>({ head: false, tail: false });
  const [sheet, setSheet] = useState<{ title: string; body: 'eps' | 'set' | 'channel' | 'cast' } | null>(null);
  const [activeCat, setActiveCat] = useState('频道名称');
  const [epGroup, setEpGroup] = useState(0);
  const [buffering, setBuffering] = useState(false);
  // P76：快进/拖进度时画面上显示加载中（不黑屏）
  const [seekBuffering, setSeekBuffering] = useState(false);
  const [gestureTip, setGestureTip] = useState<{ text: string; id: number } | null>(null);
  // 第3条(v1.0.8)：当前清晰度档位（实际高度 P），state 驱动，切换后实时更新
  const [qualityLabel, setQualityLabel] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const lockTimer = useRef<number | undefined>(undefined);
  const tipTimer = useRef<number | undefined>(undefined);
  const playUrlRef = useRef<string>('');
  const needResume = useRef(Boolean(playback && playback.time > 0 && playback.epIdx === (episodeIndex ?? 0)));

  // 第7条：播完自动切下一集。ref 持有最新值，避免 ended 监听闭包捕获旧 ep。
  const epRef = useRef(ep);
  const totalRef = useRef(totalEps);
  epRef.current = ep;
  totalRef.current = totalEps;
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onEnded = () => {
      if (mode !== 'vod') return;
      const next = epRef.current + 1;
      if (next <= totalRef.current) changeEp(next);
    };
    v.addEventListener('ended', onEnded);
    return () => v.removeEventListener('ended', onEnded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // 真实播放地址：换集 / 下一集 / 上一集都会重挂载，黑屏加载中出画面后消失
  useEffect(() => {
    let alive = true;
    setBuffering(true);
    (async () => {
      try {
        let url = '';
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
        if (!alive || !v || !url) {
          setBuffering(false);
          return;
        }
        playUrlRef.current = url;
        attachHlsWithBackend(v, url, {
          headers: playHeaders,
          onError: () => {
            setBuffering(false);
            toast('该线路无法播放');
          },
        });
        v.playbackRate = SPEEDS[speedIdx];
        const start = () => {
          if (!alive) return;
          if (needResume.current && playback && playback.time > 0) {
            try {
              v.currentTime = Math.min(playback.time, (v.duration || playback.time) - 1);
            } catch {
              /* ignore */
            }
            needResume.current = false;
          }
          setBuffering(false);
          setPlay(true);
          v.play().catch(() => {});
        };
        if (v.readyState >= 2) start();
        else v.addEventListener('loadedmetadata', start, { once: true });
      } catch {
        setBuffering(false);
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
    const onTime = () => {
      const t = v.currentTime || 0;
      setCur(t);
      // 第3条(v1.0.9)：片头/片尾标记真正生效——播放到标记点自动 seek 跳过，每集只跳一次
      if (mode === 'vod') {
        const h = markHeadRef.current;
        const tl = markTailRef.current;
        if (h !== null && !autoSkippedRef.current.head && t >= h && t < h + 8 && Number.isFinite(v.duration)) {
          autoSkippedRef.current.head = true;
          v.currentTime = Math.min(h + 1, (v.duration || h + 1) - 1);
          toast('已跳过片头');
        }
        if (tl !== null && !autoSkippedRef.current.tail && t >= tl && Number.isFinite(v.duration)) {
          autoSkippedRef.current.tail = true;
          v.currentTime = Math.max(0, (v.duration || tl) - 1);
          toast('已跳到片尾');
        }
      }
    };
    const onMeta = () => {
      setDur(Number.isFinite(v.duration) ? v.duration : 2779);
      // 第3条：显示影片实际清晰度（当前档优先，回退最高档，再回退原生高度）
      const levels = getLevels(v);
      const curLvl = getCurrentLevel(v);
      const cur = levels.find((l) => l.index === curLvl);
      const h = cur?.height || (levels.length ? Math.max(...levels.map((l) => l.height)) : 0);
      if (h > 0) setQualityLabel(`${h}P`);
      else if (v.videoHeight > 0) setQualityLabel(`${v.videoHeight}P`);
    };
    // 第4条：只有起播/上集/下集（effect 与 changeEp 里 setBuffering）才黑屏；中间卡顿只在画面显示"加载中"
    const onWaiting = () => setSeekBuffering(true);
    // 第5条：画面真的动了（playing/seeked）才清除"加载中"
    const onPlaying = () => {
      setBuffering(false);
      setSeekBuffering(false);
    };
    const onSeeked = () => setSeekBuffering(false);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('waiting', onWaiting);
    v.addEventListener('playing', onPlaying);
    v.addEventListener('seeked', onSeeked);
    return () => {
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('waiting', onWaiting);
      v.removeEventListener('playing', onPlaying);
      v.removeEventListener('seeked', onSeeked);
    };
  }, []);

  // 定时上报进度（回写竖屏，保证同频）
  useEffect(() => {
    if (!onProgress) return;
    const id = window.setInterval(() => {
      const v = videoRef.current;
      if (v) onProgress({ time: v.currentTime, playing: !v.paused, speed: v.playbackRate || 1, epIdx: ep - 1 });
    }, 2000);
    return () => window.clearInterval(id);
  }, [onProgress, ep]);

  // 第6/7条：控件显隐改用 state 驱动（照老仓库 controlsVisible），避免直接改 DOM class 被重渲染覆盖
  const [hideUi, setHideUi] = useState(false);
  // armHide：显示控件并在播放 3 秒后自动隐藏；锁定态保持隐藏（只留小锁）；暂停/加载时常显。
  const armHide = useCallback((forceShow = false) => {
    if (!lockedRef.current) {
      if (forceShow) setHideUi(false);
      window.clearTimeout(hideTimer.current);
      if (playRef.current) hideTimer.current = window.setTimeout(() => setHideUi(true), 3000);
      else setHideUi(false);
    }
  }, []);
  // ref 持有最新 locked/play，供事件回调与定时器读取，避免闭包旧值
  const lockedRef = useRef(locked);
  const playRef = useRef(play);
  lockedRef.current = locked;
  playRef.current = play;
  useEffect(() => {
    if (buffering) {
      window.clearTimeout(hideTimer.current);
      setHideUi(false);
    }
  }, [buffering]);
  useEffect(() => {
    armHide();
    return () => window.clearTimeout(hideTimer.current);
  }, [play, armHide]);

  // 横屏浮层（选集/设置/选台）挂载时压入返回栈：返回键先关最内层浮层，逐层退出
  useEffect(() => {
    if (!sheet) return;
    return pushBackHandler(() => {
      setSheet(null);
      return true; // 已消费：关掉当前浮层
    });
  }, [sheet]);

  const showGestureTip = (text: string) => {
    setGestureTip({ text, id: Date.now() });
    window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => setGestureTip(null), 900);
  };

  // 第7条：点小锁 → 锁定，隐藏全部控件标题只留小锁，小锁 3 秒后自动隐藏；
  // 再点小锁解锁 → 显示全部控件 → 3 秒后自动隐藏。
  const toggleLock = () => {
    const next = !locked;
    setLocked(next);
    setShowLock(true);
    window.clearTimeout(lockTimer.current);
    lockTimer.current = window.setTimeout(() => setShowLock(false), 3000);
    if (next) {
      // 锁定：隐藏全部控件
      window.clearTimeout(hideTimer.current);
      setHideUi(true);
    } else {
      // 解锁：显示全部控件，3 秒后自动隐藏
      setHideUi(false);
      window.clearTimeout(hideTimer.current);
      if (playRef.current) hideTimer.current = window.setTimeout(() => setHideUi(true), 3000);
    }
    toast(next ? '已锁定 · 点画面显示小锁' : '已解锁');
  };

  // 第5条：由 playing/seeked 事件清除加载中，不用定时器到点就清
  const markSeekBuffering = () => setSeekBuffering(true);
  const seekFromClientX = (clientX: number, el: HTMLElement) => {
    const v = videoRef.current;
    const bar = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - bar.left) / bar.width) * 100));
    if (v && Number.isFinite(v.duration)) v.currentTime = (pct / 100) * v.duration;
    // 第11条(v1.0.9)：乐观 UI——进度条立即跳到点击位置，不等 video 的 timeupdate 慢速回传
    setCur((pct / 100) * dur);
    markSeekBuffering(); // P76
  };
  const [dragging, setDragging] = useState(false);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play()
        .then(() => setPlay(true))
        .catch(() => {});
    } else {
      v.pause();
      setPlay(false);
    }
    armHide();
  };

  // 双击暂停/播放 + 滑动快进快退
  const lastTap = useRef(0);
  const singleTapTimer = useRef<number | undefined>(undefined);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onVideoTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (t) touchStart.current = { x: t.clientX, y: t.clientY };
  };
  const onVideoTouchEnd = (e: React.TouchEvent) => {
    const t = e.changedTouches[0];
    const start = touchStart.current;
    touchStart.current = null;
    if (!t || !start) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      armHide(); // 滑动时显示控件并重置自动隐藏计时
      const delta = dx > 0 ? 30 : -30;
      const v = videoRef.current;
      if (v && Number.isFinite(v.duration) && mode === 'vod') {
        const target = Math.max(0, Math.min(v.duration, v.currentTime + delta));
        v.currentTime = target;
        setCur(target);
        markSeekBuffering();
        // 第4条：提示显示"滑动后的时间 / 本集总时长"
        showGestureTip(`${fmtClock(target)} / ${fmtClock(v.duration)}`);
      }
      return;
    }
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        // 双击：暂停/播放（直播不支持）
        lastTap.current = 0;
        window.clearTimeout(singleTapTimer.current);
        if (mode === 'live') return toast('直播为实时播放，不支持暂停/快进');
        // 隐藏态双击暂停 → 显示所有控件
        window.clearTimeout(hideTimer.current);
        setHideUi(false);
        togglePlay();
      } else {
        // 单击：锁定态只切换小锁显隐；未锁定切换标题/控件显隐
        lastTap.current = now;
        singleTapTimer.current = window.setTimeout(() => {
          lastTap.current = 0;
          if (lockedRef.current) {
            // 第7条：锁定态单击——只显示/隐藏小锁，不动控件
            setShowLock((s) => {
              const next = !s;
              window.clearTimeout(lockTimer.current);
              if (next) lockTimer.current = window.setTimeout(() => setShowLock(false), 3000);
              return next;
            });
            return;
          }
          setHideUi((curHidden) => {
            if (curHidden) {
              armHide();
              return false;
            }
            window.clearTimeout(hideTimer.current);
            return true;
          });
        }, 300);
      }
    }
  };

  const setSkip = (kind: 'head' | 'tail') => {
    if (mode === 'live') return;
    const v = videoRef.current;
    const curMark = kind === 'head' ? markHead : markTail;
    // 第3条(v1.0.9)：已设标记时点击 = 真正跳到该位置；未设时点击 = 把当前位置设为标记
    if (curMark !== null && v && Number.isFinite(v.duration)) {
      const target = kind === 'head' ? Math.min(curMark + 1, v.duration - 1) : Math.max(0, curMark - 1);
      v.currentTime = target;
      setCur(target);
      markSeekBuffering();
      toast(`已跳到${kind === 'head' ? '片头' : '片尾'} ${fmtClock(target)}`);
      return;
    }
    const val = Math.floor(cur);
    if (kind === 'head') {
      setMarkHead(val);
      markHeadRef.current = val;
      autoSkippedRef.current.head = false;
    } else {
      setMarkTail(val);
      markTailRef.current = val;
      autoSkippedRef.current.tail = false;
    }
    toast(`${kind === 'head' ? '片头' : '片尾'}已设 ${fmtClock(val)} · 播放到此处自动跳过`);
  };

  const changeEp = (next: number) => {
    if (mode === 'live') return;
    const n = Math.max(1, Math.min(totalEps, next));
    setEp(n);
    // 第3条(v1.0.9)：换集重置片头片尾跳过标志，让新一集能重新自动跳过
    autoSkippedRef.current = { head: false, tail: false };
    setBuffering(true);
    setPlay(true);
    onProgress?.({ epIdx: n - 1, time: 0, playing: true });
    toast(`第${n}集`);
  };
  const nextEp = () => changeEp(ep + 1);
  const prevEp = () => changeEp(ep - 1);
  const replay = () => {
    const v = videoRef.current;
    if (v) {
      v.currentTime = 0;
      v.play().then(() => setPlay(true)).catch(() => {});
    }
    setCur(0);
    setBuffering(true);
    window.setTimeout(() => setBuffering(false), 350);
    toast('已从头重播');
  };

  const cycleQual = () => {
    const v = videoRef.current;
    const levels = getLevels(v);
    if (levels.length < 2) {
      // 第2条(v1.0.9)：没有多个清晰度就显示当前真实档位（不报错）
      const h = levels[0]?.height || v?.videoHeight || 0;
      if (h > 0) setQualityLabel(`${h}P`);
      return toast(h ? `当前清晰度：${h}P` : '当前线路为单一清晰度');
    }
    const ordered = [...levels].sort((a, b) => b.height - a.height);
    const curLvl = getCurrentLevel(v);
    const idx = ordered.findIndex((l) => l.index === curLvl);
    const next = idx < 0 ? 0 : (idx + 1) % ordered.length;
    setLevel(v, ordered[next].index);
    setQualityLabel(`${ordered[next].height}P`);
    toast(`清晰度：${ordered[next].height}P`);
  };

  const cats = ['频道名称', 'CCTV', '卫视', '地方'];
  const chNames = ['CCTV1', 'CCTV2', 'CCTV5', '湖南卫视', '浙江卫视', '东方卫视', '北京卫视'];
  // 第26条：日期名/长名每组 40（一行 4 个），序列号每组 50（一行 5 个）
  const eps0 = groups[0] ?? [];
  const EP_GROUP = epGroupSize(eps0);
  const longNames = isLongEpName(eps0);
  const groupCount = Math.ceil(totalEps / EP_GROUP);
  const groupStart = epGroup * EP_GROUP;
  const visibleEps = Array.from({ length: Math.min(EP_GROUP, totalEps - groupStart) }, (_, i) => groupStart + i);

  return (
    <div className={`fs show${mode === 'live' ? ' live-mode' : ''}${locked ? ' fs-locked' : ''}${hideUi ? ' hide-ui' : ''}`} id="fsPlayer">
      <div className="fs-rot-wrap">
        <div className="fs-rot">
          <div className="fs-video" id="fsVideo" onTouchStart={onVideoTouchStart} onTouchEnd={onVideoTouchEnd}>
            <video
              ref={videoRef}
              playsInline
              style={{ width: '100%', height: '100%', objectFit: SIZES[size].fit as any }}
            />
            {buffering && (
              <div className="fs-buffer">
                <span className="spin" /> 加载中…
              </div>
            )}
            {seekBuffering && !buffering && (
              <div className="fs-seek-buf"><span className="spin" />加载中</div>
            )}
            {gestureTip && <div className="fs-gesture-tip" key={gestureTip.id}>{gestureTip.text}</div>}
            {danmu && danmuItems.length > 0 && (
              <DanmakuLayer
                active={play}
                seed={`${item?.id || ''}-${ep}`}
                items={danmuItems}
                style={{ size: 18, color: '#ffd23f', opacity: 100, speed: 5, area: 'full', outline: true }}
              />
            )}
          </div>

          {/* 第7条：点播锁定态保留的居中"小锁"（左中那个直播遗留锁已在第20条删除） */}
          <button
            className="fs-lock-mini"
            onClick={toggleLock}
            style={{ opacity: showLock ? 1 : 0, pointerEvents: showLock ? 'auto' : 'none' }}
            aria-label="解锁"
          >
            <PhoneIcon name="i-lock" />
          </button>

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
          </div>
          <button className="ls-play" onClick={toggleLock} style={{ opacity: showLock ? 1 : 0.25 }}>
            <PhoneIcon name={locked ? 'i-lock' : 'i-lock-open'} />
          </button>
          <div className="ls-side">
            <button onClick={() => openSheet('投屏', <PhoneCastSheet videoUrl={playUrlRef.current} toast={toast} />)}>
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
            <span className="chip" onClick={cycleQual}>{qualityLabel || '高清'}</span>
            <button className="act" onClick={() => openSheet('投屏', <PhoneCastSheet videoUrl={playUrlRef.current} toast={toast} />)}>
              <PhoneIcon name="i-cast" />
            </button>
          </div>
          <button className="fs-center" onClick={togglePlay}>
            <PhoneIcon name={play ? 'i-pause' : 'i-play'} />
          </button>
          <div className="fs-ctl" id="fsCtl">
            <div className="fs-pbar">
              <span className="t">{fmtClock(cur)}</span>
              <div
                className={`fs-bar${dragging ? ' dragging' : ''}`}
                onPointerDown={(e) => {
                  setDragging(true);
                  e.currentTarget.setPointerCapture(e.pointerId);
                  seekFromClientX(e.clientX, e.currentTarget);
                }}
                onPointerMove={(e) => dragging && seekFromClientX(e.clientX, e.currentTarget)}
                onPointerUp={(e) => {
                  setDragging(false);
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {
                    /* ignore */
                  }
                }}
              >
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
                <button className="fs-btn" onClick={replay}>
                  <PhoneIcon name="i-refresh" />
                  重播
                </button>
              </div>
              <div className="side">
                <button
                  className={`fs-txt${danmu ? ' on' : ''}`}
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
                    const next = (speedIdx + 1) % SPEEDS.length;
                    setSpeedIdx(next);
                    const v = videoRef.current;
                    if (v) v.playbackRate = SPEEDS[next];
                    onProgress?.({ speed: SPEEDS[next] });
                    toast('倍速 ' + SPEEDS[next] + 'x');
                  }}
                >
                  {SPEEDS[speedIdx]}x
                </button>
                <button
                  className={`fs-txt${markHead !== null ? ' marked' : ''}`}
                  onClick={() => setSkip('head')}
                >
                  {markHead !== null ? fmtClock(markHead) : '片头'}
                </button>
                <button
                  className={`fs-txt${markTail !== null ? ' marked' : ''}`}
                  onClick={() => setSkip('tail')}
                >
                  {markTail !== null ? fmtClock(markTail) : '片尾'}
                </button>
                <button className="fs-txt" onClick={cycleQual}>清晰度</button>
                <button className="fs-txt" onClick={() => setSheet({ title: '选集', body: 'eps' })}>选集</button>
                <button
                  className="fs-txt"
                  onClick={() => {
                    const next = (size + 1) % SIZES.length;
                    setSize(next);
                    toast('画面尺寸：' + SIZES[next].label);
                  }}
                >
                  {SIZES[size].label}
                </button>
              </div>
            </div>
          </div>

          {/* 横屏内浮层 */}
          {sheet && (
            <div className="fs-ov show" onClick={(e) => e.target === e.currentTarget && setSheet(null)}>
              <div className={`fs-sheet ${sheet.body === 'channel' ? 'leftside' : 'side'}`}>
                {sheet.body === 'channel' ? (
                  // 第7条(v1.0.9)：选台弹窗不要 X——点遮罩空白处关闭即可
                  <div className="fs-sh"><h4>{sheet.title}</h4></div>
                ) : (
                  <div className="fs-sh">
                    <h4>{sheet.title}</h4>
                    <button className="fs-sh-close" onClick={() => setSheet(null)}>
                      <PhoneIcon name="i-x" />
                    </button>
                  </div>
                )}
                {sheet.body === 'eps' && (
                  <>
                    {groupCount > 1 && (
                      <div className={`fs-ep-groups${longNames ? ' fs-ep-groups-long' : ''}`}>
                        {Array.from({ length: groupCount }, (_, i) => (
                          <span
                            key={i}
                            className={i === epGroup ? 'on' : ''}
                            onClick={() => setEpGroup(i)}
                          >
                            {i * EP_GROUP + 1}-{Math.min((i + 1) * EP_GROUP, totalEps)}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className={`fs-epgrid fs-epgrid-lg${longNames ? ' fs-epgrid-long' : ''}`}>
                      {visibleEps.map((i) => (
                        <button
                          key={i}
                          className={ep === i + 1 ? 'on' : ''}
                          onClick={() => {
                            changeEp(i + 1);
                            setSheet(null);
                          }}
                        >
                          {longNames && eps0[i]?.name ? eps0[i].name : i + 1}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {sheet.body === 'channel' && (
                  // 第7条(v1.0.9)：恢复「左分类 / 右频道」双栏，各自独立滚动
                  <div className="ch-cols">
                    <div className="ch-col" id="fsChCats">
                      {cats.map((c) => (
                        <div key={c} className={`ch-cat${activeCat === c ? ' on' : ''}`} onClick={() => setActiveCat(c)}>
                          {c}
                        </div>
                      ))}
                    </div>
                    <div className="ch-col" id="fsChList">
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
                  </div>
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
