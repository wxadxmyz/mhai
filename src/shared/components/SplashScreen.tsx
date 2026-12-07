import { useEffect, useRef, useState } from 'react';

// 启动页 —— 1.6s 自动淡出 + 进度条 + 跳过按钮。
// 第5条(v1.0.9)：中间图片改用本软件链条三角图标（public/muhai-icon.svg，随包打包）。
// 类名同时挂两套：
//   - .splash / .splash-logo / .splash-name / .splash-bar / .splash-skip（桌面端 styles.css）
//   - .splash / .sp-logo / .sp-name / .sp-progress / .sp-skip（手机端 mobile.css 的 .phone .splash）
// 外层统一用 .hide 表示淡出（手机端 CSS 认 .splash.hide，桌面端用 .splash--hide 兼容保留）。
type Props = {
  appName: string;
  duration?: number;
  // v1.0.14 第1条：启动页淡出消失后回调，父级据此再挂载免责声明，保证「先启动页、后免责」顺序。
  onFinish?: () => void;
};

// v1.0.17 C3：本「渲染会话」是否已完成过启动页。用 sessionStorage 而非模块变量，
// 这样 WebView 因回桌面被重建（但同一 session 未终止）时不重播启动页；
// 只有系统真杀后台、sessionStorage 随进程清空后的冷启动才重新播放。
const SPLASH_SEEN_KEY = 'mps_splash_seen';

function splashAlreadySeen(): boolean {
  try {
    return sessionStorage.getItem(SPLASH_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export default function SplashScreen({ appName, duration = 1600, onFinish }: Props) {
  // 已看过则直接完成挂载（gone=true），父级 onFinish 照常回调，免责/主界面正常显示。
  const seenOnMount = useRef(splashAlreadySeen());
  const [closing, setClosing] = useState(seenOnMount.current);
  const [gone, setGone] = useState(seenOnMount.current);
  const [progress, setProgress] = useState(seenOnMount.current ? 100 : 0);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  // v1.0.14 第1条：淡出完成只回调一次（transitionend 触发即回调；真机 transitionend 不触发时，
  // 用 duration + 700ms 兜底），确保父级能据此挂载免责声明。
  const finishedRef = useRef(false);
  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setGone(true);
    try {
      sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
    } catch {
      /* ignore */
    }
    onFinishRef.current?.();
  };

  useEffect(() => {
    // v1.0.17 C3：本会话已播过 → 直接回调 onFinish（父级挂载免责/主界面），不重播动画。
    if (seenOnMount.current) {
      onFinishRef.current?.();
      return;
    }
    const start = Date.now();
    let rafId = 0;
    const raf = () => {
      const p = Math.min(100, ((Date.now() - start) / duration) * 100);
      setProgress(p);
      if (p < 100) rafId = requestAnimationFrame(raf);
    };
    rafId = requestAnimationFrame(raf);
    const t = window.setTimeout(() => setClosing(true), duration);
    // 兜底：opacity 0.5s 淡出，若 transitionend 未触发，duration+700ms 后强制结束。
    const t2 = window.setTimeout(finish, duration + 700);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(t);
      window.clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration]);

  if (gone) return null;

  return (
    <div
      className={`splash${closing ? ' hide splash--hide' : ''}`}
      aria-hidden={closing}
      onTransitionEnd={(e) => {
        if (closing && e.propertyName === 'opacity') finish();
      }}
    >
      <div className="splash-logo sp-logo">
        {/* 第1条(v1.0.11)：改用与 launcher 同源的应用图标 /icon.png（链条+播放三角），
            不再用旧的 muhai-icon.svg（深蓝方块斜弧，与软件图标不一致）。 */}
        <img src="/icon.png" alt="幕海" draggable={false} />
      </div>
      <div className="splash-name sp-name">{appName}</div>
      <div className="splash-bar sp-progress">
        <span className="splash-bar-fill" style={{ width: `${progress}%`, animationDuration: `${duration}ms` }} />
      </div>
      <button className="splash-skip sp-skip" onClick={() => setClosing(true)}>
        跳过
      </button>
    </div>
  );
}
