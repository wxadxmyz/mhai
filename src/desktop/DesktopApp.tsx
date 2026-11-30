// 幕海 · Windows 桌面端总装配（定版 §11）。
// 固定 1440×900 窗口 + transform 等比缩放（含竖屏/滚轮/拖拽），紫蓝皮肤，侧栏导航 + 顶栏。
// 全部界面接真实能力（store / engine / library / settings），不内置任何源、无假数据。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSource, findSourceConfig, MediaItem } from '@/engine';
import { useSources } from '@/lib/store';
import { useLibrary } from '@/lib/library';
import { useSettings } from '@/lib/settings';
import { toast } from '@/lib/toast';
import { invoke } from '@tauri-apps/api/core';
import { DesktopIconSymbols } from '@/desktop/icons';
import { TitleBar, Sidebar, TopBar, type DesktopTab } from '@/desktop/components/Chrome';
import { HomeView } from '@/desktop/views/HomeView';
import { SearchView } from '@/desktop/views/SearchView';
import { DetailView } from '@/desktop/views/DetailView';
import { PlayView } from '@/desktop/views/PlayView';
import { LiveView } from '@/desktop/views/LiveView';
import { LibraryView, type LibraryEntry } from '@/desktop/views/LibraryView';
import { SettingsView } from '@/desktop/views/SettingsView';
import { NoSourceView } from '@/desktop/views/NoSourceView';
import { Disclaimer } from '@/shared/components/Disclaimer';
import '@/desktop/desktop.css';

const WIN_W = 1460;
const WIN_H = 920;

