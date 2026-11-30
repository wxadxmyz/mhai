// 手机端直播：1:1 原型 §7 p-live + p-live-room。真实频道来自 aggregateLives，播放用 HLS 后端。
import { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateLivesExpanded, type LiveChannelSource, type SourceConfig } from '@/engine';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { PhoneIcon } from '../icons';

interface Group {
  sourceId: string;
  sourceName: string;
  channels: LiveChannelSource[];
}

export function PhoneLive({
  sources,
  onLandscape,
  toast,
}: {
  sources: SourceConfig[];
  onLandscape: (ch: LiveChannelSource) => void;
  toast: (m: string) => void;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [inRoom, setInRoom] = useState(false);
  const [groupIdx, setGroupIdx] = useState(0);
  const [activeCh, setActiveCh] = useState<LiveChannelSource | null>(null);
  const [playing, setPlaying] = useState(false);
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    aggregateLivesExpanded(sources)
      .then((r) => alive && setGroups(r.groups))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sources]);

  const channels = useMemo(() => groups[groupIdx]?.channels ?? [], [groups, groupIdx]);

  const playChannel = (ch: LiveChannelSource) => {
    setActiveCh(ch);
    setPlaying(true);
    const v = videoRef.current;
    if (v && ch.url) {
      attachHlsWithBackend(v, ch.url, {
        headers: ch.headers,
        onError: () => toast('该频道无法播放，请换一个'),
      });
      v.play().catch(() => {});
    }
  };

  useEffect(() => {
    const videoEl = videoRef.current;
    return () => {
      if (videoEl) detachHls(videoEl);
    };
  }, []);

  if (!inRoom) {
    return (
      <div className="page show" id="p-live">
        <div className="glow" />
        <div className="sec" style={{ marginTop: 10 }}>
          <h3 style={{ fontSize: 18 }}>直播</h3>
        </div>
        <div className="live-hint">选择直播线路进入播放室</div>
        {loading && <div className="home-loading">正在加载频道列表…</div>}
        {!loading && groups.length === 0 && (
          <div className="home-loading">
            没有检测到直播源，请在设置里添加带直播的影视源（如含 lives[] 的影视仓配置或 m3u 订阅地址）
          </div>
        )}
        {groups.map((g, i) => (
          <div
            key={g.sourceId}
            className="live-src"
            onClick={() => {
              setGroupIdx(i);
              setActiveCh(null);
              setPlaying(false);
              setInRoom(true);
            }}
          >
            <div className="ic">
              <PhoneIcon name="i-tv" />
            </div>
            <div className="body">
              <div className="nm">{g.sourceName}</div>
              <div className="sub">直播线路 · {g.channels.length} 个频道</div>
            </div>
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
      <div className={`lr-stage${locked ? ' lock-mode' : ''}`}>
        <video
          ref={videoRef}
          className="lr-video"
          playsInline
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            background: '#000',
          }}
        />
        <div className="ph-art" id="lrArt" style={{ display: playing ? 'none' : undefined }}>
          {activeCh ? `选中：${activeCh.name} · 点击下方播放` : '点击播放或选择下方频道'}
        </div>
        <div className="lr-topbar">
          <button
            className="back"
            onClick={() => {
              detachHls(videoRef.current);
              setInRoom(false);
            }}
          >
            <PhoneIcon name="i-back" />
          </button>
          <div className="ttl">
            <span id="lrName">{activeCh?.name ?? '未播放'}</span>
            <span className="res">1080P</span>
          </div>
          <button className="cast">
            <PhoneIcon name="i-cast" />
          </button>
        </div>
        <button
          className="lr-big"
          id="lrBig"
          onClick={() => {
            if (!playing) {
              if (!activeCh) return toast('请先在下方选择频道');
              playChannel(activeCh);
            } else {
              toast('直播为实时播放，不支持暂停');
            }
          }}
        >
          <PhoneIcon name={playing ? 'i-pause' : 'i-play'} />
        </button>
        <div className="lr-side">
          <button id="lrLock" className={locked ? 'on' : ''} onClick={() => setLocked(!locked)}>
            <PhoneIcon name={locked ? 'i-lock' : 'i-lock-open'} />
          </button>
          <button onClick={() => activeCh && onLandscape(activeCh)}>
            <PhoneIcon name="i-rotate" />
          </button>
        </div>
      </div>
      <div className="lr-pick">
        <div className="lr-cats" id="lrCats">
          {groups.map((g, i) => (
            <div
              key={g.sourceId}
              className={`cat${i === groupIdx ? ' on' : ''}`}
              onClick={() => {
                setGroupIdx(i);
                setActiveCh(null);
              }}
            >
              {g.sourceName}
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
        </div>
      </div>
    </div>
  );
}
