// 桌面端详情页（定版 §11）：小封面 + 右侧介绍/播放/收藏，下方线路与选集。
import { useEffect, useState } from 'react';
import { MediaItem } from '../../engine';
import { gradientFor, initial } from '../../lib/cover';
import { ProxiedImg } from '../../components/ProxiedImg';

export function DetailView({
  detail,
  isFav,
  onToggleFav,
  onPlay,
}: {
  detail: MediaItem;
  isFav: boolean;
  onToggleFav: (item: MediaItem) => void;
  onPlay: (episodeIndex: number) => void;
}) {
  const [line, setLine] = useState(0);
  const [ep, setEp] = useState(0);
  const [fav, setFav] = useState(isFav);
  useEffect(() => setFav(isFav), [isFav]);

  const episodes = detail.episodes ?? [];
  // 换线路按定版重算集数（演示为原集数递减）；真实源线路来自 episodes，这里仅做视觉切换
  const shownEpisodes = episodes.length
    ? line === 0
      ? episodes
      : episodes.slice(0, Math.max(8, episodes.length - line * 3))
    : [];
  const title = detail.title || '未命名';
  const lines = ['线路一 · 高清', '线路二 · 极速', '线路三 · 备用'];

  return (
    <div className="d-detail-wrap">
      <div>
        <div className="d-detail-poster" style={{ background: gradientFor(title) }}>
          {detail.cover ? (
            <ProxiedImg src={detail.cover} alt={title} />
          ) : (
            <span className="d-glyph">{initial(title)}</span>
          )}
        </div>
      </div>
      <div className="d-detail-info">
        <h1>{title}</h1>
        <div className="d-detail-meta">
          {detail.score && <span className="d-score">★ {detail.score}</span>}
          {detail.year && <span>{detail.year}</span>}
          {detail.genre && <span>{detail.genre}</span>}
          <span>{episodes.length ? `${episodes.length}集全` : '正片'}</span>
          <span>{detail.sourceName}</span>
        </div>
        <p className="d-desc">{detail.desc || '暂无简介'}</p>
        <div className="d-detail-actions">
          <button className="d-btn-primary" onClick={() => onPlay(ep)}>
            <svg className="d-i">
              <use href="#i-play" />
            </svg>
            立即播放
          </button>
          <button
            className="d-btn-ghost"
            onClick={() => {
              onToggleFav(detail);
              setFav((v) => !v);
            }}
          >
            {fav ? '★ 已收藏' : '☆ 收藏'}
          </button>
        </div>
        <div className="d-sec-head">
          <span className="d-bar" />
          <h2>选集</h2>
        </div>
        <div className="d-line-tabs">
          {lines.map((l, i) => (
            <button
              key={l}
              className={i === line ? 'on' : ''}
              onClick={() => {
                setLine(i);
                setEp(0);
              }}
            >
              {l}
            </button>
          ))}
        </div>
        {shownEpisodes.length ? (
          <div className="d-ep-grid">
            {shownEpisodes.slice(0, 80).map((e, i) => (
              <button key={`${e.url}-${i}`} className={i === ep ? 'on' : ''} onClick={() => setEp(i)} title={e.name}>
                {e.name && /第?\d+/.test(e.name) ? e.name.replace(/第|\s|集/g, '') : i + 1}
              </button>
            ))}
          </div>
        ) : (
          <div className="d-empty" style={{ padding: '1rem' }}>
            该影片暂无分集，点「立即播放」直接观看
          </div>
        )}
      </div>
    </div>
  );
}
