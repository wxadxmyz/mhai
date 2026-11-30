// 桌面端外壳三件套：标题栏（真实窗口控制）、侧栏导航、顶栏。
// 均为纯 UI，交互通过回调上抛给 DesktopApp。
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '../../lib/tauriBridge';

export type DesktopTab = 'home' | 'live' | 'history' | 'fav' | 'nosrc' | 'settings' | 'search' | 'detail' | 'play';

const navGroups: { label: string; items: { tab: DesktopTab; icon: string; text: string }[] }[] = [
  {
    label: '浏览',
    items: [
      { tab: 'home', icon: 'i-home', text: '首页' },
      { tab: 'live', icon: 'i-tv', text: '直播' },
      { tab: 'history', icon: 'i-clock', text: '观看历史' },
      { tab: 'fav', icon: 'i-star', text: '我的收藏' },
    ],
  },
  {
    label: '管理',
    items: [
      { tab: 'nosrc', icon: 'i-plus', text: '添加影视源' },
      { tab: 'settings', icon: 'i-settings', text: '设置' },
    ],
  },
];

export function TitleBar() {
  // 非 Tauri（浏览器预览）下 getCurrentWindow() 会抛错，用空实现兜底，按钮仅演示
  const win = isTauri()
    ? getCurrentWindow()
    : ({ minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {} } as any);
  return (
    <div className="d-titlebar">
      <svg className="d-logo" viewBox="0 0 512 512">
        <use href="#muhai-logo" />
      </svg>
      <div className="d-tt">
        <b>幕海</b> MuHai · Windows
      </div>
      <div className="d-sp" />
      <button className="d-winbtn" title="最小化" onClick={() => win.minimize().catch(() => {})}>
        <svg viewBox="0 0 24 24">
          <path d="M5 12h14" stroke="currentColor" strokeWidth="2" />
        </svg>
      </button>
      <button className="d-winbtn" title="最大化 / 还原" onClick={() => win.toggleMaximize().catch(() => {})}>
        <svg viewBox="0 0 24 24">
          <rect x="6" y="6" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      </button>
      <button className="d-winbtn d-close" title="关闭" onClick={() => win.close().catch(() => {})}>
        <svg viewBox="0 0 24 24">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" />
        </svg>
      </button>
    </div>
  );
}

export function Sidebar({
  tab,
  sourceCount,
  onNavigate,
}: {
  tab: DesktopTab;
  sourceCount: number;
  onNavigate: (tab: DesktopTab) => void;
}) {
  return (
    <aside className="d-sidebar">
      <div className="d-brand">
        <svg className="d-logo" viewBox="0 0 512 512">
          <use href="#muhai-logo" />
        </svg>
        <div className="d-txt">
          <b>
            幕<i>海</i>
          </b>
          <small>MuHai</small>
        </div>
      </div>
      {navGroups.map((g) => (
        <div key={g.label}>
          <div className="d-navlabel">{g.label}</div>
          {g.items.map((it) => (
            <button
              key={it.tab}
              className={'d-navitem' + (tab === it.tab ? ' on' : '')}
              onClick={() => onNavigate(it.tab)}
            >
              <svg className="d-i">
                <use href={`#${it.icon}`} />
              </svg>
              <span>{it.text}</span>
            </button>
          ))}
        </div>
      ))}
      <div className="d-foot">
        <div className="d-srcstat">
          <span className="d-dot" />
          <span>
            {sourceCount} 个源 · {sourceCount > 0 ? '已连接' : '未添加'}
          </span>
        </div>
      </div>
    </aside>
  );
}

const CRUMBS: Record<DesktopTab, [string, string]> = {
  home: ['首页', '发现好内容'],
  search: ['搜索', '找到你想看的'],
  detail: ['影片详情', '选集与播放'],
  play: ['正在播放', '沉浸观影'],
  live: ['直播', '实时频道'],
  history: ['观看历史', '继续观看'],
  fav: ['我的收藏', '喜欢的都在这里'],
  nosrc: ['添加影视源', '开始配置内容源'],
  settings: ['设置', '个性化你的幕海'],
};

export function TopBar({
  tab,
  onSearch,
  onDownloads,
  onSettings,
}: {
  tab: DesktopTab;
  onSearch: () => void;
  onDownloads: () => void;
  onSettings: () => void;
}) {
  const crumb = CRUMBS[tab] || [tab, ''];
  const hideSearch = tab === 'search'; // 定版：搜索页有自己的大搜索框，隐藏顶栏搜索框避免重复
  return (
    <div className="d-topbar">
      <div className="d-crumb">
        {crumb[0]} <small>{crumb[1]}</small>
      </div>
      <div
        className="d-searchbar"
        onClick={onSearch}
        style={{ visibility: hideSearch ? 'hidden' : 'visible' }}
        role="button"
      >
        <svg className="d-i">
          <use href="#i-search" />
        </svg>
        <input placeholder="搜索电影 / 剧集 / 演员…" readOnly />
      </div>
      <button className="d-iconbtn" title="下载" onClick={onDownloads}>
        <svg className="d-i">
          <use href="#i-download" />
        </svg>
        <i className="d-dot" />
      </button>
      <button className="d-iconbtn" title="设置" onClick={onSettings}>
        <svg className="d-i">
          <use href="#i-settings" />
        </svg>
      </button>
    </div>
  );
}
