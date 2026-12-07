// 手机端直播：1:1 原型 §7 p-live + p-live-room。真实频道来自 aggregateLivesExpanded，播放用 HLS 后端。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { aggregateLivesExpanded, type LiveChannelSource, type SourceConfig } from '@/engine';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { markMedia } from '@/lib/mediaProbe';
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
  // v1.0.14 直播诊断：接收 aggregateLivesExpanded 返回的错误信息，
  // 展开失败时直接显示在空态，避免「空 groups + 空 errors」让用户永远看不到原因。
  const [errors, setErrors] = useState<string[]>([]);
  const [showDiag, setShowDiag] = useState(false);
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
        setErrors(r.errors);
        // 有错误但没有频道时，自动展开诊断让用户一眼看到原因
        if (!r.groups.length && r.errors.length) setShowDiag(true);
      })
      .catch((e) => {
        if (alive) setErrors([`聚合调用失败：${e?.message ?? '未知错误'}`]);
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
                ? `已添加 ${sources.length} 条源，但没解析出频道——点下方「诊断」看原因`
                : '添加 tvbox 直播配置(json)或 m3u 订阅后，这里会显示频道列表'}
              action="添加直播源"
              onAction={onAddSource}
            />
            {/* v1.0.14 直播诊断：把每条源的真实失败原因显示出来，用户加源后能一眼看到
                是「抓取失败/解析失败/订阅展开0频道/未识别订阅」，不再永远是空白。 */}
            {(errors.length > 0 || sources.length > 0) && (
              <div className="live-diag">
                <div className="ld-hd" onClick={() => setShowDiag((v) => !v)}>
                  <span>诊断（{sources.length} 条源 / {errors.length} 个错误）</span>
                  <span className="ld-toggle">{showDiag ? '收起' : '展开'}</span>
                </div>
                {showDiag && (
                  <div className="ld-body">
                    {!sources.length && <div className="ld-line">尚未添加任何源</div>}
                    {sources.map((s) => (
                      <div className="ld-line" key={s.id}>
                        <b>{s.name}</b>
                        <span className="ld-meta">类型={s.type} · 用途={s.usage ?? '未标注'} · {s.enabled ? '启用' : '停用'}</span>
                        <span className="ld-url">{s.baseUrl}</span>
                      </div>
                    ))}
                    {errors.map((e, i) => (
                      <div className="ld-line ld-err" key={`e${i}`}>{e}</div>
                    ))}
                    {!errors.length && sources.length > 0 && (
                      <div className="ld-line ld-err">没有捕获到错误，但仍未解析出频道（可能是源类型被识别为影视源）</div>
                    )}
                  </div>
                )}
              </div>
            )}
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
