// 弹幕渲染层（重写版，三端通用）：从 VideoPlayer 提取，供手机横屏 / TV 播放页复用。
// 飘屏子弹由 useBullets 调度；样式来自 settings.danmakuStyle。
import { useBullets, type DanmakuStyle } from '@/lib/useDanmaku';

export function DanmakuLayer({
  active,
  seed,
  items,
  style,
}: {
  active: boolean;
  seed: string;
  items: string[];
  style: DanmakuStyle;
}) {
  const bullets = useBullets(active, seed, items, style);
  return (
    <div
      className="danmaku-layer"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: 6 }}
    >
      {bullets.map((b) => (
        <span
          key={b.id}
          className={'dm' + (style.outline ? ' dm-outline' : '')}
          style={{
            position: 'absolute',
            left: '100%',
            top: b.top + '%',
            whiteSpace: 'nowrap',
            animation: `dm-move ${b.dur}s linear forwards`,
            fontSize: style.size + 'px',
            color: style.color,
            opacity: Math.max(0.1, Math.min(1, style.opacity / 100)),
            // V1.0.20 第10条：原来 outline 时叠了两层 text-shadow + CSS 的 -webkit-text-stroke，
            // 三层描边叠加导致字形边缘出现"裂纹"。改为单层柔和阴影，文字干净不发毛。
            textShadow: style.outline ? '0 1px 2px rgba(0,0,0,0.9)' : 'none',
          }}
        >
          {b.text}
        </span>
      ))}
      <style>{`@keyframes dm-move { from { transform: translateX(0); } to { transform: translateX(calc(-100vw - 100%)); } }`}</style>
    </div>
  );
}
