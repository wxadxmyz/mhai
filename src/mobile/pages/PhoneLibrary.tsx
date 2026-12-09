// 手机端历史收藏：1:1 原型 §7 p-history。接真实 library，长按 550ms 直接删除（照老仓库）。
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
  // 第13条(v1.0.9)：照老仓库 Library.tsx——550ms 长按直接删除，用时间戳
  // longPressedAt 抑制紧随其后的合成 click（列表移位后那个 click 可能落到相邻卡片误开别的剧）。
  const timer = useRef<number | undefined>(undefined);
  const longPressedAt = useRef(0);
  const startPt = useRef<{ x: number; y: number } | null>(null);
  const start = (x = 0, y = 0) => {
    startPt.current = { x, y };
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      longPressedAt.current = Date.now();
      try {
        navigator.vibrate?.(40);
      } catch {
        /* ignore */
      }
      onDelete(); // 长按到点直接删，不等抬手
    }, 550);
  };
  const move = (x: number, y: number) => {
    const p = startPt.current;
    if (p && (Math.abs(x - p.x) > 12 || Math.abs(y - p.y) > 12)) {
      window.clearTimeout(timer.current);
    }
  };
  const cancel = () => window.clearTimeout(timer.current);

  return (
    <div
      className="poster"
      onMouseDown={(e) => start(e.clientX, e.clientY)}
      onMouseUp={cancel}
      onMouseLeave={cancel}
      onMouseMove={(e) => move(e.clientX, e.clientY)}
      onTouchStart={(e) => start(e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0)}
      onTouchEnd={cancel}
      onTouchMove={(e) => move(e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0)}
      onTouchCancel={cancel}
      onClick={() => {
        if (Date.now() - longPressedAt.current < 700) return;
        onOpen();
      }}
    >
      <div className="art" style={coverStyle(item.title, item.cover, img)}>
        {!img && item.title.slice(0, 2)}
      </div>
      {/* V1.0.20 第5条：历史页角标显示该卡片的子站名（原来写死"继续观看"）；收藏页保持"已收藏" */}
      <div className="seen">{which === 'hist' ? (item.sourceName || '继续观看') : '已收藏'}</div>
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