export function DesktopApp() {
  const store = useSources('video');
  const library = useLibrary('video');
  const { settings } = useSettings();

  const [tab, setTab] = useState<DesktopTab>('home');
  const [detail, setDetail] = useState<MediaItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState<string | undefined>(undefined);
  const [modal, setModal] = useState<null | 'addsource' | 'downloads'>(null);
  const [srcName, setSrcName] = useState('');
  const [srcUrl, setSrcUrl] = useState('');

  // ---- 固定窗口等比缩放 ----
  const canvasRef = useRef<HTMLDivElement>(null);
  const winRef = useRef<HTMLDivElement>(null);
  const scale = useRef(1);
  const tx = useRef(0);
  const ty = useRef(0);
  const apply = useCallback(() => {
    if (winRef.current) {
      winRef.current.style.transform = `translate(${tx.current}px,${ty.current}px) scale(${scale.current})`;
    }
  }, []);
  const fit = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    scale.current = Math.max(0.05, Math.min((r.width - 28) / WIN_W, (r.height - 28) / WIN_H));
    tx.current = 0;
    ty.current = 0;
    apply();
  }, [apply]);

  useEffect(() => {
    // 桌面端 rem 基准固定 13px（对齐定版原型），卸载恢复
    const prev = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = '13px';
    fit();
    const onResize = () => fit();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      document.documentElement.style.fontSize = prev;
    };
  }, [fit]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const old = scale.current;
      scale.current = Math.max(0.05, Math.min(2.2, scale.current * (e.deltaY < 0 ? 1.08 : 0.92)));
      const r = c.getBoundingClientRect();
      const mx = e.clientX - r.left - r.width / 2;
      const my = e.clientY - r.top - r.height / 2;
      tx.current = mx - (mx - tx.current) * (scale.current / old);
      ty.current = my - (my - ty.current) * (scale.current / old);
      apply();
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    let drag = false;
    let sx = 0;
    let sy = 0;
    let bx = 0;
    let by = 0;
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('.d-win')) return; // 窗口内交给按钮正常处理
      drag = true;
      sx = e.clientX;
      sy = e.clientY;
      bx = tx.current;
      by = ty.current;
      c.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      tx.current = bx + (e.clientX - sx);
      ty.current = by + (e.clientY - sy);
      apply();
    };
    const up = () => {
      drag = false;
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    return () => {
      c.removeEventListener('wheel', onWheel);
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up);
    };
  }, [apply]);

  // ---- 导航 ----
  const navigate = (t: DesktopTab) => {
    if ((t === 'home' || t === 'search' || t === 'detail' || t === 'play') && !store.sources.length) {
      if (t !== 'search') {
        setTab('nosrc');
        return;
      }
    }
    setTab(t);
    if (t === 'search') setSearchQuery(undefined);
    const content = document.getElementById('d-content');
    if (content) content.scrollTop = 0;
  };

  const openDetail = async (item: MediaItem) => {
    setDetail(item);
    setEpisodeIndex(0);
    setDetailLoading(true);
    setTab('detail');
    try {
      const cfg = findSourceConfig(store.sources, item.sourceId);
      if (cfg && item.episodes === undefined) {
        const src = createSource(cfg);
        if (src.getDetail) {
          const d = await src.getDetail(item.id);
          if (d) setDetail(d);
        }
      }
    } catch {
      /* 详情解析失败仍显示列表信息 */
    } finally {
      setDetailLoading(false);
    }
  };

  const playEpisode = (i: number) => {
    setEpisodeIndex(i);
    setTab('play');
    if (detail) library.addHistory(detail);
  };

  const toggleFav = (item: MediaItem) => {
    library.toggleFavorite(item);
    toast(library.isFavorite(item) ? '已取消收藏' : '已加入收藏');
  };

  const deleteHistory = (item: MediaItem) => {
    library.removeFromHistory(item);
    toast('已删除');
  };

  // ---- 历史/收藏进度条目 ----
  const historyEntries: LibraryEntry[] = useMemo(
    () =>
      library.lib.history.map((item) => {
        const p = library.getTitleProgress(item.title) ?? library.lib.watchProgress[`${item.sourceId}:${item.id}`];
        const ep = library.lib.resumeEp[`${item.sourceId}:${item.id}`];
        const sec = typeof p === 'number' ? p : 0;
        return {
          item,
          progress: sec > 0 ? Math.min(100, Math.round((sec % 600) / 6)) : 0,
          resumeText: ep != null ? `观看至 第${ep + 1}集` : '继续观看',
        };
      }),
    [library],
  );
  const favEntries: LibraryEntry[] = useMemo(() => library.lib.favorites.map((item) => ({ item })), [library]);

  // ---- 添加源 / 推送 ----
  const saveSource = () => {
    const n = srcName.trim();
    const u = srcUrl.trim();
    if (!n || !u) {
      toast('请填写源名称和接口地址');
      return;
    }
    store.add({ name: n, type: 'tvbox', baseUrl: u });
    toast(`已添加影视源：${n}`);
    setSrcName('');
    setSrcUrl('');
    setModal(null);
    navigate('home');
  };

  const onPushPayload = (payload: string) => {
    let content = payload.trim();
    try {
      const w = JSON.parse(payload);
      if (w && !Array.isArray(w) && typeof w.text === 'string') content = w.text.trim();
    } catch {
      /* 纯内容 */
    }
    const r = store.importSources(content.startsWith('[') ? content : `[${content}]`);
    toast(r.added ? `已推送 ${r.added} 个源` : '推送内容未识别为源');
    if (r.added) navigate('home');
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
    navigate('nosrc');
  };

  const hasSources = store.sources.length > 0;

  return (
    <div className="muhai-desktop">
      <DesktopIconSymbols />
      <div className="d-viewer">
        <div className="d-canvas" ref={canvasRef}>
          <div className="d-win" ref={winRef}>
            <div
              className="d-app"
              style={{
                ['--accent' as any]: settings.themeColor || '#7c6cff',
                ['--accent2' as any]: settings.themeColor || '#5a8dff',
              }}
            >
              <TitleBar />
              <div className="d-shell">
                <Sidebar tab={tab} sourceCount={store.sources.length} onNavigate={navigate} />
                <div className="d-main">
                  <div className="d-topbar-wrap">
                    <TopBar
                      tab={tab}
                      onSearch={() => navigate('search')}
                      onDownloads={() => setModal('downloads')}
                      onSettings={() => navigate('settings')}
                    />
                  </div>
                  <div className="d-content" id="d-content">
                    {tab === 'home' && hasSources && (
                      <HomeView sources={store.sources} onOpenDetail={openDetail} onSearch={() => navigate('search')} />
                    )}
                    {tab === 'home' && !hasSources && (
                      <NoSourceView onManualAdd={() => setModal('addsource')} onPushPayload={onPushPayload} />
                    )}
                    {tab === 'nosrc' && (
                      <NoSourceView onManualAdd={() => setModal('addsource')} onPushPayload={onPushPayload} />
                    )}
                    {tab === 'search' && (
                      <SearchView
                        sources={store.sources}
                        history={library.lib.searchHistory}
                        initialQuery={searchQuery}
                        onAddSearch={library.addSearch}
                        onClearHistory={library.clearSearch}
                        onOpenDetail={openDetail}
                      />
                    )}
                    {tab === 'detail' && detail && (
                      <DetailView
                        detail={detail}
                        isFav={library.isFavorite(detail)}
                        onToggleFav={toggleFav}
                        onPlay={playEpisode}
                      />
                    )}
                    {tab === 'detail' && !detail && (
                      <div className="d-empty">正在加载详情…{detailLoading ? '' : '（未选择影片）'}</div>
                    )}
                    {tab === 'play' && detail && (
                      <PlayView
                        detail={detail}
                        sources={store.sources}
                        episodeIndex={episodeIndex}
                        onSelectEpisode={playEpisode}
                        onBackDetail={() => navigate('detail')}
                      />
                    )}
                    {tab === 'live' && <LiveView sources={store.sources} />}
                    {tab === 'history' && (
                      <>
                        <div className="d-sec-head">
                          <span className="d-bar" />
                          <h2>观看历史</h2>
                          <span className="d-more">{historyEntries.length} 条记录</span>
                        </div>
                        <LibraryView
                          entries={historyEntries}
                          isFav={false}
                          onOpen={openDetail}
                          onDelete={deleteHistory}
                        />
                      </>
                    )}
                    {tab === 'fav' && (
                      <>
                        <div className="d-sec-head">
                          <span className="d-bar" />
                          <h2>我的收藏</h2>
                          <span className="d-more">{favEntries.length} 部影片</span>
                        </div>
                        <LibraryView entries={favEntries} isFav onOpen={openDetail} onDelete={toggleFav} />
                      </>
                    )}
                    {tab === 'settings' && <SettingsView onReset={doReset} />}
                  </div>
                </div>
              </div>

              {/* 添加源 / 下载弹窗 */}
              {modal && (
                <div className="d-mask d-show" onClick={(e) => e.target === e.currentTarget && setModal(null)}>
                  <div className="d-modal" onClick={(e) => e.stopPropagation()}>
                    {modal === 'addsource' && (
                      <>
                        <h3>添加影视源</h3>
                        <p>手动填写源信息，或用手机扫码推送（见「添加影视源」页二维码）。</p>
                        <input
                          value={srcName}
                          onChange={(e) => setSrcName(e.target.value)}
                          placeholder="源名称，如：热播线路"
                        />
                        <input
                          value={srcUrl}
                          onChange={(e) => setSrcUrl(e.target.value)}
                          placeholder="接口地址 https://…"
                        />
                        <div className="d-btns">
                          <button className="d-btn-cancel" onClick={() => setModal(null)}>
                            取消
                          </button>
                          <button className="d-btn-ok" onClick={saveSource}>
                            保存
                          </button>
                        </div>
                      </>
                    )}
                    {modal === 'downloads' && (
                      <>
                        <h3>下载管理</h3>
                        <div className="d-dl-empty">
                          <svg className="d-i">
                            <use href="#i-download" />
                          </svg>
                          <p>
                            暂无下载任务
                            <br />
                            <span>在影片详情或播放页点「缓存 / 下载」后出现在这里</span>
                          </p>
                        </div>
                        <div className="d-btns">
                          <button className="d-btn-cancel" onClick={() => setModal(null)}>
                            关闭
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <Disclaimer onAccept={() => {}} />
    </div>
  );
}
