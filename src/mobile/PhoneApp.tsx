// 幕海手机端主装配：1:1 定版原型 §7/§8 的全部界面与状态机，接真实数据源。
// 页面切换用 screen 状态模拟原型的 showPage；数据源用 useSources / useLibrary / useSettings / engine。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { detachHls } from '@/lib/hlsPlayer';
import { getVersion } from '@tauri-apps/api/app';
import { useSources, hydratePersistedSources, flushSourcesPersisted } from '@/lib/store';
import { useLibrary } from '@/lib/library';
import { useSettings } from '@/lib/settings';
import { isTauri } from '@/lib/tauriBridge';
import { dispatchBack } from '@/lib/backStack';
import { useSwipeBack } from '@/lib/swipeBack';
import { requestOrientation } from '@/lib/orientation';
import { lockPhoneMode } from '@/lib/deviceMode';
import { calcCacheSize, clearCacheData } from '@/lib/cache';
import { exitApp } from '@/lib/tauriBridge';
import type { MediaItem, LiveChannelSource } from '@/engine';
import { createSource, findSourceConfig } from '@/engine';
import { DEFAULT_PLAYBACK, type PlaybackSnapshot } from './playback';
import { Disclaimer } from '@/shared/components/Disclaimer';
import SplashScreen from '@/shared/components/SplashScreen';
import { PhoneIcon, PhoneIconDefs } from './icons';
import { PhoneHome } from './PhoneHome';
import { PhoneSearch } from './pages/PhoneSearch';
import { PhoneResult } from './pages/PhoneResult';
import { PhoneLive } from './pages/PhoneLive';
import { PhoneLibrary } from './pages/PhoneLibrary';
import { PhoneSettings } from './pages/PhoneSettings';
import { PhonePlayer } from './pages/PhonePlayer';
import { PhoneLandscape } from './pages/PhoneLandscape';

type Screen = 'home' | 'live' | 'history' | 'settings' | 'search' | 'result' | 'player';
type Tab = 'home' | 'live' | 'history' | 'settings';

