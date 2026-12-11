// 手机端横屏播放器：1:1 原型 §7 fsPlayer（画面在手机框内旋转90°）。点播+直播双模式。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LiveChannelSource, MediaItem, SourceConfig } from '@/engine';
import { resolvePlay } from '@/lib/player';
import { attachHlsWithBackend, getLevels, getCurrentLevel, setLevel } from '@/lib/hlsPlayer';
import type { PlaybackSnapshot } from '../playback';
import { pushBackHandler } from '@/lib/backStack';
import { useDisableSwipeBack } from '@/lib/swipeBack';
import { fmtClock, lineGroupsOf, epGroupSize, isLongEpName, epLabel } from '../common';
import { PhoneIcon } from '../icons';
import { PhoneCastSheet } from '../PhoneCastSheet';
import { useDanmakuText } from '@/lib/useDanmaku';
import { DanmakuLayer } from '@/shared/components/Danmaku';
import { getSettings, updateSettingsGlobal } from '@/lib/settings';

const SPEEDS = [1, 1.5, 2, 0.5];
// v1.0.18 第5条：横屏画幅统一「等比放大、绝不裁切」。
// 用户明确要求：竖屏的 16:9 画面直接放大到横屏 16:9，不要裁掉上下/左右。
// 因此所有常规档位一律 contain（等比缩放+必要时黑边），容器可锁比例实现 letterbox；
// 只有「裁剪」「填充」两个档位保留特殊语义（用户主动选择才裁/拉伸）。
// ratio=null 表示容器自适应铺满；ratio 数值表示锁定该宽高比。
const SIZES: { label: string; fit: 'contain' | 'cover' | 'fill' | 'none'; ratio: number | null }[] = [
  { label: '默认', fit: 'contain', ratio: null },   // 完整显示、不裁字幕
  { label: '16:9', fit: 'contain', ratio: 16 / 9 }, // 锁 16:9 容器 + 等比放大（不裁，黑边补齐）
  { label: '4:3', fit: 'contain', ratio: 4 / 3 },   // 锁 4:3 容器 + 等比放大（不裁）
  { label: '填充', fit: 'fill', ratio: null },      // 拉伸铺满容器（用户主动选）
  { label: '原始', fit: 'none', ratio: null },      // 原始像素尺寸
  { label: '剪裁', fit: 'cover', ratio: null },     // 等比裁切铺满容器（用户主动选）
];

