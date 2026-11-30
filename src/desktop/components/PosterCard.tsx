// 桌面端海报卡片：渐变底 + 首字 + 角标，接真实 MediaItem（无封面时用渐变兜底）。
import { MediaItem } from '../../engine';
import { gradientFor, initial } from '../../lib/cover';
import { ProxiedImg } from '../../components/ProxiedImg';

export interface PosterCardProps {
  item: MediaItem;
  onOpen: (item: MediaItem) => void;
  progress?: number; // 0~100，首页"继续观看"角标进度条
}

export function PosterCard({ item, onOpen, progress }: PosterCardProps) {
  const title = item.title || '未命名';
  const sub = item.year || item.genre || '';
  const badge = item.genre || '影视';
  const score = item.score || '';
  return (
    <div className="d-pcard" onClick={() => onOpen(item)} role="button" tabIndex={0}>
      <div className="d-poster" style={{ background: gradientFor(title) }}>
        {item.cover ? <ProxiedImg src={item.cover} alt={title} /> : <span className="d-deco" />}
        {!item.cover && <span className="d-glyph">{initial(title)}</span>}
      </div>
      <span className="d-badge-tl">{badge}</span>
      {score && <span className="d-badge-tr">{score}</span>}
      <div className="d-meta">
        <div className="d-nm">{title}</div>
        <div className="d-sub">
          <span>{sub}</span>
          <span>{item.episodes?.length ? `${item.episodes.length}集` : '电影'}</span>
        </div>
      </div>
      <div className="d-play-hover">
        <div className="d-pb">
          <svg className="d-i">
            <use href="#i-play" />
          </svg>
        </div>
      </div>
      {typeof progress === 'number' && <div className="d-progress" style={{ width: `${progress}%` }} />}
    </div>
  );
}
