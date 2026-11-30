// 幕海手机端主装配：1:1 定版原型 §7/§8 的全部界面与状态机，接真实数据源。
// 页面切换用 screen 状态模拟原型的 showPage；数据源用 useSources / useLibrary / useSettings / engine。
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { useSources } from '@/lib/store';
import { useLibrary } from '@/lib/library';
import { useSettings } from '@/lib/settings';
import { isTauri } from '@/lib/tauriBridge';
import type { MediaItem, LiveChannelSource } from '@/engine';
import { Disclaimer } from '@/shared/components/Disclaimer';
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
  const store = useSources('video');
  const library = useLibrary('video');
  const { settings, update } = useSettings();
  // 真机（Tauri Android）用系统原生状态栏；浏览器原型仍画假状态栏以便对照原型。
  const nativeShell = isTauri();
  const [screen, setScreen] = useState<Screen>('home');
  const [tab, setTab] = useState<Tab>('home');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<MediaItem | null>(null);
  const [landscape, setLandscape] = useState(false);
  const [landscapeMode, setLandscapeMode] = useState<'vod' | 'live'>('vod');
  const [liveChannel, setLiveChannel] = useState<LiveChannelSource | undefined>(undefined);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [settingsInSub, setSettingsInSub] = useState(false);
  const [sheet, setSheet] = useState<{ title: string; body: React.ReactNode } | null>(null);
  const [center, setCenter] = useState<React.ReactNode | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const [toastMsg, setToastMsg] = useState('');
  const [toastOn, setToastOn] = useState(false);

  // 第8条原型：添加 JSON 源 —— 手动粘贴（源名称 + 接口地址）/ 文件导入 / 扫码推送
  const [addOpen, setAddOpen] = useState(false);
  const [srcName, setSrcName] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const guessType = (url: string): 'tvbox' | 'normal' => {
    const u = url.toLowerCase();
    if (u.includes('.json') || u.includes('tvbox') || u.includes('config') || u.includes('source')) return 'tvbox';
    return 'tvbox'; // 影视仓/订阅类统一按 tvbox（JSON 配置）处理，适配器会兼容 m3u
  };

  const doAddSource = () => {
    const name = srcName.trim();
    const url = srcUrl.trim();
    if (!name || !url) return toast('请填写源名称和接口地址');
    if (!/^https?:\/\//i.test(url)) return toast('接口地址需以 http(s):// 开头');
    store.add({ name, type: guessType(url), baseUrl: url });
    setAddOpen(false);
    setSrcName('');
    setSrcUrl('');
    toast(`已添加「${name}」，正在聚合…`);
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

  const openAdd = () => {
    setSrcName('');
    setSrcUrl('');
    setAddOpen(true);
  };

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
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

  const switchTab = (t: Tab) => {
    setTab(t);
    setScreen(t);
    setDetail(null);
    setSettingsInSub(false);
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
    setScreen('result');
  };
  const openDetail = (it: MediaItem) => {
    const showKey = `${it.sourceId}:${it.id}`;
    const resumeEp = library.lib.resumeEp[showKey] ?? 0;
    setEpisodeIndex(Math.max(0, resumeEp));
    setDetail(it);
    setScreen('player');
    library.addHistory(it);
  };
  const closePlayer = () => {
    setDetail(null);
    setScreen(tab);
  };
  const enterLandscape = (mode: 'vod' | 'live', epsIdx = 0) => {
    setLandscapeMode(mode);
    setEpisodeIndex(epsIdx);
    setLandscape(true);
  };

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
      await invoke('clear_webview_cache');
    } catch {
      /* ignore */
    }
    switchTab('home');
    toast('已重置，正在重启…');
  };

  // 返回键（Android/Tauri）
  useEffect(() => {
    const back = () => {
      if (landscape) {
        setLandscape(false);
        return false;
      }
      if (addOpen) {
        setAddOpen(false);
        return false;
      }
      if (sheet || center) {
        closeOv();
        return false;
      }
      if (screen === 'player') {
        setDetail(null);
        setScreen(tab);
        return false;
      }
      if (screen === 'result' || screen === 'search') {
        setScreen(tab);
        return false;
      }
      if (screen !== 'home' && screen !== 'live' && screen !== 'history' && screen !== 'settings') {
        setScreen(tab);
        return false;
      }
      if (tab !== 'home') {
        switchTab('home');
        return false;
      }
      return true;
    };
    (window as any).__onAndroidBack = back;
    return () => {
      delete (window as any).__onAndroidBack;
    };
  }, [landscape, addOpen, sheet, center, screen, tab, closeOv]);

  const isTabBarVisible =
    ['home', 'live', 'history', 'settings'].includes(screen) && !(screen === 'settings' && settingsInSub);

  return (
    <div className="app video-theme phone-mode">
      <div className={`phone${nativeShell ? ' native-app' : ''}`}>
        <PhoneIconDefs />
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
                onSearch={openSearch}
                onOpenDetail={openDetail}
                onOpenSources={() => switchTab('settings')}
                onAddSource={openAdd}
                onImportSource={() => fileRef.current?.click()}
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
            />
          )}
          {screen === 'result' && (
            <PhoneResult
              keyword={query}
              sources={store.sources}
              onOpenDetail={openDetail}
              onBack={closeSearch}
              onSearch={openSearch}
            />
          )}
          {screen === 'live' && (
            <PhoneLive
              sources={store.sources}
              onLandscape={(ch) => {
                setLiveChannel(ch);
                setLandscapeMode('live');
                setLandscape(true);
              }}
              toast={toast}
              onAddSource={openAdd}
            />
          )}
          {screen === 'history' && (
            <PhoneLibrary
              history={library.lib.history}
              favorites={library.lib.favorites}
              progressOf={(it) => {
                const key = `${it.sourceId}:${it.id}`;
                const sec = library.lib.watchProgress[key] || 0;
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
              onClearCache={() => {
                invoke('clear_webview_cache').catch(() => {});
                toast('缓存已清除');
              }}
              update={update}
              onSourceAdd={store.add}
              onSourceUpdate={store.update}
              onSourceRemove={store.remove}
              onSubChange={setSettingsInSub}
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
              onLandscape={(it, eps) => {
                setDetail(it);
                enterLandscape('vod', eps);
              }}
              onClose={closePlayer}
              toast={toast}
              openSheet={openSheet}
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
              sources={store.sources}
              onClose={() => setLandscape(false)}
              toast={toast}
            />
          )}

          {/* 通用底部浮层 / 居中弹窗 */}
          {sheet && (
            <div className="ov show" onClick={(e) => e.target === e.currentTarget && closeOv()}>
              <div className="sheet" id="ovSheet">
                <div className="handle" />
                <div className="sh">
                  <h4>{sheet.title}</h4>
                </div>
                <div>{sheet.body}</div>
              </div>
            </div>
          )}
          {center && (
            <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && closeOv()}>
              <div className="cbox">{center}</div>
            </div>
          )}

          {/* 第8条原型：添加 JSON 源弹窗（手动粘贴 + 文件导入 + 扫码） */}
          {addOpen && (
            <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setAddOpen(false)}>
              <div className="cbox">
                <h4>添加 JSON 源</h4>
                <p>填入源名称与接口地址，添加后首页将自动聚合该源内容。</p>
                <input
                  value={srcName}
                  onChange={(e) => setSrcName(e.target.value)}
                  placeholder="源名称，如：影视仓"
                />
                <input
                  value={srcUrl}
                  onChange={(e) => setSrcUrl(e.target.value)}
                  placeholder="JSON 接口地址 https://..."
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
      <Disclaimer
        onAccept={() => {
          try {
            update({ disclaimerAccepted: true });
          } catch {
            /* ignore */
          }
        }}
      />
    </div>
  );
}
