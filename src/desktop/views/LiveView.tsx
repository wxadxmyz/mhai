// 桌面端直播页（定版 §11）：左侧播放舞台 + 右侧频道列表（分组 + 电网格）。
// 接真实 aggregateLivesExpanded（tvbox lives[] 的 m3u 订阅已展开为真实频道）；点频道用真实地址播放。
import { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateLivesExpanded, LiveChannelSource, SourceConfig } from '@/engine';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';

export function LiveView({ sources }: { sources: SourceConfig[] }) {
  const [groups, setGroups] = useState<Record<string, LiveChannelSource[]>>({});
  const [loading, setLoading] = useState(true);
  const [curGroup, setCurGroup] = useState('');
  const [curCh, setCurCh] = useState<LiveChannelSource | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    aggregateLivesExpanded(sources)
      .then((r) => {
        if (!alive) return;
        const g: Record<string, LiveChannelSource[]> = {};
        for (const grp of r.groups) {
          for (const ch of grp.channels) {
            const key = ch.group || ch.lineName || grp.sourceName || '频道';
            (g[key] ||= []).push(ch);
          }
        }
        setGroups(g);
        const firstGroup = Object.keys(g)[0] || '';
        setCurGroup(firstGroup);
        setCurCh(firstGroup ? g[firstGroup][0] : null);
        setLoading(false);
      })
      .catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sources]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !curCh?.url) return;
    setErr('');
    attachHlsWithBackend(v, curCh.url, {
      headers: curCh.headers,
      onError: () => setErr('直播线路不可播，请换一个频道'),
    });
    v.play().catch(() => {});
    return () => detachHls(v);
  }, [curCh]);

  const groupNames = useMemo(() => Object.keys(groups), [groups]);
  const channels = groups[curGroup] || [];

  return (
    <div className="d-live-wrap">
      <div className="d-live-stage">
        <video
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: '#05070f' }}
          ref={videoRef}
        />
        <div className="d-live-tag">
          <i />
          直播中
        </div>
        <div className="d-ch-name" style={{ opacity: err ? 0 : 1 }}>
          {curCh?.name || '未选择频道'}
        </div>
        {err && <div style={{ position: 'relative', zIndex: 2, color: '#ff9aa8' }}>{err}</div>}
      </div>
      <div className="d-live-list">
        {loading && <div className="d-empty">正在加载频道…</div>}
        {!loading && !groupNames.length && <div className="d-empty">源里没有直播频道</div>}
        <div className="d-grp">
          {groupNames.map((g) => (
            <button
              key={g}
              className={g === curGroup ? 'on' : ''}
              onClick={() => {
                setCurGroup(g);
                setCurCh(groups[g][0]);
              }}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="d-ch-grid">
          {channels.map((ch, i) => (
            <button key={`${ch.url}-${i}`} className={curCh?.url === ch.url ? 'on' : ''} onClick={() => setCurCh(ch)}>
              {ch.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
