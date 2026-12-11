// 手机端竖屏播放器：1:1 原型 §7 p-player。真实 resolvePlay + HLS 后端，交互按定版。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaItem, SourceConfig } from '@/engine';
import { resolvePlay } from '@/lib/player';
import { attachHlsWithBackend, getLevels, getCurrentLevel, setLevel } from '@/lib/hlsPlayer';
import { markMedia } from '@/lib/mediaProbe';
import { recordSourceError } from '@/lib/sourceErrorLog';
import { downloadStore } from '@/lib/downloads';
import { useDisableSwipeBack } from '@/lib/swipeBack';
import { getSettings, updateSettingsGlobal, useSettings } from '@/lib/settings';
import { useDanmakuText } from '@/lib/useDanmaku';
import { DanmakuLayer } from '@/shared/components/Danmaku';
import type { PlaybackSnapshot } from '../playback';
import { fmtClock, lineGroupsOf, epGroupSize, isLongEpName, epLabel } from '../common';
import { gradientFor } from '@/lib/cover';
import { PhoneIcon } from '../icons';
import { PhoneCastSheet } from '../PhoneCastSheet';

const SPEEDS = [1, 1.5, 2, 0.5];
const DECODES = ['系统', 'IJK硬解', 'IJK软解', 'EXO'];

/** 第13条：竖屏播放页背景——有封面直接用封面图铺底（配合 CSS 模糊+压暗），无封面用片名渐变兜底。 */
function episodeBgStyle(item: MediaItem): React.CSSProperties {
  const cover = (item.cover || '').trim();
  if (/^https?:\/\//i.test(cover) || cover.startsWith('data:')) {
    return { backgroundImage: `url("${cover.replace(/"/g, '%22')}")` };
  }
  return { backgroundImage: gradientFor(item.title || '幕海') };
}

/** 片头/片尾 toggle 行：自治组件，读全局 settings，点击立即刷新数字（P86）。
 *  点一下设为当前播放时间（变数字），再点一下取消（变回"未设置"）。 */
function SkipSettingRows({ getTime, toast }: { getTime: () => number; toast: (m: string) => void }) {
  const { settings, update } = useSettings();
  const toggle = (field: 'skipIntro' | 'skipOutro', label: string) => {
    const cur = settings[field] || 0;
    const next = cur > 0 ? 0 : Math.floor(getTime());
    update({ [field]: next } as any);
    toast(next > 0 ? `${label}已设 ${fmtClock(next)}` : `${label}已取消`);
  };
  return (
    <div className="ps-skip-wrap">
      <div className="ps-skip" onClick={() => toggle('skipIntro', '片头')}>
        <span>片头</span>
        <span className="sv">{(settings.skipIntro || 0) > 0 ? fmtClock(settings.skipIntro) : '未设置'}</span>
      </div>
      <div className="ps-skip" onClick={() => toggle('skipOutro', '片尾')}>
        <span>片尾</span>
        <span className="sv">{(settings.skipOutro || 0) > 0 ? fmtClock(settings.skipOutro) : '未设置'}</span>
      </div>
    </div>
  );
}

/** 缓存浮窗：清晰度/后续集数读写真实设置，开始缓存落真实下载队列（设置→下载管理可见）。 */
function CacheSheet({
  item,
  episodes,
  startEp,
  fallbackUrl,
  toast,
}: {
  item: MediaItem;
  episodes: Array<{ url: string }>;
  startEp: number;
  fallbackUrl: string;
  toast: (m: string) => void;
}) {
  const gs = getSettings();
  const [quality, setQuality] = useState<'standard' | 'high' | 'lossless'>(gs.cacheQuality);
  const [nextCount, setNextCount] = useState(gs.cacheNextEpisodes);
  const qSeq: Array<{ k: 'standard' | 'high' | 'lossless'; label: string }> = [
    { k: 'standard', label: '480P' }, { k: 'high', label: '720P' }, { k: 'lossless', label: '1080P' },
  ];
  const nextSeq = [0, 1, 3, 5];
  const start = () => {
    const count = 1 + Math.max(0, nextCount);
    let added = 0;
    for (let i = startEp; i < Math.min(startEp + count, episodes.length); i++) {
      const e = episodes[i];
      if (!e?.url) continue;
      downloadStore.start({ ...item, id: `${item.id}#ep${i}`, title: `${item.title} 第${i + 1}集`, playUrl: e.url });
      added++;
    }
    if (added === 0 && fallbackUrl) {
      downloadStore.start({ ...item, title: `${item.title} 第${startEp + 1}集`, playUrl: fallbackUrl });
      added++;
    }
    document.querySelector('#ov')?.classList.remove('show');
    toast(added ? `已加入缓存队列：${added} 集（可在 设置→下载管理 查看）` : '暂无可缓存的地址');
  };
  return (
    <>
      <div className="ps-group">
        <div className="gt">缓存清晰度</div>
        <div className="ps-pill">
          {qSeq.map((q) => (
            <button key={q.k} className={quality === q.k ? 'on' : ''} onClick={() => { setQuality(q.k); updateSettingsGlobal({ cacheQuality: q.k }); }}>
              {q.label}
            </button>
          ))}
        </div>
      </div>
      <div className="ps-group">
        <div className="gt">缓存后续集数</div>
        <div className="ps-pill">
          {nextSeq.map((n) => (
            <button key={n} className={nextCount === n ? 'on' : ''} onClick={() => { setNextCount(n); updateSettingsGlobal({ cacheNextEpisodes: n }); }}>
              {n === 0 ? '关闭' : n + ' 集'}
            </button>
          ))}
        </div>
      </div>
      <div className="ps-acts">
        <button onClick={start}>开始缓存</button>
      </div>
    </>
  );
}

