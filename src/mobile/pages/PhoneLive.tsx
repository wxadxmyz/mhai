// 手机端直播：1:1 原型 §7 p-live + p-live-room。真实频道来自 aggregateLivesExpanded，播放用 HLS 后端。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { aggregateLivesExpanded, type LiveChannelSource, type SourceConfig } from '@/engine';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { markMedia } from '@/lib/mediaProbe';
import { recordSourceError } from '@/lib/sourceErrorLog';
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
  onChannelsChange,
  toast,
  onAddSource,
  openSheet,
  videoRef,
  hostRef,
  landscape,
}: {
  sources: SourceConfig[];
  onLandscape: (ch: LiveChannelSource) => void;
  /** 第6条(v1.0.10)：把真实频道列表上抛给 PhoneApp，供横屏选台用真实分类（原来横屏是硬编码假频道）。 */
  onChannelsChange?: (channels: LiveChannelSource[]) => void;
  toast: (m: string) => void;
  onAddSource: () => void;
  openSheet: (title: string, body: React.ReactNode) => void;
  /** v1.0.12 第1条：竖横屏共用一个 video（与点播同一套共享播放器）。 */
  videoRef: React.RefObject<HTMLVideoElement>;
  hostRef: React.RefObject<HTMLDivElement>;
  landscape: boolean;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  // V1.0.21 第7条：直播诊断不再在 tab 内显示，错误直接上报到开发者面板源错误区，
  // 这里不再保留 errors state。
  const [inRoom, setInRoom] = useState(false);
  const [activeCh, setActiveCh] = useState<LiveChannelSource | null>(null);
  const [playing, setPlaying] = useState(false);
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [buffering, setBuffering] = useState(false);
  // v1.0.12 第1条：videoRef 改由 PhoneApp 传入的共享 video（不再本地创建）。
  const hideTimer = useRef<number | undefined>(undefined);
  const playUrlRef = useRef<string>('');

  useEffect(() => {
    let alive = true;
    // 第3/21条：去掉 force，改由聚合层按「直播源 id+baseUrl」缓存。
    // 加源后 sources 引用与缓存 key 变化 → 自动重新加载（第3条满足）；
    // 仅切换 tab、源未变 → 命中缓存，不再重复拉取（第21条满足）。
    const hasCache = groups.length > 0;
    if (!hasCache) setLoading(true);
    aggregateLivesExpanded(sources)
      .then((r) => {
        if (!alive) return;
        setGroups(r.groups);
        // V1.0.21 第7条：直播诊断从 tab 移到开发者面板——错误统一上报到源错误区。
        for (const em of r.errors) recordSourceError('rule', '直播：' + em, '直播源', '频道展开');
      })
      .catch((e) => {
        if (alive) {
          const msg = `聚合调用失败：${e?.message ?? '未知错误'}`;
          recordSourceError('rule', '直播：' + msg, '直播源', '聚合');
        }
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources]);

  // 全部频道打平，按 m3u 的 group-title 分类（对齐老仓库）
  const allChannels = useMemo(() => groups.flatMap((g) => g.channels), [groups]);
  // 第6条(v1.0.10)：真实频道上抛给 PhoneApp → 横屏选台复用同一份数据，与竖屏一致。
  useEffect(() => {
    onChannelsChange?.(allChannels);
  }, [allChannels, onChannelsChange]);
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
    // v1.0.17 C6：再点一下「当前正在播的频道」不再重新加载（否则黑屏有声音）。
    //   只切换播放/暂停：正在播就暂停，暂停中就恢复；同台不重建 HLS 源。
    const v0 = videoRef.current;
    const sameChannel = activeCh && activeCh.url === ch.url && playing;
    if (sameChannel) {
      if (v0) {
        if (v0.paused) v0.play().catch(() => undefined);
        else v0.pause();
      }
      return;
    }
    setActiveCh(ch);
    setPlaying(true);
    setBuffering(true);
    // 第4/11条(v1.0.11)：把当前频道信息写进媒体链路日志，调试面板一眼看到在播哪个台
    markMedia('info', '▶ 直播点台', `频道=${ch.name} · URL=${ch.url.slice(0, 160)}`);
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

  // v1.0.12 第1条：进入直播播放室（且非横屏）时把共享 video 移到本页宿主。
  // 横屏时由 PhoneApp 的 useLayoutEffect 移到 landscapeHost，不在此抢占。
  useLayoutEffect(() => {
    const v = videoRef.current;
    const host = hostRef.current;
    if (inRoom && !landscape && v && host && v.parentElement !== host) {
      host.appendChild(v);
    }
    // v1.0.16 第4条：直播竖屏首次挂载即写 contain，避免沿用上一次横屏/点播的
    // objectFit 导致「初次画面放大占小块」（转一圈横屏再回竖屏才正常）。
    if (inRoom && !landscape && v) {
      v.style.width = '100%';
      v.style.height = '100%';
      v.style.objectFit = 'contain';
      v.style.background = '#000';
    }
  }, [inRoom, landscape, videoRef, hostRef]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const onPlaying = () => setBuffering(false);
    // v1.0.16 新增：点一下画面后又变「加载中」但有声音——根因是等待事件误触发。
    // 有声音说明分片已在缓冲（readyState>=HAVE_FUTURE_DATA=3），此时忽略 waiting，
    // 不再用「加载中」遮罩盖住正常播放的画面。
    const onWaiting = () => {
      if (videoEl.readyState >= 3) return;
      setBuffering(true);
    };
    videoEl.addEventListener('playing', onPlaying);
    videoEl.addEventListener('waiting', onWaiting);
    return () => {
      videoEl.removeEventListener('playing', onPlaying);
      videoEl.removeEventListener('waiting', onWaiting);
      // 共享 video 不再在此 detach（离开播放器的统一 detach 由 PhoneApp 负责）。
    };
  }, [videoRef]);

  // 第6条：控件显隐改 state 驱动（照老仓库 controlsVisible），避免 classList 被重渲染覆盖
  const [uiHidden, setUiHidden] = useState(false);
  const armHide = useCallback(() => {
    setUiHidden(false);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setUiHidden(true), 3000);
  }, []);
  // 点一下画面：显示时隐藏、隐藏时显示（toggle），并重设 3 秒自动隐藏
  const toggleUi = () => {
    setUiHidden((cur) => {
      if (cur) {
        armHide();
        return false;
      }
      window.clearTimeout(hideTimer.current);
      return true;
    });
  };
  useEffect(() => {
    if (inRoom) armHide();
    return () => window.clearTimeout(hideTimer.current);
  }, [inRoom, playing, armHide]);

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
          <>
            <PhoneEmptyCompact
              icon="i-tv"
              title="暂无直播源"
              desc={sources.length
                ? '已添加直播源但没解析出频道，诊断信息请到「开发者面板 → 源错误」查看'
                : '添加 tvbox 直播配置(json)或 m3u 订阅后，这里会显示频道列表'}
              action="添加直播源"
              onAction={onAddSource}
            />
            {/* V1.0.21 第7条：直播诊断块从直播 tab 移除，统一收进开发者面板 → 源错误区。
                errors 仍通过 recordSourceError 上报，排查时到隐藏开发者入口查看。 */}
          </>
        ) : (
          <div className="live-hint">选择频道进入播放室</div>
        )}
        {/* v1.0.16 第2条：一源一卡——每个直播源一个独立入口，点进去看该源频道。
            原单一「进入直播」把多源频道合并，2 个源只显示 1 个入口。 */}
        {groups.map((g) => (
          <div
            className="live-quick"
            key={g.sourceId}
            onClick={() => {
              setInRoom(true);
              if (g.channels[0]) playChannel(g.channels[0]);
            }}
          >
            <span className="ib">
              <PhoneIcon name="i-live" />
            </span>
            <span className="body">
              <b>{g.sourceName}</b>
              <small>{g.channels.length} 个频道 · 点击进入</small>
            </span>
            <span className="chev">
              <PhoneIcon name="i-chev" />
            </span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="page show" id="p-live-room" style={{ paddingBottom: 0 }}>
      <div
        className={`lr-stage${locked ? ' lock-mode' : ''}${uiHidden ? ' ui-hidden' : ''}`}
        onClick={toggleUi}
      >
        {/* v1.0.12 第1条：共享 video 的宿主。video 节点由 PhoneApp 持有并 append 进来，
            竖屏直播播放室与横屏选台共用同一个 video（切形态不重建）。 */}
        <div
          ref={hostRef}
          className="lr-video"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            background: '#000',
          }}
          onClick={(e) => {
            e.stopPropagation();
            toggleUi();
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
