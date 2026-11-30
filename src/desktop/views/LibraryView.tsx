// 桌面端 历史 / 收藏（定版 §11）：列表卡 + 常显删除按钮（非长按）。
import { MediaItem } from '../../engine';
import { gradientFor, initial } from '../../lib/cover';
import { ProxiedImg } from '../../components/ProxiedImg';

export interface LibraryEntry {
  item: MediaItem;
  progress?: number; // 观看进度百分比
  resumeText?: string; // "观看至 第N集"
}

export function LibraryView({
  entries,
  isFav,
  onOpen,
  onDelete,
}: {
  entries: LibraryEntry[];
  isFav: boolean;
  onOpen: (item: MediaItem) => void;
  onDelete: (item: MediaItem) => void;
}) {
  if (!entries.length) {
    return <div className="d-empty">{isFav ? '还没有收藏的影片' : '暂无观看历史'}</div>;
  }
  return (
    <div className="d-list-grid">
      {entries.map(({ item, progress, resumeText }) => {
        const title = item.title || '未命名';
        return (
          <div className="d-list-item" key={item.id} onClick={() => onOpen(item)}>
            <div className="d-li-cover" style={{ background: gradientFor(title) }}>
              {item.cover ? <ProxiedImg src={item.cover} alt={title} /> : initial(title)}
            </div>
            <div className="d-li-body">
              <div className="d-nm">{title}</div>
              <div className="d-sub">
                {item.genre || '影视'} · {item.year || ''}
              </div>
              {isFav ? (
                <div className="d-pg" style={{ color: 'var(--gold)' }}>
                  ★ 已收藏
                </div>
              ) : (
                <div className="d-pg">
                  {resumeText || '继续观看'}
                  <div className="d-pgbar">
                    <i style={{ width: `${progress ?? 0}%` }} />
                  </div>
                </div>
              )}
            </div>
            <button
              className="d-li-del"
              title="删除"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(item);
              }}
            >
              <svg className="d-i">
                <use href="#i-trash" />
              </svg>
              删除
            </button>
          </div>
        );
      })}
    </div>
  );
}
