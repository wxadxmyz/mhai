import React from 'react';
import ReactDOM from 'react-dom/client';
import VideoApp from '@/main/VideoApp';
import { ThemeProvider } from '@/lib/theme';
import { ToastProvider } from '@/lib/toast';
import { installSafeAreaFallback } from '@/lib/safeArea';
import { installDeviceMode } from '@/lib/deviceMode';
import { initFocusNav } from '@/lib/focusNav';
import { syncNetdiskTokens } from '@/lib/netdisk';
import { initLanguage } from '@/lib/i18n';
import '@/styles/app.css';
import '@/styles/tv.css';
import '@/mobile/mobile.css';
import '@/tv1/tv1.css';

installSafeAreaFallback();
installDeviceMode();
initFocusNav();
// 选项 B（V3.2.5）：启动时消费网盘登录经 URL query 回传的 token（主 WebView 跳回 App 时带入）
syncNetdiskTokens();
// 第4条：按已保存的界面语言恢复（默认简体中文时不激活翻译层）
initLanguage();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <VideoApp />
      </ToastProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
