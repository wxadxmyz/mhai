// 桌面端线性图标 + 幕海软件图标 symbol 库（移植自定版原型 §11）。
// 用 <svg><use href="#i-xxx" /> 引用，与定版原型保持一致的线性风格。
export function DesktopIconSymbols() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <symbol id="i-home" viewBox="0 0 24 24">
        <path d="M3 11l9-8 9 8" />
        <path d="M5 10v10h14V10" />
        <path d="M9 20v-6h6v6" />
      </symbol>
      <symbol id="i-tv" viewBox="0 0 24 24">
        <rect x="2" y="6" width="20" height="14" rx="2" />
        <path d="M7 2l5 4 5-4" />
      </symbol>
      <symbol id="i-clock" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </symbol>
      <symbol id="i-star" viewBox="0 0 24 24">
        <path d="M12 3l2.9 6 6.6.9-4.8 4.6 1.1 6.5L12 18l-5.8 3 1.1-6.5L2.5 9.9 9.1 9z" />
      </symbol>
      <symbol id="i-plus" viewBox="0 0 24 24">
        <path d="M12 5v14M5 12h14" />
      </symbol>
      <symbol id="i-settings" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1-2.1 2.1-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.6V21h-3v-.6a1.7 1.7 0 00-1-1.6 1.7 1.7 0 00-1.9.3l-.1.1L6.6 17l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.6-1H5v-3h.6a1.7 1.7 0 001.6-1 1.7 1.7 0 00-.3-1.9L6.8 7l2.1-2.1.1.1a1.7 1.7 0 001.9.3 1.7 1.7 0 001-1.6V3h3v.7a1.7 1.7 0 001 1.6 1.7 1.7 0 001.9-.3l.1-.1L19.4 7l-.1.1a1.7 1.7 0 00-.3 1.9 1.7 1.7 0 001.6 1H21v3h-.6a1.7 1.7 0 00-1 1z" />
      </symbol>
      <symbol id="i-search" viewBox="0 0 24 24">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-4-4" />
      </symbol>
      <symbol id="i-download" viewBox="0 0 24 24">
        <path d="M12 3v12M7 10l5 5 5-5" />
        <path d="M4 20h16" />
      </symbol>
      <symbol id="i-play" viewBox="0 0 24 24">
        <path d="M8 5l11 7-11 7z" fill="currentColor" stroke="none" />
      </symbol>
      <symbol id="i-trash" viewBox="0 0 24 24">
        <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
      </symbol>
      <symbol id="muhai-logo" viewBox="0 0 512 512">
        <defs>
          <linearGradient id="mhbg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#243157" />
            <stop offset="0.55" stopColor="#121a33" />
            <stop offset="1" stopColor="#080b14" />
          </linearGradient>
          <radialGradient id="mhglow" cx="0.38" cy="0.26" r="0.78">
            <stop offset="0" stopColor="#3b82f6" stopOpacity="0.4" />
            <stop offset="1" stopColor="#3b82f6" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mhra" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#8b6cff" />
            <stop offset="1" stopColor="#b06cff" />
          </linearGradient>
          <linearGradient id="mhrb" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#5a8dff" />
            <stop offset="1" stopColor="#38e1d0" />
          </linearGradient>
          <linearGradient id="mhshine" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.14" />
            <stop offset="0.34" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <clipPath id="mhsq">
            <rect width="512" height="512" rx="112" />
          </clipPath>
        </defs>
        <g clipPath="url(#mhsq)">
          <rect width="512" height="512" fill="url(#mhbg)" />
          <rect width="512" height="512" fill="url(#mhglow)" />
          <g transform="rotate(-42 256 256)">
            <rect x="56" y="180" width="236" height="152" rx="76" fill="none" stroke="url(#mhra)" strokeWidth="40" />
            <rect x="220" y="180" width="236" height="152" rx="76" fill="none" stroke="#0c1120" strokeWidth="56" />
            <rect x="220" y="180" width="236" height="152" rx="76" fill="none" stroke="url(#mhrb)" strokeWidth="40" />
          </g>
          <path d="M234 206 L234 306 L316 256 Z" fill="#fff" stroke="#fff" strokeWidth="16" strokeLinejoin="round" />
          <rect width="512" height="512" fill="url(#mhshine)" />
        </g>
        <rect
          x="3"
          y="3"
          width="506"
          height="506"
          rx="109"
          fill="none"
          stroke="#fff"
          strokeOpacity="0.1"
          strokeWidth="4"
        />
      </symbol>
    </svg>
  );
}