export function PhoneLandscape({
  mode,
  item,
  episodeIndex,
  channel,
  channels = [],
  sources,
  onClose,
  toast,
  playback,
  onProgress,
  openSheet,
  onSelectChannel,
  videoRef: sharedVideoRef,
  hostRef,
}: {
  mode: 'vod' | 'live';
  item?: MediaItem;
  episodeIndex?: number;
  channel?: LiveChannelSource;
  /** 第6条(v1.0.10)：真实频道列表，横屏选台按 group 分类，与竖屏一致。 */
  channels?: LiveChannelSource[];
  sources: SourceConfig[];
  onClose: () => void;
  toast: (m: string) => void;
  playback?: PlaybackSnapshot;
  onProgress?: (patch: Partial<PlaybackSnapshot>) => void;
  openSheet: (title: string, body: React.ReactNode) => void;
  /** 第6条(v1.0.10)：点选频道后真正切台（回写 PhoneApp 的 liveChannel）。 */
  onSelectChannel?: (ch: LiveChannelSource) => void;
  /** 第9条(v1.0.10)：横竖屏共用的 video 元素（来自 PhoneApp）。 */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** 第9条(v1.0.10)：共享 video 在横屏的宿主容器。 */
  hostRef: React.RefObject<HTMLDivElement>;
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
  // V1.0.21 第1条：进度条时长不再写死 2779（假的 46:19）；初始 0，加载后取真实时长。
  const [dur, setDur] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(() => {
    const i = SPEEDS.indexOf(playback?.speed ?? 1);
    return i >= 0 ? i : 0;
  });
  const [size, setSize] = useState(0);
  // v1.0.15 第7条：横屏弹幕默认开——读全局设置（默认 true），与竖屏/设置页统一。
  const [danmu, setDanmu] = useState<boolean>(() => !!getSettings().enableDanmaku);
  const { items: danmuItems } = useDanmakuText(item?.title, danmu && mode === 'vod');
  // 第3条(v1.0.10)：片头片尾标记改为读写全局 settings，与竖屏设置页共享；
  // 这样切集、退出横屏再进都保留，"对所有新集生效"。settings 里 0 = 未设置。
  const initMark = (v: number): number | null => (v > 0 ? v : null);
  const [markHead, setMarkHead] = useState<number | null>(() => initMark(getSettings().skipIntro || 0));
  const [markTail, setMarkTail] = useState<number | null>(() => initMark(getSettings().skipOutro || 0));
  // ref 持有最新标记，供只挂载一次的 timeupdate 监听器读取，实现真自动跳过
  const markHeadRef = useRef<number | null>(markHead);
  const markTailRef = useRef<number | null>(markTail);
  const autoSkippedRef = useRef<{ head: boolean; tail: boolean }>({ head: false, tail: false });
  // 片尾 2 秒自动下一集的定时器 + ref（避免 timeupdate 闭包拿到旧 changeEp）
  const tailTimerRef = useRef<number | undefined>(undefined);
  const nextEpRef = useRef<() => void>(() => {});
  const [sheet, setSheet] = useState<{ title: string; body: 'eps' | 'set' | 'channel' | 'cast' } | null>(null);
  const [activeCat, setActiveCat] = useState('全部');
  const [epGroup, setEpGroup] = useState(0);
  const [buffering, setBuffering] = useState(false);
  // P76：快进/拖进度时画面上显示加载中（不黑屏）
  const [seekBuffering, setSeekBuffering] = useState(false);
  const [gestureTip, setGestureTip] = useState<{ text: string; id: number } | null>(null);
  // 第3条(v1.0.8)：当前清晰度档位（实际高度 P），state 驱动，切换后实时更新
  const [qualityLabel, setQualityLabel] = useState('');
  // 第9条(v1.0.10)：videoRef 改为 props 传入的共享 video（不再本地创建）。
  const videoRef = sharedVideoRef;
  // 横屏接管共享 video 的 object-fit（画面尺寸 SIZES）。
  // v1.0.12 第2条：直播模式强制 contain 完整显示、不裁字幕；第3条：点播默认档也为 contain。
  // v1.0.13 第3条：改用 useLayoutEffect 在绘制前写；点播默认档(size=0)与直播都强制
  // contain 保字幕完整。注意不在这里判断宿主——子组件 layout effect 早于父组件 PhoneApp
  // 的 appendChild，宿主尚未切换；真正的宿主切换与兜底写在 PhoneApp 的 layout effect 里。
  // V1.0.20 第4条：直播横屏裁切根治。
  // 旧版用 CSS aspect-ratio + React 写死 100%×100%，两条冲突：
  //   ① React 每次重渲染把宿主 height 冲回 100%，JS 算的 16:9 盒子失效；
  //   ② 真机 WebView 对 aspect-ratio 支持不稳，盒子比例塌陷 → contain 在失真盒子里仍裁。
  // 现在改为：JS 实测 .fs-video 容器宽高，直接算出 16:9 的 px 尺寸写死，不依赖 aspect-ratio；
  //   直播锁 16:9 + objectFit:contain，画面完整显示（宁可上下留黑边，也绝不裁掉字幕/台标）；
  //   监听 resize（旋转/多窗）重算。
  useLayoutEffect(() => {
    const v = videoRef.current;
    const host = hostRef.current;
    const wrap = host?.parentElement; // .fs-video
    const spec = SIZES[size] ?? SIZES[0];

    const apply = () => {
      if (host && wrap) {
        const cw = wrap.clientWidth || window.innerWidth;
        const ch = wrap.clientHeight || window.innerHeight;
        const ratio = mode === 'live' ? 16 / 9 : spec.ratio;
        if (ratio) {
          // 宽度优先铺满，高度按比例；若超出容器高度则以高度为准反算宽度，整体保证完整可见
          let w = cw;
          let h = w / ratio;
          if (h > ch) {
            h = ch;
            w = h * ratio;
          }
          host.style.width = `${Math.round(w)}px`;
          host.style.height = `${Math.round(h)}px`;
          host.style.margin = 'auto';
        } else {
          host.style.width = '100%';
          host.style.height = '100%';
          host.style.margin = '';
        }
      }
      if (v) {
        v.style.width = '100%';
        v.style.height = '100%';
        // 直播固定 contain：完整显示、不裁字幕台标；点播按档位（默认档也 contain）。
        v.style.objectFit = mode === 'live' ? 'contain' : size === 0 ? 'contain' : spec.fit;
        v.style.background = '#000';
      }
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [videoRef, hostRef, size, mode]);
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
          // 片头跳过优先：新集起播直接 seek 到记录的片头位置（用户反馈切集/选集后没从片头点播）
          const head = markHeadRef.current;
          if (mode === 'vod' && head !== null && !autoSkippedRef.current.head && Number.isFinite(v.duration) && head > 0) {
            const target = Math.min(head, v.duration - 1);
            autoSkippedRef.current.head = true;
            try {
              v.currentTime = target;
              setCur(target);
              onProgress?.({ time: target });
            } catch {
              /* ignore */
            }
            needResume.current = false;
          } else if (needResume.current && playback && playback.time > 0) {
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
    // 第9条(v1.0.10)：共享 video 后，横屏卸载（退出横屏）绝不能 detach——
    // 否则切回竖屏时 hls 已被销毁、画面定格/黑屏。detach 交给 attachHlsWithBackend
    // 在 URL 真正变化时内部处理，以及 PhoneApp 在彻底退出播放器时统一销毁。
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, ep, item?.id, channel?.url, sources]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => {
      const t = v.currentTime || 0;
      setCur(t);
      // 第3条(v1.0.10)：片头/片尾语义修正——
      //   片头：每集播放到记录点自动 seek 到该点（跳过片头），每集只跳一次。
      //   片尾：到达记录点后 2 秒自动切下一集（不 seek），以后每集到点都自动切。
      if (mode === 'vod') {
        const h = markHeadRef.current;
        const tl = markTailRef.current;
        if (h !== null && !autoSkippedRef.current.head && t >= h && t < h + 8 && Number.isFinite(v.duration)) {
          autoSkippedRef.current.head = true;
          v.currentTime = Math.min(h, (v.duration || h) - 1);
          toast('已跳过片头');
        }
        if (tl !== null && !autoSkippedRef.current.tail && t >= tl && Number.isFinite(v.duration)) {
          autoSkippedRef.current.tail = true;
          toast('片尾已到 · 2 秒后下一集');
          window.clearTimeout(tailTimerRef.current);
          tailTimerRef.current = window.setTimeout(() => nextEpRef.current(), 2000);
        }
      }
    };
    const onMeta = () => {
      setDur(Number.isFinite(v.duration) ? v.duration : 0);
      // 第3条：显示影片实际清晰度（当前档优先，回退最高档，再回退原生高度）
      const levels = getLevels(v);
      const curLvl = getCurrentLevel(v);
      const cur = levels.find((l) => l.index === curLvl);
      const h = cur?.height || (levels.length ? Math.max(...levels.map((l) => l.height)) : 0);
      if (h > 0) setQualityLabel(`${h}P`);
      else if (v.videoHeight > 0) setQualityLabel(`${v.videoHeight}P`);
      // 片头跳过（用户新增反馈）：新集元数据就绪后立即 seek 到记录的片头位置，
      // 而不是等自然播放到该点——切集/选集后要直接从片头点开始播。
      const head = markHeadRef.current;
      if (mode === 'vod' && head !== null && !autoSkippedRef.current.head && Number.isFinite(v.duration)) {
        const target = Math.min(head, v.duration - 1);
        if (target > 0) {
          autoSkippedRef.current.head = true; // 防止 timeupdate 再重复跳、也防手动拖动被拉回
          try {
            v.currentTime = target;
            setCur(target);
            markSeekBuffering();
            onProgress?.({ time: target });
          } catch {
            /* ignore */
          }
        }
      }
    };
    // 第4条：只有起播/上集/下集（effect 与 changeEp 里 setBuffering）才黑屏；中间卡顿只在画面显示"加载中"
    const onWaiting = () => setSeekBuffering(true);
    // 第5条：画面真的动了（playing/seeked）才清除"加载中"
    const onPlaying = () => {
      setBuffering(false);
      setSeekBuffering(false);
    };
    const onSeeked = () => {
      setSeekBuffering(false);
      // 用户手动拖动/点击进度条规则（新增反馈）：
      //  · 拖到「片头点之前」→ 本集不再自动跳片头（用户想看片头）
      //  · 拖到「片尾点之后」→ 本集不再自动切下一集（用户想看片尾/彩蛋），并取消已排队的切集定时器
      // 下一集由 changeEp 重置 autoSkippedRef，重新按记录点生效。
      if (mode === 'vod') {
        const h = markHeadRef.current;
        const tl = markTailRef.current;
        const t = v.currentTime || 0;
        if (h !== null && t < h) autoSkippedRef.current.head = true;
        if (tl !== null && t > tl) {
          autoSkippedRef.current.tail = true;
          window.clearTimeout(tailTimerRef.current);
        }
      }
    };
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
      // 第10条(v1.0.11)：3 秒自动隐藏时，控件与小锁一起隐藏（未锁定态）。
      if (playRef.current) hideTimer.current = window.setTimeout(() => { setHideUi(true); setShowLock(false); }, 3000);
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
          // 未锁定态：点屏幕把控件和小锁一起显隐（第10条 v1.0.11）
          setHideUi((curHidden) => {
            if (curHidden) {
              // 当前隐藏 → 显示：小锁跟着一起显示，armHide 3 秒后一起隐藏
              setShowLock(true);
              window.clearTimeout(lockTimer.current);
              armHide();
              return false;
            }
            // 当前显示 → 隐藏：连同小锁一起隐藏
            window.clearTimeout(hideTimer.current);
            window.clearTimeout(lockTimer.current);
            setShowLock(false);
            return true;
          });
        }, 300);
      }
    }
  };

  const setSkip = (kind: 'head' | 'tail') => {
    if (mode === 'live') return;
    const isHead = kind === 'head';
    const curMark = isHead ? markHeadRef.current : markTailRef.current;
    const label = isHead ? '片头' : '片尾';
    // 第3条(v1.0.10)：点一下记录当前时间点，再点一下取消（原来"再点跳到该位置"语义做反了）。
    if (curMark !== null) {
      if (isHead) {
        setMarkHead(null);
        markHeadRef.current = null;
        updateSettingsGlobal({ skipIntro: 0 });
      } else {
        setMarkTail(null);
        markTailRef.current = null;
        updateSettingsGlobal({ skipOutro: 0 });
        window.clearTimeout(tailTimerRef.current);
      }
      toast(`${label}已取消`);
      return;
    }
    const v = videoRef.current;
    const val = Math.floor(v?.currentTime ?? cur);
    if (isHead) {
      setMarkHead(val);
      markHeadRef.current = val;
      autoSkippedRef.current.head = false;
      updateSettingsGlobal({ skipIntro: val });
      toast(`${label}已设 ${fmtClock(val)} · 后续每集自动跳过`);
    } else {
      setMarkTail(val);
      markTailRef.current = val;
      autoSkippedRef.current.tail = false;
      updateSettingsGlobal({ skipOutro: val });
      toast(`${label}已设 ${fmtClock(val)} · 后续每集到点 2 秒后下一集`);
    }
  };

  const changeEp = (next: number) => {
    if (mode === 'live') return;
    const n = Math.max(1, Math.min(totalEps, next));
    setEp(n);
    // 第3条(v1.0.10)：换集重置片头片尾跳过标志，并清掉上一集残留的片尾定时器（若手动切集）。
    window.clearTimeout(tailTimerRef.current);
    autoSkippedRef.current = { head: false, tail: false };
    setBuffering(true);
    setPlay(true);
    onProgress?.({ epIdx: n - 1, time: 0, playing: true });
    toast(`第${n}集`);
  };
  const nextEp = () => changeEp(ep + 1);
  const prevEp = () => changeEp(ep - 1);
  // 第3条(v1.0.10)：片尾定时器通过 ref 调最新 nextEp，避免 timeupdate 监听器闭包捕获旧 ep。
  nextEpRef.current = nextEp;
  useEffect(() => () => window.clearTimeout(tailTimerRef.current), []);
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

  // 第6条(v1.0.10)：横屏选台改用真实频道列表的 group 分类（与竖屏 PhoneLive 一致），
  // 不再硬编码 CCTV/卫视/地方 假分类。activeCat 默认落在第一个真实分类。
  const cats = useMemo(() => {
    const set = new Set<string>();
    for (const c of channels) if (c.group) set.add(c.group);
    return set.size ? ['全部', ...Array.from(set)] : ['全部'];
  }, [channels]);
  useEffect(() => {
    if (!cats.includes(activeCat)) setActiveCat(cats[0] ?? '全部');
  }, [cats, activeCat]);
  const panelChannels = useMemo(
    () => (activeCat === '全部' ? channels : channels.filter((c) => c.group === activeCat)),
    [channels, activeCat],
  );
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
            {/* 第9条(v1.0.10)：共享 video 的横屏宿主；video 由 PhoneApp 持有并 append 进来。
                V1.0.20 第4条：不再用 React 写死 width/height —— 那会在每次重渲染时覆盖 JS
                按实测宽高算出的 16:9 盒子，导致直播画面被裁。尺寸全权交给 useLayoutEffect。 */}
            <div ref={hostRef} />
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
                // v1.0.18 第6条：横竖屏统一用全局弹幕样式（默认白色）——旧版横屏写死黄色 #ffd23f，
                // 与竖屏/影视仓的白色弹幕不一致，用户明确要求白色。
                style={getSettings().danmakuStyle}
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
          {/* 第11条(v1.0.10)：原内联 opacity 用 0.25，覆盖了 .fs.hide-ui .ls-play{opacity:0}，
              导致隐藏控件时小锁仍半透明可见；改为 0，与 .fs-lock-mini 一致，隐藏时彻底消失。 */}
          <button className="ls-play" onClick={toggleLock} style={{ opacity: showLock ? 1 : 0 }}>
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
                    const next = !danmu;
                    setDanmu(next);
                    // v1.0.15 第7条：横屏切换弹幕同步写回设置，竖屏/设置页保持一致。
                    updateSettingsGlobal({ enableDanmaku: next });
                    toast(next ? '弹幕已开' : '弹幕已关');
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
                {/* 第2条(v1.0.10)：底部清晰度按钮显示真实档位（如 1080P/4K），与顶部 chip 一致；
                    多档时点击 cycleQual 循环切换，单档时点击提示当前真实清晰度。 */}
                <button className="fs-txt" onClick={cycleQual}>{qualityLabel || '清晰度'}</button>
                <button className="fs-txt" onClick={() => setSheet({ title: '选集', body: 'eps' })}>选集</button>
                {/* v1.0.12 第2条：直播模式不做画面尺寸选项，画面固定 contain 完整显示。 */}
                {mode !== 'live' && (
                  <button
                    className="fs-txt"
                    onClick={() => {
                      const next = (size + 1) % SIZES.length;
                      setSize(next);
                      // v1.0.15 第3条：调试信息带上当前档位/fit/视频原始尺寸，
                      // 下次真机反馈一帧即可确认到底哪一档生效（避免再猜 objectFit 被谁覆盖）。
                      const v = videoRef.current;
                      const wh = v ? `${v.videoWidth}×${v.videoHeight}` : '?';
                      toast(`画面尺寸：${SIZES[next].label}（fit=${SIZES[next].fit} 源=${wh}）`);
                    }}
                  >
                    {SIZES[size].label}
                  </button>
                )}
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
                          {longNames && eps0[i]?.name ? epLabel(eps0[i].name, i + 1) : i + 1}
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
                      {panelChannels.map((ch) => (
                        <div
                          key={ch.url}
                          className={`ch-item${channel?.url === ch.url ? ' on' : ''}`}
                          onClick={() => {
                            setSheet(null);
                            // 第6条(v1.0.10)：真正切台——回写频道，触发播放 effect 重新挂载该频道流。
                            onSelectChannel?.(ch);
                            toast('切换到 ' + ch.name);
                          }}
                        >
                          {ch.name}
                        </div>
                      ))}
                      {!panelChannels.length && <div className="live-hint">该分类暂无频道</div>}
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
