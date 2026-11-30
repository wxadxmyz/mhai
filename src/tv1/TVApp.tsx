// 幕海 TV 端主装配：1:1 定版原型 §9，固定 1280×720 舞台等比缩放 + 遥控器焦点 + 13 页面 + 扫码推送。
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { useSources } from '@/lib/store';
import { useLibrary } from '@/lib/library';
import { useSettings } from '@/lib/settings';
import type { MediaItem } from '@/engine';
import { QRBox } from './common';
import { useTVKeyboard, focusEl } from './focus';
import { HomeTV } from './pages/HomeTV';
import { TVSearch, TVResult } from './pages/SearchTV';
import { TVDetail, TVLoading, TVPlay } from './pages/DetailPlayTV';
import { TVLibrary, TVSettings } from './pages/LibrarySettingsTV';
import { TVLive, TVDisclaim } from './pages/LiveDisclaimTV';

type Page =
  | 'home'
  | 'nosrc'
  | 'search'
  | 'result'
  | 'detail'
  | 'loading'
  | 'play'
  | 'history'
  | 'fav'
  | 'settings'
  | 'live'
  | 'disclaim';

export function TVApp() {
  const store = useSources('video');
  const library = useLibrary('video');
  const { settings, update } = useSettings();
  const [page, setPage] = useState<Page>('disclaim');
  const [clock, setClock] = useState('');
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [keyword, setKeyword] = useState('');
  const [detailItem, setDetailItem] = useState<MediaItem | null>(null);
  const [playItem, setPlayItem] = useState<MediaItem | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const [toastOn, setToastOn] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrMode, setQrMode] = useState<'source' | 'search'>('source');
  const [qrUrl, setQrUrl] = useState('');
  const pushTimer = useRef<number | undefined>(undefined);
  const stageRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    setToastOn(true);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastOn(false), 1600);
  }, []);

  // 时钟 + 版本
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      const wd = '日一二三四五六'[d.getDay()];
      setClock(
        `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${wd} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`,
      );
    };
    tick();
    const t = window.setInterval(tick, 1000);
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
    return () => window.clearInterval(t);
  }, []);

  const hasSource = store.sources.length > 0;

  const go = useCallback(
    (p: Page | string) => {
      const target = p as Page;
      if (target === 'home' && !store.sources.length) {
        setPage('nosrc');
        return;
      }
      setPage(target);
      if (target === 'home')
        window.setTimeout(() => focusEl(document.querySelector<HTMLElement>('#homeList [data-f]')), 50);
      else if (target !== 'play' && target !== 'disclaim')
        window.setTimeout(() => focusEl(document.querySelector<HTMLElement>('.tv-root .page.show [data-f]')), 40);
    },
    [store.sources.length],
  );

  const openItem = (it: MediaItem) => {
    setDetailItem(it);
    go('detail');
  };
  const doSearch = (kw: string) => {
    setKeyword(kw);
    library.addSearch(kw);
    go('result');
  };
  const startPlay = (it: MediaItem) => {
    setPlayItem(it);
    go('loading');
  };
  const openQR = (mode: 'source' | 'search') => {
    setQrMode(mode);
    setQrOpen(true);
    (async () => {
      try {
        const r = await invoke<{ ip: string; port: number; token: string }>('start_push_listener');
        const url = `http://${r.ip}:${r.port}/?token=${encodeURIComponent(r.token)}&type=${mode}`;
        setQrUrl(url);
        // 轮询接收
        window.clearInterval(pushTimer.current);
        pushTimer.current = window.setInterval(async () => {
          try {
            const payload = await invoke<string | null>('poll_push_result', { token: r.token });
            if (payload) {
              window.clearInterval(pushTimer.current);
              setQrOpen(false);
              if (mode === 'search') {
                doSearch(payload.trim());
                toast('已收到搜索词');
              } else {
                try {
                  store.importSources(payload);
                } catch {
                  /* ignore */
                }
                toast('已添加影视源，正在加载');
                go('home');
              }
            }
          } catch {
            /* ignore */
          }
        }, 1500);
      } catch {
        setQrUrl('');
      }
    })();
  };
  const closeQR = () => {
    setQrOpen(false);
    window.clearInterval(pushTimer.current);
  };

  // 键盘导航
  useTVKeyboard(
    useCallback(
      (k: string) => {
        if (qrOpen) {
          if (k === 'Escape') {
            closeQR();
            return true;
          }
          return true;
        }
        if (k === 'Escape') {
          if (page === 'play') {
            go('detail');
            return true;
          }
          if (
            page === 'detail' ||
            page === 'result' ||
            page === 'search' ||
            page === 'settings' ||
            page === 'history' ||
            page === 'fav' ||
            page === 'live'
          ) {
            go(hasSource ? 'home' : 'nosrc');
            return true;
          }
          return true;
        }
        if (k === 'ArrowLeft' && page === 'play') {
          setPlayItem((it) => it);
          return true;
        }
        return false;
      },
      [qrOpen, page, hasSource, go],
    ),
  );

  // 固定舞台等比缩放（1280×720）
  useEffect(() => {
    const fit = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const scale = Math.min((window.innerWidth - 24) / 1280, (window.innerHeight - 24) / 720);
      stage.style.transform = `scale(${Math.max(0.1, scale)})`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [page]);

  const doReset = () => {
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
    toast('已重置：源、历史与播放设置均已清空');
    go('nosrc');
  };

  return (
    <div className="tv-root">
      <div className="tv-stage" ref={stageRef}>
        <div className="tv">
          {page === 'home' && (
            <HomeTV sources={store.sources} hasSource clock={clock} onOpenItem={openItem} onGo={go} />
          )}
          {page === 'nosrc' && <HomeTV sources={[]} hasSource={false} clock={clock} onOpenItem={openItem} onGo={go} />}
          {page === 'search' && (
            <TVSearch
              history={library.lib.searchHistory}
              onSearch={doSearch}
              onClearHistory={() => {
                library.clearSearch();
                toast('搜索历史已清空');
              }}
              onRemoteSearch={() => openQR('search')}
            />
          )}
          {page === 'result' && <TVResult keyword={keyword} sources={store.sources} onOpenItem={openItem} />}
          {page === 'detail' && detailItem && (
            <TVDetail
              item={detailItem}
              sources={store.sources}
              onPlay={startPlay}
              onFav={() => {
                library.toggleFavorite(detailItem);
                toast('已加入收藏');
              }}
              toast={toast}
            />
          )}
          {page === 'loading' && <TVLoading onDone={() => go('play')} />}
          {page === 'play' && playItem && (
            <TVPlay item={playItem} sources={store.sources} onBack={() => go('detail')} toast={toast} />
          )}
          {page === 'history' && (
            <TVLibrary
              kind="hist"
              items={library.lib.history}
              onOpenItem={openItem}
              onRemove={library.removeFromHistory}
              toast={toast}
            />
          )}
          {page === 'fav' && (
            <TVLibrary
              kind="fav"
              items={library.lib.favorites}
              onOpenItem={openItem}
              onRemove={library.toggleFavorite}
              toast={toast}
            />
          )}
          {page === 'settings' && (
            <TVSettings
              settings={settings}
              update={update}
              sources={store.sources}
              appVersion={appVersion}
              onAddSource={(name, url) => {
                store.add({ name, baseUrl: url, type: 'tvbox' });
                toast(`已添加源：${name}`);
                go('home');
              }}
              onRemoveSource={store.remove}
              onReset={doReset}
              toast={toast}
            />
          )}
          {page === 'live' && <TVLive sources={store.sources} toast={toast} />}
          {page === 'disclaim' && (
            <TVDisclaim onAccept={() => go(hasSource ? 'home' : 'nosrc')} onExit={() => toast('已退出')} />
          )}

          {/* 扫码浮层 */}
          {qrOpen && (
            <div className="qr-layer show" id="qrLayer" onClick={(e) => e.target === e.currentTarget && closeQR()}>
              <div className="qr-card">
                <h4>{qrMode === 'search' ? '远程搜索' : '扫码添加影视源'}</h4>
                <div
                  className="qrbox"
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(15,1fr)', gap: 2, width: 180, height: 180 }}
                >
                  {qrUrl ? <img src={qrUrl} alt="二维码" style={{ width: '100%', height: '100%' }} /> : <QRBox />}
                </div>
                <p>
                  用手机幕海 App 扫码{qrMode === 'search' ? '，把搜索词推送到电视' : '，把影视源推送到电视'}
                  <br />
                  等待接收…
                </p>
                <button className="qrclose" data-f onClick={closeQR}>
                  关闭
                </button>
              </div>
            </div>
          )}

          <div
            id="tvToast"
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%,-50%)',
              background: 'rgba(0,0,0,.85)',
              color: '#fff',
              padding: '18px 34px',
              borderRadius: 12,
              fontSize: 18,
              display: toastOn ? 'block' : 'none',
              zIndex: 60,
            }}
          >
            {toastMsg}
          </div>
        </div>
      </div>
    </div>
  );
}