export function PhonePlayer({
  item,
  sources,
  isFav,
  onToggleFav,
  onLandscape,
  onClose,
  toast,
  openSheet,
  playback,
  onProgress,
  paused = false,
  videoRef: sharedVideoRef,
  hostRef,
}: {
  item: MediaItem;
  sources: SourceConfig[];
  isFav: boolean;
  onToggleFav: () => void;
  onLandscape: (item: MediaItem, episodeIndex: number, snap: PlaybackSnapshot) => void;
  onClose: () => void;
  toast: (m: string) => void;
  openSheet: (title: string, body: React.ReactNode) => void;
  playback: PlaybackSnapshot;
  onProgress: (patch: Partial<PlaybackSnapshot>) => void;
  paused?: boolean;
  /** 第9条(v1.0.10)：横竖屏共用的 video 元素（来自 PhoneApp）。 */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** 第9条(v1.0.10)：共享 video 在竖屏的宿主容器。 */
  hostRef: React.RefObject<HTMLDivElement>;
}) {
  // 播放器期间禁用边缘滑动返回，画面内左右滑专用于快进/快退
  useDisableSwipeBack();
  // v1.0.15 第7条：弹幕开关（默认开，读全局设置），按片名拉取 B 站弹幕。
  const [danmu, setDanmu] = useState<boolean>(() => !!getSettings().enableDanmaku);
  const { items: danmuItems } = useDanmakuText(item?.title, danmu && !!item);
  const groups = useMemo(() => lineGroupsOf(item), [item]);
  const [lineIdx, setLineIdx] = useState(playback.lineIdx);
  const [epIdx, setEpIdx] = useState(playback.epIdx);
  const [playing, setPlaying] = useState(playback.playing);
  const [cur, setCur] = useState(playback.time);
  // V1.0.21 第1条：进度条时长不再写死 2779（假的 46:19）。视频没加载成功时
  // timeupdate/loadedmetadata 不触发，写死值会让所有播不了的源都停在假进度。初始 0，
  // 真正时长由 onMeta 用 video.duration 写入；加载失败就一直显示 00:00。
  const [dur, setDur] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(() => {
    const i = SPEEDS.indexOf(playback.speed);
    return i >= 0 ? i : 0;
  });
  const [decodeIdx, setDecodeIdx] = useState(() => {
    // 解码偏好真实记忆：从落盘的 mhai_decode_pref 恢复（设置页与播放器共享）
    try {
      const v = localStorage.getItem('mhai_decode_pref');
      const i = v ? DECODES.indexOf(v) : -1;
      return i >= 0 ? i : 1;
    } catch {
      return 1;
    }
  });
  const [zoomIdx, setZoomIdx] = useState(0);
  const [fav, setFav] = useState(isFav);
  const [buffering, setBuffering] = useState(false);
  // P79：清晰度标签显示实际档位（如 1080P），而非文字"清晰度"
  const [qualityLabel, setQualityLabel] = useState('1080P');
  // 快进/快退/拖进度时的"画面上加载中"——不盖黑屏（P76）
  const [seekBuffering, setSeekBuffering] = useState(false);
  const [gestureTip, setGestureTip] = useState<{ text: string; id: number } | null>(null);
  const [epGroup, setEpGroup] = useState(0);
  // v1.0.16 B3：本次起播的诊断结果（真机直接显示在选集底色框，截图即可看）。
  // 记录 resolvePlay 的直链解析结果 / 失败原因，专治「能搜不能播」的定位。
  // V1.0.21：不再在选集下方显示黄字，仅保留 setPlayDiag 调用处的诊断记录副作用。
  const [, setPlayDiag] = useState<string>('');
  // 第9条(v1.0.10)：videoRef 改为 props 传入的共享 video（不再本地创建），
  // 所有 videoRef.current 引用自动指向 PhoneApp 持有的同一节点。
  const videoRef = sharedVideoRef;
  const hideTimer = useRef<number | undefined>(undefined);
  const tipTimer = useRef<number | undefined>(undefined);
  // 第9条(v1.0.10)：缩放模式写到共享 video（切到横屏后由横屏接管 objectFit）。
  // v1.0.13 第3条：加宿主隔离——只有竖屏宿主真正持有 video 时才写缩放。
  // 进横屏后 video 被移到横屏宿主，竖屏 effect 即使因 paused/zoomIdx 变化重跑，
  // 也不会把 cover 写回覆盖横屏的 contain（否则字幕被裁、画面放大）。
  useEffect(() => {
    const v = videoRef.current;
    if (v && !paused && hostRef.current && v.parentElement === hostRef.current) {
      v.style.width = '100%';
      v.style.height = '100%';
      v.style.objectFit = ZOOMS[zoomIdx];
      v.style.background = '#000';
    }
  }, [videoRef, zoomIdx, paused, hostRef]);
  const episodes = groups[lineIdx] ?? [];
  const ep = episodes[epIdx];
  const ZOOMS = ['contain', 'cover', 'fill', 'none'] as const;
  const ZOOM_LABELS = ['原始', '适应', '拉伸', '裁剪'];

  // 当前播放 URL（供投屏用）
  const playUrlRef = useRef<string>('');

  // 第9条(v1.0.10)：横竖屏共用一个 video，不再"竖屏暂停 + 横屏另播"。
  // 关键：paused=true（横屏期间）时竖屏绝不能碰共享 video——否则横屏每 2s 上报
  // progress 都会触发本 effect、反复 pause 共享 video 打断横屏播放。
  // 因此本 effect 只在 paused 变化的那一瞬做一次切换处理，playback 变化不再介入。
  const wasPausedRef = useRef(false);
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (paused) {
      // 进入横屏：仅标记，不再 pause/mute（共享 video 交横屏接管，避免打断）。
      wasPausedRef.current = true;
      return;
    }
    // 回到竖屏：解除静音，并用横屏写回的 playback 快照对齐集数/进度/倍速/线路。
    v.muted = false;
    if (wasPausedRef.current) {
      wasPausedRef.current = false;
      setEpIdx(playback.epIdx);
      setLineIdx(playback.lineIdx);
      setCur(playback.time);
      const si = SPEEDS.indexOf(playback.speed);
      if (si >= 0) setSpeedIdx(si);
      // 共享 video 里已是横屏播的内容：只在集数真变了时对进度做轻量校准，
      // 不重新 attach（URL 去重会跳过），避免切换回竖屏又转圈。
      try {
        if (Math.abs(v.currentTime - playback.time) > 1.5) v.currentTime = playback.time;
        v.playbackRate = playback.speed;
      } catch {
        /* ignore */
      }
    }
    // 只依赖 paused：playback 高频变化不得触发（否则横屏被打断）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  // 第7条：当前集播完自动切下一集。用 ref 持有最新值，避免 ended 监听闭包捕获旧 epIdx。
  const epIdxRef = useRef(epIdx);
  const epsRef = useRef(episodes);
  epIdxRef.current = epIdx;
  epsRef.current = episodes;
  // 第9条(v1.0.10)：共享 video 后横屏播完也会触发本监听；用 ref 持有 paused，
  // 横屏期间（paused=true）忽略，交给横屏自己的 ended 处理，避免双重切集。
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onEnded = () => {
      if (pausedRef.current) return;
      const next = epIdxRef.current + 1;
      if (next < epsRef.current.length) {
        setEpIdx(next);
        onProgress({ epIdx: next, time: 0 });
        toast(`自动播放第 ${next + 1} 集`);
      }
    };
    v.addEventListener('ended', onEnded);
    return () => v.removeEventListener('ended', onEnded);
  }, []);

  // 起播 / 换集 / 换线路：加载黑屏 + 起播后消失，恢复倍速与续播进度
  useEffect(() => {
    let alive = true;
    const videoEl = videoRef.current;
    setCur(0);
    setBuffering(true);
    const isSwitch = epIdx > 0 || lineIdx > 0 || playback.time > 0;
    const base: MediaItem = { ...item, playUrl: ep?.url ?? item.playUrl, id: ep?.url || item.id };
    resolvePlay(base, sources)
      .then((r) => {
        if (!alive) return;
        // v1.0.16 B3：把直链解析结果写进选集框诊断（真机截图可见）。
        if (!r.playUrl) {
          // V1.0.20 第9条：JS 源 play() 返回空但没抛异常，原来只有黄条、不进源错误区。
          // 这里补一条错误记录，闪电影视/4kvm/4kcz 等就能在开发者面板下方直接看到。
          const em = `play() 返回空地址（源未给出可播直链，桥/解析接口可能失败或规则吞错）`;
          recordSourceError('play', em, item.sourceName, '播放');
          setPlayDiag(`【${item.sourceName}】源未返回播放地址（play() 返回空）。桥/解析接口可能失败，详见开发者调试面板。`);
          setBuffering(false);
          return;
        }
        setPlayDiag(`【${item.sourceName}】已取到直链，host=${(() => { try { return new URL(r.playUrl).host; } catch { return '相对地址'; } })()}`);
        if (!videoEl) return;
        playUrlRef.current = r.playUrl;
        // 第4/11条(v1.0.11)：点播起播上下文写进媒体链路日志
        markMedia('info', '▶ 点播起播', `${item.title} · 第${epIdx + 1}集 · 线路${lineIdx + 1} · URL=${r.playUrl.slice(0, 160)}`);
        attachHlsWithBackend(videoEl, r.playUrl, {
          headers: r.raw?.headers as Record<string, string> | undefined,
          onError: () => {
            setBuffering(false);
            toast('该线路无法播放，请换集或换线路');
          },
        });
        videoEl.playbackRate = SPEEDS[speedIdx];
        const startAt = () => {
          if (!alive) return;
          // 片头跳过（用户新增反馈）：新集起播直接 seek 到设置里记录的片头位置，
          // 切集/选集后从片头点开始播，而不是等自然播到该点。
          const head = getSettings().skipIntro || 0;
          if (head > 0 && Number.isFinite(videoEl.duration) && head > 0) {
            const target = Math.min(head, videoEl.duration - 1);
            if (target > 0) {
              try {
                videoEl.currentTime = target;
                setCur(target);
                onProgress({ time: target });
              } catch {
                /* ignore */
              }
            }
          } else if (isSwitch && playback.time > 0 && epIdx === playback.epIdx) {
            // 续播：仅首次进入或切换回来的同一集，恢复进度；换集从头
            try {
              videoEl.currentTime = Math.min(playback.time, (videoEl.duration || playback.time) - 1);
            } catch {
              /* ignore */
            }
          }
          setBuffering(false);
          videoEl
            .play()
            .then(() => setPlaying(true))
            .catch(() => {});
        };
        if (videoEl.readyState >= 2) startAt();
        else videoEl.addEventListener('loadedmetadata', startAt, { once: true });
      })
      .catch((e: any) => {
        if (!alive) return;
        setBuffering(false);
        const msg = e?.message || '解析播放地址失败';
        // V1.0.20 第9条：解析抛错也进源错误区，开发者面板直接可见
        recordSourceError('play', msg, item.sourceName, '播放');
        setPlayDiag(`【${item.sourceName}】解析失败：${msg}`);
        toast(msg);
      });
    // 第9条(v1.0.10)：共享 video 后 cleanup 不再 detach——切集/换线路时由
    // attachHlsWithBackend 内部先 detach 再 attach；退出播放器由 PhoneApp 统一销毁。
    // 若这里 detach，切回竖屏时会把横屏正在用的 hls 销毁。
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, lineIdx, epIdx, sources]);

  // 进度 / 时长同步 + 播放中定时上报（节流 2s）
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => {
      setCur(v.currentTime || 0);
    };
    const onMeta = () => {
      setDur(Number.isFinite(v.duration) ? v.duration : 0);
      // 第3条(v1.0.8)：显示影片实际清晰度（当前档优先，回退最高档，再回退视频原生高度）
      const levels = getLevels(v);
      const curLvl = getCurrentLevel(v);
      const cur = levels.find((l) => l.index === curLvl);
      const h = cur?.height || (levels.length ? Math.max(...levels.map((l) => l.height)) : 0);
      if (h > 0) setQualityLabel(`${h}P`);
      else if (v.videoHeight > 0) setQualityLabel(`${v.videoHeight}P`);
    };
    // 第4条：只有起播/换集（effect 里 setBuffering）才黑屏；中间卡顿只在画面上显示"加载中"
    const onWaiting = () => setSeekBuffering(true);
    // 第5条：画面真的开始动了（playing/seeked）才清除"加载中"，不再用定时器到点就清。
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

  useEffect(() => {
    const id = window.setInterval(() => {
      if (paused) return; // 横屏期间不上报，避免竖屏旧进度覆盖横屏快照（第5条）
      const v = videoRef.current;
      if (v) onProgress({ time: v.currentTime, playing: !v.paused, speed: v.playbackRate || 1 });
    }, 2000);
    return () => window.clearInterval(id);
  }, [onProgress, paused]);

  // 第6条：控件显隐改用 React state 驱动（照老仓库 controlsVisible 方案），
  // 不再直接 classList 操作 DOM——那样会被任何一次重渲染覆盖，导致显隐失效。
  const [uiHidden, setUiHidden] = useState(false);
  // 第6条：仅"播放中"才启动 3 秒自动隐藏；暂停/加载时保持控件常显。
  const armHide = useCallback((forceShow = false) => {
    if (forceShow) setUiHidden(false);
    window.clearTimeout(hideTimer.current);
    if (playing) hideTimer.current = window.setTimeout(() => setUiHidden(true), 3000);
  }, [playing]);
  // 黑屏加载时强制显示所有控件/标题（第6条）；起播后由 playing 触发 3 秒自动隐藏。
  useEffect(() => {
    if (buffering) {
      window.clearTimeout(hideTimer.current);
      setUiHidden(false);
    }
  }, [buffering]);
  useEffect(() => {
    if (playing) armHide();
    else {
      window.clearTimeout(hideTimer.current);
      setUiHidden(false); // 暂停时常显
    }
    return () => window.clearTimeout(hideTimer.current);
  }, [playing, armHide]);

  const showGestureTip = (text: string) => {
    setGestureTip({ text, id: Date.now() });
    window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => setGestureTip(null), 900);
  };

  const togglePlay = (showAllUI = false) => {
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
    // 第6条：隐藏时双击暂停 → 显示所有控件（暂停态不会自动隐藏）
    if (showAllUI) {
      window.clearTimeout(hideTimer.current);
      setUiHidden(false);
    }
  };

  // 第5条：拖动/点击进度条显示"加载中"，由 video 的 playing/seeked 事件清除——画面真的动了才消失。
  const markSeekBuffering = () => setSeekBuffering(true);
  const seekFromClientX = (clientX: number, el: HTMLElement) => {
    const v = videoRef.current;
    const bar = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - bar.left) / bar.width) * 100));
    if (v && Number.isFinite(v.duration)) v.currentTime = (pct / 100) * v.duration;
    setCur((pct / 100) * dur);
    markSeekBuffering();
  };
  const [dragging, setDragging] = useState(false);
  const onBarDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX, e.currentTarget);
  };
  const onBarMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) seekFromClientX(e.clientX, e.currentTarget);
  };
  const onBarUp = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  // 第6条：单击显隐 / 隐藏时双击暂停并显示所有控件 + 左右滑动快进快退
  const lastTap = useRef(0);
  const singleTapTimer = useRef<number | undefined>(undefined);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onStageTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (t) touchStart.current = { x: t.clientX, y: t.clientY };
  };
  const onStageTouchEnd = (e: React.TouchEvent) => {
    const t = e.changedTouches[0];
    const start = touchStart.current;
    touchStart.current = null;
    if (!t || !start) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      // 右滑快进、左滑快退；第4条：提示显示"滑动后的时间 / 本集总时长"，放画面中间顶部
      const delta = dx > 0 ? 30 : -30;
      const v = videoRef.current;
      if (v && Number.isFinite(v.duration)) {
        const target = Math.max(0, Math.min(v.duration, v.currentTime + delta));
        v.currentTime = target;
        setCur(target);
        markSeekBuffering();
        showGestureTip(`${fmtClock(target)} / ${fmtClock(v.duration)}`);
      }
      return;
    }
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        // 双击：取消待执行的单击，暂停播放并显示所有控件（第6条）
        lastTap.current = 0;
        window.clearTimeout(singleTapTimer.current);
        togglePlay(true);
      } else {
        lastTap.current = now;
        window.clearTimeout(singleTapTimer.current);
        singleTapTimer.current = window.setTimeout(() => {
          lastTap.current = 0;
          setUiHidden((h) => {
            const next = !h;
            if (!next) armHide(); // 显示后：播放中重设 3 秒自动隐藏；暂停时常显
            return next;
          });
        }, 300);
      }
    }
  };

  const switchQuality = () => {
    const v = videoRef.current;
    const levels = getLevels(v);
    if (levels.length < 2) {
      // 第3条：没有多个清晰度就显示当前清晰度（不报错）
      const h = levels[0]?.height || v?.videoHeight || 0;
      return toast(h ? `当前清晰度：${h}P` : '当前线路为单一清晰度');
    }
    const curLvl = getCurrentLevel(v);
    // 以当前档为最高，向低档循环，不越级点回高档
    const ordered = [...levels].sort((a, b) => b.height - a.height);
    const idx = ordered.findIndex((l) => l.index === curLvl);
    const next = idx < 0 ? 0 : (idx + 1) % ordered.length;
    setLevel(v, ordered[next].index);
    setQualityLabel(`${ordered[next].height}P`);
    toast(`清晰度：${ordered[next].height}P`);
  };

  const setSpeed = (idx: number) => {
    setSpeedIdx(idx);
    const v = videoRef.current;
    if (v) v.playbackRate = SPEEDS[idx];
    onProgress({ speed: SPEEDS[idx] });
    toast(`倍速：${SPEEDS[idx]}x`);
  };

  const pickEp = (i: number) => {
    setEpIdx(i);
    onProgress({ epIdx: i, time: 0 });
    toast(`播放第 ${i + 1} 集`);
  };

  const switchLine = (i: number) => {
    setLineIdx(i);
    setEpIdx(0);
    setEpGroup(0);
    onProgress({ lineIdx: i, epIdx: 0, time: 0 });
    toast(`切换线路：${i + 1}`);
  };

  const goLandscape = () => {
    const v = videoRef.current;
    onProgress({
      time: v?.currentTime ?? cur,
      playing: playing,
      speed: SPEEDS[speedIdx],
      qualityIndex: qualityIdxSafe(v),
      lineIdx,
      epIdx,
    });
    // 原生旋转由 PhoneApp 的 enterLandscape 统一触发（桥未就绪自动等待/校验）
    onLandscape(item, epIdx, {
      time: v?.currentTime ?? cur,
      playing,
      speed: SPEEDS[speedIdx],
      qualityIndex: qualityIdxSafe(v),
      lineIdx,
      epIdx,
    });
  };
  const qualityIdxSafe = (v: HTMLVideoElement | null) => {
    const levels = getLevels(v);
    if (!levels.length) return 0;
    const curLvl = getCurrentLevel(v);
    const ordered = [...levels].sort((a, b) => b.height - a.height);
    const idx = ordered.findIndex((l) => l.index === curLvl);
    return idx < 0 ? 0 : idx;
  };

  const toggleFavLocal = () => {
    const next = !fav;
    setFav(next);
    onToggleFav();
    toast(next ? '已加入收藏' : '已取消收藏');
  };

  // 第26条：日期名/长名每组 40（一行 4 个），序列号每组 50（一行 5 个）
  const EP_GROUP = epGroupSize(episodes);
  const longNames = isLongEpName(episodes);
  const groupCount = Math.ceil(episodes.length / EP_GROUP);
  const groupStart = epGroup * EP_GROUP;
  const visibleEps = episodes.slice(groupStart, groupStart + EP_GROUP);

  // 第20条：背景按封面/片名取色——有封面用封面模糊铺底，无封面用片名决定的渐变。
  const coverBg = episodeBgStyle(item);

  return (
    <div className="page show p-player-page" id="p-player">
      {/* 第13条：按封面取色铺底（封面图模糊+压暗），无封面回退片名渐变 */}
      <div className="p-cover-bg" style={coverBg} />
      <div
        className={`p-stage${buffering ? ' is-buffering' : ''}${uiHidden ? ' ui-hidden' : ''}`}
        onTouchStart={onStageTouchStart}
        onTouchEnd={onStageTouchEnd}
      >
        {/* 第9条(v1.0.10)：共享 video 的竖屏宿主；video 元素由 PhoneApp 持有并 append 进来。
            object-fit 由下方 effect 写到共享 video 上（缩放模式随竖屏 ZOOMS）。 */}
        <div
          ref={hostRef}
          className="p-video"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: '#000' }}
        />
        {/* 加载全黑遮罩：起播 / 换集 / 缓冲时显示，出画面后消失 */}
        {buffering && (
          <div className="p-buffer">
            <span className="spin" />
            <span>加载中…</span>
          </div>
        )}
        {/* P76：快进/快退/拖进度时，画面上显示加载中（半透明，不盖黑屏） */}
        {seekBuffering && !buffering && (
          <div className="p-seek-buf"><span className="spin" />加载中</div>
        )}
        {gestureTip && <div className="p-gesture-tip" key={gestureTip.id}>{gestureTip.text}</div>}
        {/* v1.0.15 第7条：竖屏弹幕层——开关开且有弹幕时飘屏，盖在画面上、不挡控制栏 */}
        {danmu && danmuItems.length > 0 && (
          <DanmakuLayer
            active={playing}
            seed={`${item?.id || ''}-${epIdx}`}
            items={danmuItems}
            style={getSettings().danmakuStyle}
          />
        )}
        <div className="p-top">
          <button className="back" onClick={onClose} aria-label="返回">
            <PhoneIcon name="i-back" />
          </button>
          <div className="ttl-wrap">
            <div className="ttl" id="pTitle">
              {item.title} · 第{String(epIdx + 1).padStart(2, '0')}集
            </div>
            <div className="res-tag" id="pRes">{qualityLabel}</div>
          </div>
          {/* v1.0.15 第7条：弹幕开关（投屏左侧），点一下开/关，默认开 */}
          <button
            className={`act${danmu ? ' on' : ''}`}
            onClick={() => {
              const next = !danmu;
              setDanmu(next);
              updateSettingsGlobal({ enableDanmaku: next });
              toast(next ? '弹幕已开' : '弹幕已关');
            }}
            aria-label={danmu ? '关闭弹幕' : '开启弹幕'}
            title={danmu ? '弹幕开' : '弹幕关'}
          >
            <PhoneIcon name="i-danmu" />
          </button>
          <button
            className="act"
            onClick={() => openSheet('投屏-底部', <PhoneCastSheet videoUrl={playUrlRef.current} toast={toast} />)}
          >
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
        <button className="p-big" id="pBig" onClick={() => togglePlay()}>
          <PhoneIcon name={playing ? 'i-pause' : 'i-play'} />
        </button>
        <div className="p-ctrl">
          <span className="t">{fmtClock(cur)}</span>
          <div
            className={`bar${dragging ? ' dragging' : ''}`}
            onPointerDown={onBarDown}
            onPointerMove={onBarMove}
            onPointerUp={onBarUp}
            onPointerCancel={onBarUp}
          >
            <i style={{ width: `${dur ? (cur / dur) * 100 : 0}%` }} />
            <b style={{ left: `${dur ? (cur / dur) * 100 : 0}%` }} />
          </div>
          <span className="t">{fmtClock(dur)}</span>
          <button className="rot" onClick={goLandscape} aria-label="横屏">
            <PhoneIcon name="i-expand" />
          </button>
        </div>
      </div>

      <div className="p-info">
        <div className="t1" id="pName">
          {item.title}
        </div>
        <div className="qlt-line">
          <span className="qlt" onClick={switchQuality}>
            {qualityLabel}
          </span>
        </div>
        {/* 第15条：评分 / 年份 / 地区 / 类型 / 导演 —— 取真实数据（raw 里的 vod_area / vod_director） */}
        <div className="meta">
          {item.score && <span className="score">★ {item.score}</span>}
          {item.year && <span>{item.year}</span>}
          {(item.raw?.area || item.raw?.vod_area) && <span>{item.raw.area || item.raw.vod_area}</span>}
          <span>{item.genre || item.raw?.type || item.raw?.vod_class || '影视'}</span>
          {(item.raw?.director || item.raw?.vod_director) && (
            <span>导演：{item.raw.director || item.raw.vod_director}</span>
          )}
        </div>
        <div className="desc" title={item.desc || ''}>{item.desc || '暂无简介'}</div>
      </div>

      <div className="p-func">
        <div
          className="f"
          onClick={() =>
            openSheet(
              '缓存',
              <CacheSheet
                item={item}
                episodes={groups[lineIdx] ?? []}
                startEp={epIdx}
                fallbackUrl={playUrlRef.current}
                toast={toast}
              />,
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
            const next = (decodeIdx + 1) % DECODES.length;
            setDecodeIdx(next);
            // 解码偏好真实落盘（设置页与播放器共享）
            try {
              localStorage.setItem('mhai_decode_pref', DECODES[next]);
            } catch {
              /* ignore */
            }
            toast('解码：' + DECODES[next]);
          }}
        >
          <span className="ib">
            <PhoneIcon name="i-sliders" />
          </span>
          <span id="decodeLbl">{DECODES[decodeIdx]}</span>
        </div>
        <div
          className="f"
          onClick={() => openSheet('投屏-底部', <PhoneCastSheet videoUrl={playUrlRef.current} toast={toast} />)}
        >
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
                    {DECODES.map((s, i) => (
                      <button
                        key={s}
                        className={i === decodeIdx ? 'on' : ''}
                        onClick={(e) => {
                          setDecodeIdx(i);
                          try {
                            localStorage.setItem('mhai_decode_pref', s);
                          } catch {
                            /* ignore */
                          }
                          e.currentTarget.parentNode
                            ?.querySelectorAll('button')
                            .forEach((b) => b.classList.remove('on'));
                          e.currentTarget.classList.add('on');
                          toast('解码：' + s);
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
                    {ZOOM_LABELS.map((s, i) => (
                      <button
                        key={s}
                        className={i === zoomIdx ? 'on' : ''}
                        onClick={(e) => {
                          setZoomIdx(i);
                          e.currentTarget.parentNode
                            ?.querySelectorAll('button')
                            .forEach((b) => b.classList.remove('on'));
                          e.currentTarget.classList.add('on');
                          toast('画面缩放：' + s);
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
                        className={i === speedIdx ? 'on' : ''}
                        onClick={(e) => {
                          setSpeed(i);
                          e.currentTarget.parentNode
                            ?.querySelectorAll('button')
                            .forEach((b) => b.classList.remove('on'));
                          e.currentTarget.classList.add('on');
                        }}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </div>
                <SkipSettingRows getTime={() => videoRef.current?.currentTime ?? cur} toast={toast} />
                <div className="ps-acts">
                  <button
                    onClick={() => {
                      const v = videoRef.current;
                      if (v) {
                        v.currentTime = 0;
                        v.play().catch(() => {});
                      }
                      setCur(0);
                      toast('已从头重播');
                      document.querySelector('#ov')?.classList.remove('show');
                    }}
                  >
                    重播
                  </button>
                  <button
                    onClick={() => {
                      pickEp(epIdx);
                      document.querySelector('#ov')?.classList.remove('show');
                      toast('已刷新当前集');
                    }}
                  >
                    刷新
                  </button>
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
            onClick={() => switchLine(i)}
          >
            {i === 0 ? '播放' : `线路${i + 1}`}
          </span>
        ))}
      </div>
      <div className="p-eps-h">
        <span>选集</span>
      </div>
      {groupCount > 1 && (
        <div className={`p-ep-groups${longNames ? ' p-ep-groups-long' : ''}`}>
          {Array.from({ length: groupCount }, (_, i) => (
            <span
              key={i}
              className={i === epGroup ? 'on' : ''}
              onClick={() => setEpGroup(i)}
            >
              {i * EP_GROUP + 1}-{Math.min((i + 1) * EP_GROUP, episodes.length)}
            </span>
          ))}
        </div>
      )}
      <div className={`p-eps${longNames ? ' p-eps-long' : ''}`} id="pEps">
        {visibleEps.map((epItem, i) => {
          const realIdx = groupStart + i;
          return (
            <button key={realIdx} className={realIdx === epIdx ? 'on' : ''} onClick={() => pickEp(realIdx)}>
              {longNames && epItem.name ? epLabel(epItem.name, realIdx + 1) : realIdx + 1}
            </button>
          );
        })}
        {!episodes.length && <div className="home-loading">该源未提供选集</div>}
        {/* V1.0.21：移除选集下方的解析诊断黄字（playDiag）。诊断信息统一收进
            「开发者面板 → 源错误区」，普通播放页不再显示，避免干扰正常观看。 */}
      </div>
    </div>
  );
}
