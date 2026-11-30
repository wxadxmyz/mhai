// TV 端公共组件：统一海报卡（5列）、二维码方块、页面标题、真源图标。
import type { MediaItem } from '@/engine';
import { gradientFor, initial } from '@/lib/cover';

/** 统一海报卡：name 入卡底，可带进度条/角标。data-f 供焦点系统识别。 */
export function UniCard({
  item,
  index,
  showProgress,
  onClick,
  onFocus,
}: {
  item: MediaItem | { title: string; cover?: string; score?: string };
  index: number;
  showProgress?: boolean;
  onClick: () => void;
  onFocus?: () => void;
}) {
  const progress = showProgress ? (20 + index * 3) % 90 : null;
  return (
    <div className="uni-card" data-f onClick={onClick} onFocus={onFocus}>
      <div
        className="pic"
        style={{ background: item.cover ? `url(${item.cover}) center/cover` : gradientFor(item.title) }}
      >
        <span className="badge">热播</span>
        {!item.cover && <span>{initial(item.title)}</span>}
        {progress !== null && (
          <div className="pbar">
            <i style={{ width: `${progress}%` }} />
          </div>
        )}
        <div className="nm">{item.title}</div>
      </div>
    </div>
  );
}

/** 二维码点阵方块：确定性的伪随机图案（真机由 Rust push 服务生成真实二维码）。 */
export function QRBox({ seed = 'muhai' }: { seed?: string }) {
  let h = seed.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  const rand = () => {
    h = (h * 1103515245 + 12345) & 0x7fffffff;
    return h / 0x7fffffff;
  };
  const cells = [];
  for (let i = 0; i < 225; i++) {
    const r = Math.floor(i / 15);
    const c = i % 15;
    const finder = (r < 4 && c < 4) || (r < 4 && c > 10) || (r > 10 && c < 4);
    const black = finder
      ? r === 0 || r === 3 || c === 0 || c === 3 || (r >= 1 && r <= 2 && c >= 1 && c <= 2)
      : rand() > 0.45;
    cells.push(<i key={i} className={black ? 'b' : ''} />);
  }
  return <div className="qrbox">{cells}</div>;
}

/** 顶部栏（品牌 + 时钟 + 分类导航 + 功能按钮），首页/无源页共用。 */
export function TVTopBar({
  hasSource,
  clock,
  activeCat,
  onCat,
  onGo,
}: {
  hasSource: boolean;
  clock: string;
  activeCat: string;
  onCat: (c: string) => void;
  onGo: (p: string) => void;
}) {
  const cats = ['首页', '剧集', '电影', '综艺', '动漫'];
  return (
    <div className="top">
      <div className="top-row1">
        <div className="brand-row">
          <span className="logo-mh">幕海</span>
          <span className="tag">MUHAI TV</span>
          <span className="src">{hasSource ? '发现好内容' : '还没有影视源'}</span>
        </div>
        <div className="clock">{hasSource ? clock : '还没有影视源'}</div>
      </div>
      <div className="catnav">
        {cats.map((c) => (
          <span key={c} className={activeCat === c ? 'on' : ''} data-f onClick={() => onCat(c)}>
            {c}
          </span>
        ))}
      </div>
      <div className="fnnav">
        <button data-f onClick={() => onGo('search')}>
          <svg viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4-4" />
          </svg>
          搜索
        </button>
        <button data-f onClick={() => onGo('history')}>
          <svg viewBox="0 0 24 24">
            <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
          </svg>
          历史
        </button>
        <button data-f onClick={() => onGo('fav')}>
          <svg viewBox="0 0 24 24">
            <path d="M12 21s-8-5-8-11a4 4 0 0 1 8-2 4 4 0 0 1 8 2c0 6-8 11-8 11z" />
          </svg>
          收藏
        </button>
        <button data-f onClick={() => onGo('live')}>
          <svg viewBox="0 0 24 24">
            <rect x="3" y="5" width="18" height="13" rx="2" />
            <path d="M8 21h8M12 18v3" />
          </svg>
          直播
        </button>
        <button data-f onClick={() => onGo('settings')}>
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="3" />
            <path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.5-2.4 1a7 7 0 0 0-1.7-1L14.5 3h-4l-.3 2.5a7 7 0 0 0-1.7 1l-2.4-1-2 3.5 2 1.5a7 7 0 0 0 0 2l-2 1.5 2 3.5 2.4-1a7 7 0 0 0 1.7 1l.3 2.5h4l.3-2.5a7 7 0 0 0 1.7-1l2.4 1 2-3.5-2-1.5a7 7 0 0 0 .1-1z" />
          </svg>
          设置
        </button>
      </div>
    </div>
  );
}
