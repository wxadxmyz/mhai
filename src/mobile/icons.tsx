// 幕海手机端图标库：1:1 提取定版原型 §7 的 SVG symbol（Lucide 线性风格，无 emoji）。
// 用 <PhoneIcon name="i-xxx"/> 便捷引用，符号定义由 <PhoneIconDefs/> 注入。
export function PhoneIcon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg className="i" style={{ width: size, height: size }} aria-hidden="true">
      <use href={`#${name}`} />
    </svg>
  );
}

export function PhoneIconDefs() {
  return (
    <svg
      width="0"
      height="0"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
      aria-hidden="true"
    >
      <symbol id="i-home" viewBox="0 0 24 24">
        <path d="M3 10.5 12 3l9 7.5" />
        <path d="M5 9.5V21h14V9.5" />
        <path d="M9.5 21v-6h5v6" />
      </symbol>
      <symbol id="i-live" viewBox="0 0 24 24">
        <rect x="2.5" y="6" width="19" height="13" rx="2" />
        <path d="M8 3l4 3 4-3" />
        <path d="M10 10.5l4 2.5-4 2.5z" />
      </symbol>
      <symbol id="i-history" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3.5 2" />
      </symbol>
      <symbol id="i-settings" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2.5v2.2M12 19.3v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6" />
      </symbol>
      <symbol id="i-search" viewBox="0 0 24 24">
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="M15.5 15.5 21 21" />
      </symbol>
      <symbol id="i-back" viewBox="0 0 24 24">
        <path d="M15 5 8 12l7 7" />
      </symbol>
      <symbol id="i-chev" viewBox="0 0 24 24">
        <path d="M9 5l7 7-7 7" />
      </symbol>
      <symbol id="i-play" viewBox="0 0 24 24">
        <path d="M8 5.5 18 12 8 18.5z" />
      </symbol>
      <symbol id="i-pause" viewBox="0 0 24 24">
        <path d="M8 5v14M16 5v14" />
      </symbol>
      <symbol id="i-lock" viewBox="0 0 24 24">
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </symbol>
      <symbol id="i-lock-open" viewBox="0 0 24 24">
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 7.5-2" />
      </symbol>
      <symbol id="i-rotate" viewBox="0 0 24 24">
        <path d="M4 9V5h4M20 15v4h-4" />
        <path d="M5 5l5 5M19 19l-5-5" />
      </symbol>
      <symbol id="i-cast" viewBox="0 0 24 24">
        <rect x="2.5" y="5" width="19" height="14" rx="2" />
        <path d="M2.5 9h19" />
        <circle cx="6" cy="16" r="1" />
      </symbol>
      <symbol id="i-star" viewBox="0 0 24 24">
        <path d="m12 3 2.8 5.6 6.2.9-4.5 4.4 1 6.1-5.5-2.9L6.5 20l1-6.1L3 9.5l6.2-.9z" />
      </symbol>
      <symbol id="i-download" viewBox="0 0 24 24">
        <path d="M12 3v12M7 10l5 5 5-5" />
        <path d="M4 20h16" />
      </symbol>
      <symbol id="i-more" viewBox="0 0 24 24">
        <circle cx="5" cy="12" r="1.4" />
        <circle cx="12" cy="12" r="1.4" />
        <circle cx="19" cy="12" r="1.4" />
      </symbol>
      <symbol id="i-filter" viewBox="0 0 24 24">
        <path d="M4 6h16M7 12h10M10 18h4" />
      </symbol>
      <symbol id="i-grid" viewBox="0 0 24 24">
        <rect x="3" y="3" width="7" height="7" />
        <rect x="14" y="3" width="7" height="7" />
        <rect x="3" y="14" width="7" height="7" />
        <rect x="14" y="14" width="7" height="7" />
      </symbol>
      <symbol id="i-list" viewBox="0 0 24 24">
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
      </symbol>
      <symbol id="i-palette" viewBox="0 0 24 24">
        <path d="M12 3a9 9 0 1 0 0 18h1.5a2 2 0 0 0 0-4H12a2 2 0 0 1 0-4h2a4 4 0 0 0 4-4 6 6 0 0 0-6-6z" />
        <circle cx="7.5" cy="10" r=".8" />
        <circle cx="10" cy="6.5" r=".8" />
        <circle cx="15" cy="7.5" r=".8" />
      </symbol>
      <symbol id="i-camera" viewBox="0 0 24 24">
        <rect x="3" y="6" width="18" height="14" rx="2" />
        <circle cx="12" cy="13" r="3.5" />
        <path d="M8 6l1.5-2h5L16 6" />
      </symbol>
      <symbol id="i-folder" viewBox="0 0 24 24">
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </symbol>
      <symbol id="i-package" viewBox="0 0 24 24">
        <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z" />
        <path d="M3 7.5 12 12l9-4.5M12 12v9" />
      </symbol>
      <symbol id="i-info" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5M12 7.5h.01" />
      </symbol>
      <symbol id="i-x" viewBox="0 0 24 24">
        <path d="M6 6l12 12M18 6 6 18" />
      </symbol>
      <symbol id="i-shield" viewBox="0 0 24 24">
        <path d="M12 3 4.5 6v6c0 4.5 3 8 7.5 9 4.5-1 7.5-4.5 7.5-9V6z" />
        <path d="M9 12l2 2 4-4" />
      </symbol>
      <symbol id="i-refresh" viewBox="0 0 24 24">
        <path d="M20 7v5h-5M4 17v-5h5" />
        <path d="M6 9a7 7 0 0 1 12-2l2 2M18 15a7 7 0 0 1-12 2l-2-2" />
      </symbol>
      <symbol id="i-bug" viewBox="0 0 24 24">
        <rect x="7" y="7" width="10" height="12" rx="5" />
        <path d="M7 11H3M17 11h4M9 6l-1.5-2M15 6l1.5-2" />
      </symbol>
      <symbol id="i-list2" viewBox="0 0 24 24">
        <path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01" />
      </symbol>
      <symbol id="i-tv" viewBox="0 0 24 24">
        <rect x="2.5" y="6" width="19" height="13" rx="2" />
        <path d="M8 3l4 3 4-3" />
      </symbol>
      <symbol id="i-pip" viewBox="0 0 24 24">
        <rect x="2.5" y="4.5" width="19" height="15" rx="2" />
        <rect x="12" y="11" width="8" height="6" rx="1" fill="currentColor" stroke="none" />
      </symbol>
      <symbol id="i-trash" viewBox="0 0 24 24">
        <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
      </symbol>
      <symbol id="i-expand" viewBox="0 0 24 24">
        <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
      </symbol>
      <symbol id="i-sliders" viewBox="0 0 24 24">
        <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
        <circle cx="15" cy="7" r="2" />
        <circle cx="9" cy="17" r="2" />
      </symbol>
      <symbol id="i-link" viewBox="0 0 24 24">
        <path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1" />
        <path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1" />
      </symbol>
      {/* 第8条原型无源引导：立方体盒子 + 加号 + 勾选 */}
      <symbol id="i-box" viewBox="0 0 24 24">
        <path d="M3 8l9-5 9 5v8l-9 5-9-5z" />
        <path d="M3 8l9 5 9-5M12 13v8" />
      </symbol>
      <symbol id="i-plus" viewBox="0 0 24 24">
        <path d="M12 5v14M5 12h14" />
      </symbol>
      <symbol id="i-check" viewBox="0 0 24 24">
        <path d="M4 12l5 5L20 6" />
      </symbol>
      {/* v1.0.15 第7条：弹幕开关图标——对话框气泡 + 三条飘字线（Lucide 线性风格） */}
      <symbol id="i-danmu" viewBox="0 0 24 24">
        <path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
        <path d="M7 10h7M7 13h10" />
      </symbol>
    </svg>
  );
}