export function PhoneApp() {
  // 进入手机界面即锁定手机形态：旋转到横屏后 innerWidth>820 不再被误判为桌面版，
  // 杜绝"点横屏变电脑界面"以及随之而来的返回栈丢失（P71/P92）
  lockPhoneMode();
  const store = useSources('video');
  // v1.0.16 第2条：搜索/结果页只认「影视源」口径，直播源（usage=live 或 lives-direct）
  // 不参与。根因：此前结果页直接拿 store.sources（含直播源 gitee），左侧子站就冒出 gitee；
  // 而搜索页 hasSources 也把直播源算进去，导致「加过直播源就不显示添加影视源引导」。
  const vodSources = store.sources.filter(
    (s) => s.usage !== 'live' && s.type !== 'lives-direct' && s.enabled !== false,
  );
  const library = useLibrary('video');
  const { settings, update } = useSettings();
  // 真机（Tauri Android）用系统原生状态栏；浏览器原型仍画假状态栏以便对照原型。
  const nativeShell = isTauri();
  // v1.0.14 第1条：启动页淡出完成后才挂载免责声明，保证「先启动页、后免责」顺序。
  const [splashDone, setSplashDone] = useState(false);
  const [screen, setScreen] = useState<Screen>('home');
  const [tab, setTab] = useState<Tab>('home');
  const [query, setQuery] = useState('');
  // V1.0.19 第12条：首页选中的站点提升到 App 层，切到结果页仍生效、返回首页保留
  const [activeStation, setActiveStation] = useState<string>('all');
  // 第10条：每次主动搜索（首页卡片/搜索按钮）+1，让结果页强制重搜；从播放页返回不增，用缓存。
  const [searchNonce, setSearchNonce] = useState(0);
  const [detail, setDetail] = useState<MediaItem | null>(null);
  // 记录进入播放器之前的来源页，返回时逐级退回（P92：player → 来源页 → tab → 首页）
  const playerFromRef = useRef<Screen>('home');
  const [landscape, setLandscape] = useState(false);
  const [landscapeMode, setLandscapeMode] = useState<'vod' | 'live'>('vod');
  const [liveChannel, setLiveChannel] = useState<LiveChannelSource | undefined>(undefined);
  // 第6条(v1.0.10)：直播真实频道列表（由 PhoneLive 上抛），供横屏选台用真实分类，与竖屏一致。
  const [liveChannels, setLiveChannels] = useState<LiveChannelSource[]>([]);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  // 竖横屏共享播放快照（方案 A：切形态接着播）
  const [playback, setPlayback] = useState<PlaybackSnapshot>(DEFAULT_PLAYBACK);
  const patchPlayback = useCallback((patch: Partial<PlaybackSnapshot>) => {
    setPlayback((p) => ({ ...p, ...patch }));
  }, []);

  // ===== 第9条(v1.0.10)：横竖屏共用一个 video 元素 =====
  // 竖屏 PhonePlayer 常驻挂载，横屏 PhoneLandscape 是浮层；原来两者各自渲染 <video>，
  // 切形态时互相 detach/attach → 重新加载。现改为 PhoneApp 持有唯一的 video DOM 节点，
  // 用 appendChild 在竖屏/横屏宿主之间移动（节点身份不变 → hls 实例、缓冲、进度全部保留）。
  // attach 层已有「同 URL 复用」判定（hlsPlayer.ts），切形态时 URL 相同即跳过重建。
  const sharedVideoRef = useRef<HTMLVideoElement | null>(null);
  const portraitHostRef = useRef<HTMLDivElement>(null);
  const landscapeHostRef = useRef<HTMLDivElement>(null);
  // v1.0.12 第1条：直播竖屏播放室的共享 video 宿主（直播竖屏与横屏共用一个 video）。
  const liveHostRef = useRef<HTMLDivElement>(null);
  if (!sharedVideoRef.current && typeof document !== 'undefined') {
    const v = document.createElement('video');
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    sharedVideoRef.current = v;
  }
  // 根据当前形态把共享 video 移到对应宿主。用 useLayoutEffect 在绘制前移动，避免闪一帧黑屏。
  useLayoutEffect(() => {
    const v = sharedVideoRef.current;
    if (!v) return;
    // v1.0.16 新增：直播竖屏播放室用 liveHostRef（不是 portraitHostRef）。
    // 原实现竖屏一律选 portraitHostRef，直播横屏退出后 video 被塞进点播宿主
    // （screen=live 时该宿主未挂载 → video 脱离文档 → 画面放大/字幕丢失）。
    const portraitTarget = screen === 'live' ? liveHostRef.current : portraitHostRef.current;
    const host = landscape ? landscapeHostRef.current : portraitTarget;
    if (host && v.parentElement !== host) host.appendChild(v);
    // v1.0.15 第3条：这里只做宿主切换（appendChild），不再写 objectFit。
    // 原因：React layoutEffect 顺序是「子先父后」，本 effect 在 PhoneLandscape 的尺寸
    // effect 之后执行，若这里再写 contain 会覆盖用户选的档位（填充/剪裁/16:9 等），
    // 正是「点了画面尺寸没反应」的根因之一。objectFit 统一由横屏/竖屏各自 effect 负责。
  }, [landscape, screen]);
  // 销毁共享 video 的 hls，避免内存泄漏 / 后台继续发声。
  // v1.0.12 第1条：直播竖屏也用共享 video，因此只要还在 player/live 两个 screen
  // （含横屏退出回竖屏、直播室返回频道列表）都不 detach；只有彻底切走 tab 才 detach。
  useEffect(() => {
    const inPlayer = screen === 'player' || screen === 'live';
    if (!inPlayer) {
      const v = sharedVideoRef.current;
      if (v) {
        try {
          v.pause();
        } catch {
          /* ignore */
        }
        detachHls(v);
      }
    }
  }, [screen, landscape]);
  // 观看进度节流落盘（续播）：播放器每 2s 上报 time/ep，这里每 5s 写一次库，避免频繁全量序列化
  const lastSaveRef = useRef(0);
  useEffect(() => {
    if (screen !== 'player' || !detail || playback.time <= 0) return;
    const now = Date.now();
    if (now - lastSaveRef.current < 5000) return;
    lastSaveRef.current = now;
    const showKey = `${detail.sourceId}:${detail.id}`;
    library.setProgressBoth(
      detail.id,
      playback.time,
      showKey,
      playback.epIdx,
      detail.title,
      detail.sourceId,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.time, screen, detail]);
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [cacheBytes, setCacheBytes] = useState(0);
  const refreshCacheBytes = () => setCacheBytes(calcCacheSize());
  const [settingsInSub, setSettingsInSub] = useState(false);
  // V1.0.21：隐藏开发者入口——首页左上角动图连点三次进入。单击仍进设置 tab。
  const [openDebugSignal, setOpenDebugSignal] = useState(0);
  const logoClickRef = useRef<{ count: number; last: number }>({ count: 0, last: 0 });
  const handleLogoClick = () => {
    const now = Date.now();
    const c = logoClickRef.current;
    // 700ms 内的连续点击才累计，超时重置
    c.count = now - c.last < 700 ? c.count + 1 : 1;
    c.last = now;
    if (c.count >= 3) {
      c.count = 0;
      switchTab('settings');
      setOpenDebugSignal((n) => n + 1);
      toast('已进入开发者模式');
    }
    // V1.0.22 第4条：单击不再进设置 tab——只有 700ms 内连点三次才进开发者模式。
    // 设置页仍可从其它入口（设置图标/侧滑菜单）进入，左上角单击变成无动作。
  };
  // 设置页内部逐级返回句柄：由 PhoneSettings 挂载时注册，全局返回键/边缘手势优先调用它
  const settingsBackRef = useRef<(() => boolean) | null>(null);
  // 手机端左边缘右滑返回（二级/三级界面逐级退层），与物理返回键共用同一条 dispatchBack 链
  useSwipeBack();
  const [sheet, setSheet] = useState<{ title: string; body: React.ReactNode } | null>(null);
  const [center, setCenter] = useState<React.ReactNode | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const [toastMsg, setToastMsg] = useState('');
  const [toastOn, setToastOn] = useState(false);

  // v1.0.18 第1条：切后台/锁屏兜底落盘——清后台的瞬间把最新源快照写进原生文件，
  // 缩小「加源后立刻被杀进程、原生文件仍是旧快照」的窗口。页面隐藏是杀进程前最后一个可靠时机。
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushSourcesPersisted();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  // 键盘高度监听：软键盘弹出时把带输入框的居中弹窗上移，避免输入框被遮挡（P88）
  useEffect(() => {
    const vv = (window as any).visualViewport as VisualViewport | undefined;
    if (!vv) return;
    const apply = () => {
      const kh = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty('--kb-height', `${kh}px`);
      // 弹窗上移量：键盘高度的一半，最多 180px
      document.documentElement.style.setProperty('--kb-shift', `${Math.min(180, kh / 2)}px`);
    };
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
    return () => {
      vv.removeEventListener('resize', apply);
      vv.removeEventListener('scroll', apply);
    };
  }, []);

  // 第8条原型：添加 JSON 源 —— 手动粘贴（源名称 + 接口地址）/ 文件导入 / 扫码推送
  const [addOpen, setAddOpen] = useState(false);
  const [srcUrl, setSrcUrl] = useState('');
  // 第11条：添加源改回两个输入框（名字 + 地址），名字可手填，留空则自动生成
  const [srcName, setSrcName] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const guessType = (url: string): 'tvbox' | 'normal' => {
    const u = url.toLowerCase();
    if (u.includes('.json') || u.includes('tvbox') || u.includes('config') || u.includes('source')) return 'tvbox';
    return 'tvbox'; // 影视仓/订阅类统一按 tvbox（JSON 配置）处理，适配器会兼容 m3u
  };

  // 名字自动生成：取 URL 主域名（去 www / 端口 / 路径），用户只需填地址一格。
  const nameFromUrl = (url: string): string => {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, '');
      const parts = host.split('.');
      const main = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
      return decodeURIComponent(main || '影视源') || '影视源';
    } catch {
      return '影视源';
    }
  };

  // 第12条：添加源区分影视源/直播源——直播 tab 进来的存 lives-direct，归到直播源。
  const [addKind, setAddKind] = useState<'vod' | 'live'>('vod');
  const doAddSource = async () => {
    const url = srcUrl.trim();
    if (!url) return toast('请填写接口地址');
    if (!/^https?:\/\//i.test(url)) return toast('接口地址需以 http(s):// 开头');
    const name = srcName.trim() || nameFromUrl(url);
    // 第9条(v1.0.8)：直播 tab 加源按内容判断类型，不再一刀切 lives-direct。
    // .json 配置（如 all-live.json，里面 lives[] 是一组 m3u 订阅）必须存 tvbox，
    // 只有纯 .m3u 订阅直链才存 lives-direct，否则 tvbox 配置被当单条 m3u 解析 → 直播页空。
    let type: 'tvbox' | 'lives-direct' | 'normal';
    if (addKind === 'live') {
      type = /\.m3u8?(?:[?#]|$)/i.test(url) ? 'lives-direct' : 'tvbox';
    } else {
      type = guessType(url);
    }
    // v1.0.14 第2/5条：先关弹窗、清输入，再做数据操作，并用 try/finally 兜底。
    // store.add 内部 commit→notify 会触发 useSyncExternalStore 同步重渲染，
    // 之前把 setAddOpen(false) 放在 store.add 之后，真机上被同步渲染穿插导致关闭丢失。
    setAddOpen(false);
    setSrcUrl('');
    setSrcName('');
    try {
      store.add({ name, type, baseUrl: url, usage: addKind });
      // v1.0.15 第1条：搜索页加源后紧接着可能搜索→播放→清后台，
      // 原生文件异步写若未完成会被杀进程打断。这里 await 强制等待落盘，关闭丢失窗口。
      await flushSourcesPersisted();
      toast(`已添加「${name}」，正在聚合…`);
    } finally {
      setAddOpen(false);
    }
  };

  const doImportFile = async (file?: File) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = store.importSources(text);
      setAddOpen(false);
      if (res.added > 0) toast(`已导入 ${res.added} 个源${res.errors.length ? '（' + res.errors.join('，') + '）' : ''}`);
      else toast(res.errors[0] || '文件里没有可导入的源');
    } catch {
      toast('文件读取失败，请确认是 JSON 源文件');
    }
  };

  const openAdd = (kind: 'vod' | 'live' = 'vod') => {
    setSrcUrl('');
    setSrcName('');
    setAddKind(kind);
    setAddOpen(true);
  };

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
    // v1.0.12 第9条：从原生持久化恢复源（清后台/localStorage 丢失后仍能找回）
    void hydratePersistedSources('video');
    // 主题色
    if (settings.themeColor) {
      document.documentElement.style.setProperty('--accent', settings.themeColor);
      document.documentElement.style.setProperty('--accent2', settings.themeColor);
    }
  }, [settings.themeColor]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    setToastOn(true);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastOn(false), 3000);
  }, []);

  const openSheet = useCallback((title: string, body: React.ReactNode) => setSheet({ title, body }), []);
  const openCenter = useCallback((body: React.ReactNode) => setCenter(body), []);
  const closeOv = useCallback(() => {
    setSheet(null);
    setCenter(null);
  }, []);

  const switchTab = useCallback((t: Tab) => {
    setTab(t);
    setScreen(t);
    setDetail(null);
    setSettingsInSub(false);
    if (t === 'settings') setCacheBytes(calcCacheSize()); // 进入设置时统计真实缓存大小
  }, []);
  // 真实清除缓存：前端清 localStorage/sessionStorage/图片缓存（原生 clear_webview_cache 是 no-op 且部分 ROM 会被回收）
  const doClearCache = () => {
    clearCacheData();
    refreshCacheBytes();
    toast('缓存已清除');
  };
  const openSearch = () => {
    setQuery('');
    setScreen('search');
  };
  const closeSearch = () => setScreen(tab);
  const doSearch = (kw: string) => {
    const q = (kw ?? query).trim();
    if (!q) return toast('请输入搜索内容');
    library.addSearch(q);
    setQuery(q);
    setSearchNonce((n) => n + 1); // 第10条：主动搜索，强制重搜
    setScreen('result');
  };
  // v1.0.12 第4条：恢复按源分流——有影视源点卡片带片名进搜索结果页；
  // 无影视源进搜索页并给出「添加源」引导（不再空跑结果页）。
  const onHomeCardClick = (q: string) => {
    const kw = (q || '').trim();
    if (!kw) return;
    library.addSearch(kw);
    // v1.0.16 第2条：统一用 vodSources 口径（影视源），直播源不算搜索源。
    const hasVod = vodSources.length > 0;
    if (!hasVod) {
      // 无源：带片名进搜索页，空态里显示「添加影视源」按钮。
      setQuery(kw);
      setScreen('search');
      return;
    }
    setQuery(kw);
    setSearchNonce((n) => n + 1); // 每次点卡片都重新搜一遍
    setScreen('result');
  };
  const openDetail = (it: MediaItem) => {
    // 记录来源页：从结果页进播放器，返回时先回结果页；从历史进则回历史（P92）
    playerFromRef.current = screen === 'player' ? playerFromRef.current : screen;
    const showKey = `${it.sourceId}:${it.id}`;
    // 第22条：跨子站同片续播——优先按片名取进度（titleProgress），再退回本源进度。
    const byTitle = library.getTitleProgress(it.title);
    const resumeEp = byTitle?.ep ?? library.lib.resumeEp[showKey] ?? 0;
    const resumeSec = byTitle?.sec ?? library.lib.watchProgress[it.id] ?? 0;
    setEpisodeIndex(Math.max(0, resumeEp));
    setPlayback({
      ...DEFAULT_PLAYBACK,
      time: Math.max(0, resumeSec),
      epIdx: Math.max(0, resumeEp),
      playing: true,
    });
    setDetail(it);
    setScreen('player');
    library.addHistory(it);
    // P80：后台拉详情补简介/选集（搜索结果列表项通常不带 desc，进播放器后异步补齐）
    const cfg = findSourceConfig(store.sources, it.sourceId);
    // V1.0.21 第2条：搜索结果卡片通常不带选集/简介，进播放器后异步拉详情补齐。
    // 【关键修复】此前只取 desc 就 return，把 getDetail 拿到的 episodes/lineGroups 全丢了——
    // 这正是网盘三源 + 4 个子站「点了没选集」的总根。现在把选集数据一并写回 detail。
    // 触发条件放宽：没有简介 **或** 没有选集时都要拉详情。
    if (cfg && (!it.desc || !(it.episodes?.length))) {
      const src = createSource(cfg);
      if (src.getDetail) {
        src.getDetail(it.id)
          .then((d) => {
            if (!d) return;
            const raw = ((d as any).raw ?? {}) as Record<string, unknown>;
            const desc = (d as any).desc || (raw.vod_content as string) || '';
            const dEps = (d as any).episodes as { name: string; url: string }[] | undefined;
            const hasEps = !!dEps && dEps.length > 0;
            if (!desc && !hasEps) return;
            setDetail((cur) => {
              if (!cur || cur.id !== it.id || cur.sourceId !== it.sourceId) return cur;
              const next: any = { ...cur };
              if (desc) next.desc = desc;
              // 只在详情确有选集时写回，避免用空数据覆盖搜索结果里已有的选集
              if (hasEps) {
                next.episodes = dEps;
                next.raw = {
                  ...(cur.raw ?? {}),
                  ...raw,
                  lineGroups: raw.lineGroups ?? [dEps],
                  lineNames: raw.lineNames,
                };
              }
              return next;
            });
          })
          .catch(() => {});
      }
    }
  };
  const closePlayer = useCallback(() => {
    requestOrientation('portrait', { silent: true });
    setDetail(null);
    // P92：逐级返回——回到进入播放器前的来源页（结果页/历史页），而不是一步跳回首页。
    // 只有来源本身是 tab 页或首页时，才落到 tab。
    const from = playerFromRef.current;
    setScreen(from === 'result' || from === 'search' || from === 'history' ? from : tab);
  }, [tab]);
  const enterLandscape = (mode: 'vod' | 'live', epsIdx = 0) => {
    setLandscapeMode(mode);
    setEpisodeIndex(epsIdx);
    // 真机请求旋转到横屏（桥未就绪时自动等待/校验，失败则由 CSS 全屏兜底）
    requestOrientation('landscape', { silent: true });
    setLandscape(true);
  };
  const exitLandscape = useCallback(() => {
    setLandscape(false);
    // 回到竖屏后恢复竖屏方向（真机）
    requestOrientation('portrait', { silent: true });
    // 同步横屏最新进度回竖屏快照
    setPlayback((p) => ({ ...p }));
  }, []);

  const doReset = async () => {
    try {
      store.clearAll();
    } catch {
      /* ignore */
    }
    try {
      library.clearAll();
    } catch {
      /* ignore */
    }
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
    try {
      clearCacheData();
    } catch {
      /* ignore */
    }
    toast('已重置，正在重新启动…');
    // 重置后自动重新进软件：重载页面即回到全新安装状态（所有持久化数据已清空）
    setTimeout(() => {
      try {
        window.location.reload();
      } catch {
        exitApp();
      }
    }, 500);
  };

  // 返回键（Android/Tauri）+ 左边缘滑动返回，共用一条链：
  // 1) dispatchBack() 先问栈内 handler（横屏浮层、源管理弹窗、设置子页栈——内层优先）
  // 2) 栈无人消费，才走页面级兜底 back()：横屏 → 弹窗 → 播放器 → 结果页 → Tab → 放行退出
  // 这样三级弹窗 → 二级子页 → 一级主页 → Tab → 退出，严格逐级，不会一次关多层或状态错乱。
  useEffect(() => {
    const back = () => {
      if (landscape) {
        exitLandscape();
        return true; // 已消费：横屏已退出
      }
      if (addOpen) {
        setAddOpen(false);
        return true;
      }
      if (sheet || center) {
        closeOv();
        return true;
      }
      if (settingsInSub) {
        // 设置页仍在子页态但栈内 handler 未消费（句柄偶发未就绪）→ 兜底退出子页态
        if (settingsBackRef.current?.()) return true;
        setSettingsInSub(false);
        return true;
      }
      if (screen === 'player') {
        closePlayer();
        return true;
      }
      if (screen === 'result' || screen === 'search') {
        setScreen(tab);
        return true;
      }
      if (tab !== 'home') {
        switchTab('home');
        return true;
      }
      return false; // 放行 → 交系统退出
    };
    // 原生侧读单槽桥：先走返回栈（内层 consumer），无人消费再走页面级兜底。
    // dispatchBack 语义：返回 true=栈内已消费；页面级 back 返回 true=已消费。
    (window as any).__onAndroidBack = () => {
      if (dispatchBack()) return false; // 内层已逐级退一层 → 拦截，不退出 App
      return back() ? false : true; // 页面级已退 → 拦截；否则放行系统退出
    };
    return () => {
      delete (window as any).__onAndroidBack;
    };
  }, [landscape, addOpen, sheet, center, settingsInSub, screen, tab, closeOv, closePlayer, exitLandscape, switchTab]);

  const isTabBarVisible =
    ['home', 'live', 'history', 'settings'].includes(screen) && !(screen === 'settings' && settingsInSub);

  return (
    <div className="app video-theme phone-mode">
      <div className={`phone${nativeShell ? ' native-app' : ''} wallpaper-${settings.homeWallpaper ?? 'default'}`}>
        <PhoneIconDefs />
        {/* 第4条(v1.0.10)：手机端启动页（1.6s 进度条+跳过，中间链条三角图标）。
            修复 v1.0.9 bug：原来写成 !nativeShell &&，真机 isTauri()=true 导致永远不渲染；
            现改为始终挂载，浏览器原型与真机都能看到启动页。 */}
        <SplashScreen appName="幕海" onFinish={() => setSplashDone(true)} />
        {!nativeShell && (
          <>
            <div className="notch" />
            <div className="status">
              <span>20:10</span>
              <span>5G ▮▮▮ ▰ 38</span>
            </div>
          </>
        )}
        <div className="screen">
          {screen === 'home' && (
            <div className="page show" id="p-home">
              <PhoneHome
                sources={store.sources}
                onCardClick={onHomeCardClick}
                onSearchOpen={openSearch}
                onOpenSources={handleLogoClick}
                posterStyle={settings.posterStyle ?? 'grid3'}
                activeStation={activeStation}
                onStationChange={setActiveStation}
              />
            </div>
          )}
          {screen === 'search' && (
            <PhoneSearch
              history={library.lib.searchHistory}
              onSearch={doSearch}
              onClearHistory={() => {
                library.clearSearch();
                toast('已清空搜索历史');
              }}
              onClose={closeSearch}
              initialQuery={query}
              hasSources={vodSources.length > 0}
              onAddSource={openAdd}
            />
          )}
          {screen === 'result' && (
            <PhoneResult
              keyword={query}
              sources={vodSources}
              onOpenDetail={openDetail}
              onBack={closeSearch}
              onSearch={openSearch}
              resultStyle={settings.resultStyle ?? 'grid2'}
              refreshKey={searchNonce}
              initialStation={activeStation}
            />
          )}
          {screen === 'live' && (
            <PhoneLive
              sources={store.sources}
              onChannelsChange={setLiveChannels}
              onLandscape={(ch) => {
                setLiveChannel(ch);
                enterLandscape('live'); // 第8条：直播横屏按钮要真正请求旋转（原来漏了 requestOrientation）
              }}
              toast={toast}
              onAddSource={() => openAdd('live')}
              openSheet={openSheet}
              videoRef={sharedVideoRef}
              hostRef={liveHostRef}
              landscape={landscape}
            />
          )}
          {screen === 'history' && (
            <PhoneLibrary
              history={library.lib.history}
              favorites={library.lib.favorites}
              progressOf={(it) => {
                const sec = library.lib.watchProgress[it.id] || 0;
                return sec ? Math.min(100, Math.round(sec / 30)) : 0;
              }}
              onOpenDetail={openDetail}
              onRemoveHistory={library.removeFromHistory}
              onToggleFavorite={library.toggleFavorite}
              toast={toast}
            />
          )}
          {screen === 'settings' && (
            <PhoneSettings
              settings={settings}
              sources={store.sources}
              appVersion={appVersion}
              onAddSource={openAdd}
              onClearCache={doClearCache}
              cacheBytes={cacheBytes}
              update={update}
              onSourceAdd={store.add}
              onSourceUpdate={store.update}
              onSourceRemove={store.remove}
              onSubChange={setSettingsInSub}
              backRef={settingsBackRef}
              openDebugSignal={openDebugSignal}
              onReset={() =>
                openCenter(
                  <>
                    <h4>重置 APP</h4>
                    <p>将清空配置、影视源、观看历史并恢复默认设置。此操作不可撤销，确定继续？</p>
                    <div className="btns">
                      <button className="btn ghost" onClick={closeOv}>
                        取消
                      </button>
                      <button
                        className="btn danger"
                        onClick={() => {
                          closeOv();
                          doReset();
                        }}
                      >
                        确定重置
                      </button>
                    </div>
                  </>,
                )
              }
              toast={toast}
            />
          )}
          {screen === 'player' && detail && (
            <PhonePlayer
              item={detail}
              sources={store.sources}
              isFav={library.isFavorite(detail)}
              onToggleFav={() => library.toggleFavorite(detail)}
              onLandscape={(it, eps, snap) => {
                setDetail(it);
                setEpisodeIndex(eps);
                setPlayback(snap);
                enterLandscape('vod', eps);
              }}
              onClose={closePlayer}
              toast={toast}
              openSheet={openSheet}
              playback={playback}
              onProgress={patchPlayback}
              paused={landscape}
              videoRef={sharedVideoRef}
              hostRef={portraitHostRef}
            />
          )}

          {/* 底部 Tab（原型：首页/直播/历史/设置） */}
          {isTabBarVisible && (
            <div className={`tabbar${isTabBarVisible ? '' : ' hide'}`} id="tabbar">
              <button className={tab === 'home' ? 'on' : ''} onClick={() => switchTab('home')}>
                <PhoneIcon name="i-home" />
                首页
              </button>
              <button className={tab === 'live' ? 'on' : ''} onClick={() => switchTab('live')}>
                <PhoneIcon name="i-live" />
                直播
              </button>
              <button className={tab === 'history' ? 'on' : ''} onClick={() => switchTab('history')}>
                <PhoneIcon name="i-history" />
                历史
              </button>
              <button className={tab === 'settings' ? 'on' : ''} onClick={() => switchTab('settings')}>
                <PhoneIcon name="i-settings" />
                设置
              </button>
            </div>
          )}

          {/* 横屏浮层 */}
          {landscape && (
            <PhoneLandscape
              mode={landscapeMode}
              item={landscapeMode === 'vod' ? (detail ?? undefined) : undefined}
              episodeIndex={episodeIndex}
              channel={liveChannel}
              channels={liveChannels}
              onSelectChannel={setLiveChannel}
              sources={store.sources}
              onClose={exitLandscape}
              toast={toast}
              playback={playback}
              onProgress={patchPlayback}
              openSheet={openSheet}
              videoRef={sharedVideoRef}
              hostRef={landscapeHostRef}
            />
          )}

          {/* 通用底部浮层 / 居中弹窗。
              v1.0.14 第7条：撤销 v1.0.13「把竖屏投屏整块搬去居中」的改动——背景色虽好了，
              但弹窗位置从底部跑到了中间，且居中分支直接显示内部代号「投屏-底部」。
              现在：横屏(标题「投屏」)仍走居中 .cast-cbox；竖屏(标题「投屏-底部」)回到底部 .sheet，
              只给容器加 .cast-cbox class 让透明化 CSS 命中消除深色方块，标题仍转换为「投屏」。 */}
          {sheet && sheet.title === '投屏' ? (
            <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && closeOv()}>
              <div className="cbox cast-cbox" id="ovSheet">
                <h4>{sheet.title}</h4>
                <div>{sheet.body}</div>
              </div>
            </div>
          ) : sheet ? (
            <div className="ov show" onClick={(e) => e.target === e.currentTarget && closeOv()}>
              <div className={`sheet${(sheet.title === '投屏' || sheet.title === '投屏-底部') ? ' cast-cbox' : ''}`} id="ovSheet">
                <div className="handle" />
                <div className="sh">
                  <h4>{sheet.title === '投屏-底部' ? '投屏' : sheet.title}</h4>
                </div>
                <div>{sheet.body}</div>
              </div>
            </div>
          ) : null}
          {center && (
            <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && closeOv()}>
              <div className="cbox">{center}</div>
            </div>
          )}

          {/* 第8条原型：添加 JSON 源弹窗（手动粘贴 + 文件导入 + 扫码） */}
          {addOpen && (
            <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setAddOpen(false)}>
              <div className="cbox">
                <h4>{addKind === 'live' ? '添加直播源' : '添加影视源'}</h4>
                <p>填写源名称与接口地址。</p>
                <input
                  value={srcName}
                  onChange={(e) => setSrcName(e.target.value)}
                  placeholder="源名称（留空自动生成）"
                />
                <input
                  value={srcUrl}
                  onChange={(e) => setSrcUrl(e.target.value)}
                  placeholder={addKind === 'live' ? 'm3u 订阅地址 https://...' : '接口地址 https://...'}
                />
                <div className="btns">
                  <button className="btn ghost" onClick={() => setAddOpen(false)}>
                    取消
                  </button>
                  <button className="btn" onClick={doAddSource}>
                    确定添加
                  </button>
                </div>
                <div className="addsrc-extra">
                  <button onClick={() => fileRef.current?.click()}>
                    <PhoneIcon name="i-folder" size={15} /> 从文件导入 JSON
                  </button>
                  <button
                    onClick={() => {
                      setAddOpen(false);
                      openSheet(
                        '扫码推送源',
                        <>请在电脑端打开幕海，用「扫码推送」功能把源推送到本机。</>,
                      );
                    }}
                  >
                    <PhoneIcon name="i-cast" size={15} /> 扫码推送
                  </button>
                </div>
              </div>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json,.m3u,text/plain"
            style={{ display: 'none' }}
            onChange={(e) => doImportFile(e.target.files?.[0])}
          />

          <div className={`toast${toastOn ? ' show' : ''}`}>{toastMsg}</div>
        </div>
      </div>
      {splashDone && (
        <Disclaimer
          onAccept={() => {
            try {
              update({ disclaimerAccepted: true });
            } catch {
              /* ignore */
            }
          }}
        />
      )}
    </div>
  );
}
