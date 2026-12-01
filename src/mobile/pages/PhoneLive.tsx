// 手机端直播：1:1 原型 §7 p-live + p-live-room。真实频道来自 aggregateLivesExpanded，播放用 HLS 后端。
import { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateLivesExpanded, type LiveChannelSource, type SourceConfig } from '@/engine';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { PhoneIcon } from '../icons';
import { PhoneEmptyCompact } from '../PhoneEmpty';
import { PhoneCastSheet } from '../PhoneCastSheet';

interface Group {
  sourceId: string;
  sourceName: string;
  channels: LiveChannelSource[];
}

export function PhoneLive({
  sources,
  onLandscape,
  toast,
  onAddSource,
  openSheet,
}: {
  sources: SourceConfig[];
  onLandscape: (ch: LiveChannelSource) => void;
  toast: (m: string) => void;
  onAddSource: () => void;
  openSheet: (title: string, body: React.ReactNode) => void;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [inRoom, setInRoom] = useState(false);
  const [activeCh, setActiveCh] = useState<LiveChannelSource | null>(null);
  const [playing, setPlaying] = useState(false);
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const playUrlRef = useRef<string>('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    // force：每次进入直播页都重新聚合，确保刚在源管理/直播页添加的直播源立即出现（P77）
    aggregateLivesExpanded(sources, { force: true })
      .then((r) => alive && setGroups(r.groups))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sources]);

  // 全部频道打平，按 m3u 的 group-title 分类（对齐老仓库）
  const allChannels = useMemo(() => groups.flatMap((g) => g.channels), [groups]);
  const cats = useMemo(() => {
    const set = new Set<string>();
    for (const c of allChannels) if (c.group) set.add(c.group);
    return set.size ? ['全部', ...Array.from(set)] : ['全部'];
  }, [allChannels]);
  const [activeCat, setActiveCat] = useState('全部');
  const channels = useMemo(
    () => (activeCat === '全部' ? allChannels : allChannels.filter((c) => c.group === activeCat)),
    [allChannels, activeCat],
  );

  const playChannel = (ch: LiveChannelSource) => {
    setActiveCh(ch);
    setPlaying(true);
    setBuffering(true);
    const v = videoRef.current;
    if (v && ch.url) {
      playUrlRef.current = ch.url;
      attachHlsWithBackend(v, ch.url, {
        headers: ch.headers,
        onError: () => {
          setBuffering(false);
          toast('该频道无法播放，请换一个');
        },
      });
      v.addEventListener('playing', () => setBuffering(false), { once: true });
      v.play().catch(() => setBuffering(false));
    }
  };

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const onPlaying = () => setBuffering(false);
    const onWaiting = () => setBuffering(true);
    videoEl.addEventListener('playing', onPlaying);
    videoEl.addEventListener('waiting', onWaiting);
    return () => {
      videoEl.removeEventListener('playing', onPlaying);
      videoEl.removeEventListener('waiting', onWaiting);
      detachHls(videoEl);
    };
  }, []);

  // 控件 3 秒自动隐藏；点击画面显示/隐藏（P73/P74/P75）
  const armHide = () => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.classList.remove('ui-hidden');
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => stage.classList.add('ui-hidden'), 3000);
  };
  // 点一下画面：显示时隐藏、隐藏时显示（toggle），并重设 3 秒自动隐藏
  const toggleUi = () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (stage.classList.contains('ui-hidden')) armHide();
    else {
      window.clearTimeout(hideTimer.current);
      stage.classList.add('ui-hidden');
    }
  };
  useEffect(() => {
    if (inRoom) armHide();
    return () => window.clearTimeout(hideTimer.current);
  }, [inRoom, playing]);

  if (!inRoom) {
    return (
      <div className="page show" id="p-live">
        <div className="glow" />
        <div className="sec" style={{ marginTop: 10 }}>
          <h3 style={{ fontSize: 18 }}>直播</h3>
        </div>
        {loading ? (
          <div className="live-hint">正在加载频道列表…</div>
        ) : allChannels.length === 0 ? (
          <PhoneEmptyCompact
            icon="i-tv"
            title="暂无直播源"
            desc="添加含直播的影视源或 m3u 订阅后，这里会显示频道列表"
            action="添加影视源"
            onAction={onAddSource}
          />
        ) : (
          <div className="live-hint">选择频道进入播放室</div>
        )}
        {allChannels.length > 0 && (
          <div className="live-quick" onClick={() => setInRoom(true)}>
            <span className="ib">
              <PhoneIcon name="i-live" />
            </span>
            <span className="body">
              <b>进入直播</b>
              <small>{allChannels.length} 个频道 · {cats.length - 1 || 1} 个分类</small>
            </span>
            <span className="chev">
              <PhoneIcon name="i-chev" />
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="page show" id="p-live-room" style={{ paddingBottom: 0 }}>
      <div
        className={`lr-stage${locked ? ' lock-mode' : ''}`}
        ref={stageRef}
        onClick={toggleUi}
      >
        <video
          ref={videoRef}
          className="lr-video"
          playsInline
          onClick={(e) => {
            e.stopPropagation();
            toggleUi();
          }}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            background: '#000',
          }}
        />
        {buffering && (
          <div className="lr-buffer">
            <span className="spin" /> 加载中…
          </div>
        )}
        {!playing && !buffering && (
          <div className="ph-art" id="lrArt">
            点击下方频道开始播放
          </div>
        )}
        <div className="lr-topbar">
          <button
            className="back"
            onClick={() => {
              detachHls(videoRef.current);
              setInRoom(false);
            }}
            aria-label="返回"
          >
            <PhoneIcon name="i-back" />
          </button>
          <div className="ttl">
            <span id="lrName">{activeCh?.name ?? '选择频道'}</span>
            <span className="res">1080P</span>
          </div>
          <button
            className="cast"
            onClick={() => openSheet('投屏', <PhoneCastSheet videoUrl={playUrlRef.current} toast={toast} />)}
          >
            <PhoneIcon name="i-cast" />
          </button>
        </div>
        {/* 直播不支持暂停：不渲染 lr-big 播放/暂停按钮 */}
        <div className="lr-side">
          <button
            id="lrLock"
            className={locked ? 'on' : ''}
            onClick={() => setLocked(!locked)}
            aria-label="锁定"
          >
            <PhoneIcon name={locked ? 'i-lock' : 'i-lock-open'} />
          </button>
          <button onClick={() => activeCh && onLandscape(activeCh)} aria-label="横屏">
            <PhoneIcon name="i-rotate" />
          </button>
        </div>
      </div>
      <div className="lr-pick">
        <div className="lr-cats" id="lrCats">
          {cats.map((c) => (
            <div
              key={c}
              className={`cat${c === activeCat ? ' on' : ''}`}
              onClick={() => setActiveCat(c)}
            >
              {c}
            </div>
          ))}
        </div>
        <div className="lr-chs" id="lrChs">
          {channels.map((ch, i) => (
            <div
              key={`${ch.url}-${i}`}
              className={`lr-ch${activeCh?.url === ch.url ? ' on' : ''}`}
              onClick={() => playChannel(ch)}
            >
              <span className="dot" />
              {ch.name}
            </div>
          ))}
          {!channels.length && <div className="live-hint">该分类暂无频道</div>}
        </div>
      </div>
    </div>
  );
}
