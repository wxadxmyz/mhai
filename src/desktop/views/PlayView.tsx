// 桌面端播放页（定版 §11）：视频舞台 + 选集在左 / 信息在右。
// 接真实播放能力：resolvePlay 取直链 → attachHlsWithBackend 挂 m3u8/mp4，非模拟播放器。
import { useEffect, useRef, useState } from 'react';
import { MediaItem, SourceConfig } from '@/engine';
import { resolvePlay } from '@/lib/player';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';
import { useDanmakuText } from '@/lib/useDanmaku';
import { DanmakuLayer } from '@/shared/components/Danmaku';

export function PlayView({
  detail,
  sources,
  episodeIndex,
  onSelectEpisode,
  onBackDetail,
}: {
  detail: MediaItem;
  sources: SourceConfig[];
  episodeIndex: number;
  onSelectEpisode: (i: number) => void;
  onBackDetail: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [err, setErr] = useState('');
  const [progress, setProgress] = useState(0);
  const [timeText, setTimeText] = useState('00:00 / 00:00');
  const controlsRef = useRef<HTMLDivElement>(null);

  const episodes = detail.episodes ?? [];
  const epCount = episodes.length;

  // 切集 / 换片：解析真实直链并挂到 video
  useEffect(() => {
    let alive = true;
    const v = videoRef.current; // 捕获节点，供 cleanup 使用（避免 ref.current 在清理时已变更）
    setErr('');
    setResolvedUrl('');
    const ep = episodes[episodeIndex];
    const base: MediaItem = ep ? { ...detail, playUrl: ep.url, id: ep.url || detail.id } : detail;
    setPlaying(false);
    resolvePlay(base, sources)
      .then((it) => {
        if (!alive || !it.playUrl) return;
        setResolvedUrl(it.playUrl);
        if (v) {
          attachHlsWithBackend(v, it.playUrl, {
            headers: it.raw?.headers as Record<string, string> | undefined,
            onError: () => alive && setErr('播放失败：该线路不可播，请换集或换线路'),
          });
          v.play()
            .then(() => setPlaying(true))
            .catch(() => {});
        }
      })
      .catch((e: any) => alive && setErr(e?.message ?? '解析播放地址失败'));
    return () => {
      alive = false;
      if (v) detachHls(v);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.id, episodeIndex, sources]);

  const fmt = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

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

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    v.currentTime = p * v.duration;
    setProgress(p * 100);
  };

  const armHide = () => {
    const c = controlsRef.current;
    if (!c) return;
    c.classList.remove('d-hide');
    window.clearTimeout((c as any)._t);
    (c as any)._t = window.setTimeout(() => c.classList.add('d-hide'), 3500);
  };

  const activeEp = episodes[episodeIndex];
  const epLabel = activeEp?.name || (epCount > 1 ? `第${episodeIndex + 1}集` : '正片');

  return (
    <div className="d-player-wrap">
      <div className="d-video-stage" onClick={armHide}>
        <video
          ref={videoRef}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: '#05070f' }}
          playsInline
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration) && v.duration > 0) {
              setProgress((v.currentTime / v.duration) * 100);
              setTimeText(`${fmt(v.currentTime)} / ${fmt(v.duration)}`);
            }
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
        <DesktopDanmaku title={detail.title} seed={detail.id} playing={playing} />
        <div className="d-vtitle">
          {detail.title} · {epLabel}
        </div>
        {!playing && !err && (
          <button className="d-center-btn" onClick={togglePlay} aria-label="播放">
            <svg className="d-i">
              <use href="#i-play" />
            </svg>
          </button>
        )}
        {err && (
          <div
            style={{
              position: 'relative',
              zIndex: 3,
              color: '#ff9aa8',
              fontSize: '.9rem',
              padding: '0 1rem',
              textAlign: 'center',
            }}
          >
            {err}
          </div>
        )}
        <div className="d-controls" ref={controlsRef}>
          <div className="d-seek" onClick={seek}>
            <div className="d-fill" style={{ width: `${progress}%` }} />
            <div className="d-knob" style={{ left: `${progress}%` }} />
          </div>
          <div className="d-ctrl-row">
            <svg className="d-i" onClick={togglePlay} aria-label="播放/暂停" role="button">
              <use href="#i-play" />
            </svg>
            <span className="d-t">{timeText}</span>
            <span className="d-sp" />
            <span className="d-pill">{resolvedUrl ? '已连接' : '解析中'}</span>
          </div>
        </div>
      </div>
      <div className="d-player-side">
        <div className="d-ep-panel">
          <h3>选集 · 共{epCount || 1}集</h3>
          {epCount ? (
            <div className="d-ep-grid">
              {episodes.slice(0, 80).map((ep, i) => (
                <button
                  key={`${ep.url}-${i}`}
                  className={i === episodeIndex ? 'on' : ''}
                  onClick={() => onSelectEpisode(i)}
                  title={ep.name}
                >
                  {ep.name && /第?\d+/.test(ep.name) ? ep.name.replace(/第|\s|集/g, '') : i + 1}
                </button>
              ))}
            </div>
          ) : (
            <div className="d-empty" style={{ padding: '1rem' }}>
              该影片暂无分集
            </div>
          )}
        </div>
        <div className="d-player-info">
          <div className="d-sec-head">
            <span className="d-bar" />
            <h2>{detail.title}</h2>
          </div>
          <p className="d-desc">{detail.desc || '暂无简介'}</p>
          <div className="d-detail-actions">
            <button className="d-btn-ghost" onClick={onBackDetail}>
              ← 返回详情
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 桌面播放页弹幕层：按片名拉取 B站弹幕并飘屏（重写版，三端一致）。 */
function DesktopDanmaku({ title, seed, playing }: { title: string; seed: string; playing: boolean }) {
  const { items } = useDanmakuText(title, true);
  if (!items.length) return null;
  return (
    <DanmakuLayer
      active={playing}
      seed={seed}
      items={items}
      style={{ size: 22, color: '#fff', opacity: 100, speed: 5, area: 'full', outline: true }}
    />
  );
}
