// 手机端历史收藏：1:1 原型 §7 p-history。接真实 library，长按 600ms 进入待删除态。
import { useRef, useState } from 'react';
import type { MediaItem } from '@/engine';
import { coverStyle, useRemoteImg } from '../common';
import { PhoneEmptyCompact } from '../PhoneEmpty';

function LibPoster({
  item,
  which,
  progress,
  onOpen,
  onDelete,
}: {
  item: MediaItem;
  which: 'hist' | 'fav';
  progress: number;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const img = useRemoteImg(item.cover);
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const skipClick = useRef(false);
  const startPt = useRef<{ x: number; y: number } | null>(null);
  const start = (x = 0, y = 0) => {
    startPt.current = { x, y };
    skipClick.current = false;
    timer.current = window.setTimeout(() => {
      setArmed(true);
      skipClick.current = true;
      try {
        navigator.vibrate?.(40);
      } catch {
        /* ignore */
      }
    }, 600);
  };
  // 第23条：只有移动超过阈值才取消，手指轻微抖动不再打断长按
  const move = (x: number, y: number) => {
    const p = startPt.current;
    if (p && (Math.abs(x - p.x) > 12 || Math.abs(y - p.y) > 12)) {
      window.clearTimeout(timer.current);
      if (armed) setArmed(false);
    }
  };
  const cancel = () => {
    window.clearTimeout(timer.current);
    if (armed) setArmed(false);
  };
  const finish = () => {
    window.clearTimeout(timer.current);
    if (armed) {
      setTimeout(onDelete, 500);
    }
  };

  return (
    <div
      className={`poster${armed ? ' press-del' : ''}`}
      onMouseDown={(e) => start(e.clientX, e.clientY)}
      onMouseUp={finish}
      onMouseLeave={cancel}
      onMouseMove={(e) => move(e.clientX, e.clientY)}
      onTouchStart={(e) => start(e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0)}
      onTouchEnd={finish}
      onTouchMove={(e) => move(e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0)}
      onTouchCancel={cancel}
      onClick={() => {
        if (skipClick.current) {
          skipClick.current = false;
          return;
        }
        onOpen();
      }}
    >
      <div className="art" style={coverStyle(item.title, item.cover, img)}>
        {!img && item.title.slice(0, 2)}
      </div>
      {armed && <div className="del-mask">松开删除</div>}
      <div className="seen">{which === 'hist' ? '继续观看' : '已收藏'}</div>
      <div className="name">{item.title}</div>
      {which === 'hist' && (
        <div className="pbar">
          <i style={{ width: `${progress}%` }} />
        </div>
      )}
    </div>
  );
}

export function PhoneLibrary({
  history,
  favorites,
  progressOf,
  onOpenDetail,
  onRemoveHistory,
  onToggleFavorite,
  toast,
}: {
  history: MediaItem[];
  favorites: MediaItem[];
  progressOf: (item: MediaItem) => number;
  onOpenDetail: (it: MediaItem) => void;
  onRemoveHistory: (it: MediaItem) => void;
  onToggleFavorite: (it: MediaItem) => void;
  toast: (m: string) => void;
}) {
  const [which, setWhich] = useState<'hist' | 'fav'>('hist');
  const list = which === 'hist' ? history : favorites;

  return (
    <div className="page show" id="p-history">
      <div className="glow" />
      <div className="hd" style={{ paddingTop: 14 }}>
        <button className={`lib-tab${which === 'hist' ? ' on' : ''}`} onClick={() => setWhich('hist')}>
          观看历史
        </button>
        <button className={`lib-tab${which === 'fav' ? ' on' : ''}`} onClick={() => setWhich('fav')}>
          我的收藏
        </button>
      </div>
      {list.length ? (
        <div className="grid" id="libList">
          {list.map((it, i) => (
            <LibPoster
              key={`${it.sourceId}:${it.id}:${i}`}
              item={it}
              which={which}
              progress={progressOf(it)}
              onOpen={() => onOpenDetail(it)}
              onDelete={() => {
                if (which === 'hist') onRemoveHistory(it);
                else onToggleFavorite(it);
                toast(`已删除：${it.title}`);
              }}
            />
          ))}
        </div>
      ) : (
        // 无记录：轻量空态，纯背景色，不用实心方块
        <PhoneEmptyCompact
          icon={which === 'hist' ? 'i-history' : 'i-star'}
          title={which === 'hist' ? '还没有观看记录' : '还没有收藏'}
          desc={which === 'hist' ? '看过的影片会在这里留下记录' : '点影片详情页的收藏即可加入'}
        />
      )}
    </div>
  );
}
