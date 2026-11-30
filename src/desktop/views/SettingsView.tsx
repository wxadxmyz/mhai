// 桌面端设置页（定版 §11）：左侧分类 + 右侧分栏面板，接真实 AppSettings。
import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { AppSettings, useSettings } from '../../lib/settings';
import { invoke } from '@tauri-apps/api/core';

const CATS: { key: string; label: string; icon: string }[] = [
  { key: 'play', label: '播放', icon: 'i-play' },
  { key: 'look', label: '外观', icon: 'i-star' },
  { key: 'net', label: '网络 / 缓存', icon: 'i-download' },
  { key: 'system', label: '系统与快捷键', icon: 'i-settings' },
  { key: 'about', label: '关于', icon: 'i-tv' },
];

function Switch({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <div className={'d-sw' + (on ? ' on' : '')} onClick={onToggle} role="switch" aria-checked={on}>
      <i />
    </div>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: T[]; onChange: (v: T) => void }) {
  return (
    <div className="d-seg">
      {options.map((o) => (
        <button key={o} className={value === o ? 'on' : ''} onClick={() => onChange(o)}>
          {labelOf(o)}
        </button>
      ))}
    </div>
  );
}

function labelOf(v: string) {
  const map: Record<string, string> = {
    internal: '内置',
    external: '系统',
    system: '系统',
    内置: '内置',
    系统: '系统',
    contain: '默认',
    cover: '铺满',
    stretch: '拉伸',
    默认: '默认',
    铺满: '铺满',
    拉伸: '拉伸',
    standard: '标清',
    high: '高清',
    lossless: '原画',
    标清: '标清',
    高清: '高清',
    原画: '原画',
  };
  return map[v] ?? v;
}

function Row({ label, desc, children }: { label: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="d-set-row">
      <div>
        <div className="d-lbl">{label}</div>
        <div className="d-desc">{desc}</div>
      </div>
      {children}
    </div>
  );
}

export function SettingsView({ onReset }: { onReset: () => void }) {
  const { settings, update } = useSettings();
  const [cat, setCat] = useState('play');
  const [version, setVersion] = useState('1.0.0');
  const [resetArmed, setResetArmed] = useState(false);
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => setVersion('1.0.0'));
  }, []);

  const s = settings;
  const set = (patch: Partial<AppSettings>) => update(patch);

  return (
    <div className="d-set-wrap">
      <div className="d-set-cats">
        {CATS.map((c) => (
          <button
            key={c.key}
            className={cat === c.key ? 'on' : ''}
            onClick={() => {
              setCat(c.key);
              setResetArmed(false);
            }}
          >
            <svg className="d-i">
              <use href={`#${c.icon}`} />
            </svg>
            {c.label}
          </button>
        ))}
      </div>
      <div className="d-set-panel">
        {cat === 'play' && (
          <>
            <h2>播放设置</h2>
            <p className="d-lead">下一集自动连播已默认开启，无需单独设置。</p>
            <Row label="默认播放器" desc="内置播放器适配多数源">
              <Seg
                value={s.defaultPlayer}
                options={['internal', 'external']}
                onChange={(v) => set({ defaultPlayer: v })}
              />
            </Row>
            <Row label="硬件解码" desc="硬解更省电，软解兼容性更好">
              <Switch on={s.hardwareDecode} onToggle={() => set({ hardwareDecode: !s.hardwareDecode })} />
            </Row>
            <Row label="倍速记忆" desc="记住每部影片上次的播放倍速">
              <Switch on={s.playbackRateMemory} onToggle={() => set({ playbackRateMemory: !s.playbackRateMemory })} />
            </Row>
            <Row label="线路自动探测" desc="自动尝试可用播放线路">
              <Switch on={s.autoDetectLine} onToggle={() => set({ autoDetectLine: !s.autoDetectLine })} />
            </Row>
            <Row label="画面缩放" desc="默认保持比例，铺满会裁切边缘">
              <Seg
                value={s.videoScale}
                options={['contain', 'cover', 'stretch']}
                onChange={(v) => set({ videoScale: v })}
              />
            </Row>
            <Row label="默认清晰度" desc="进入播放时优先选择的画质">
              <Seg
                value={s.defaultQuality}
                options={['standard', 'high', 'lossless']}
                onChange={(v) => set({ defaultQuality: v })}
              />
            </Row>
            <Row label="画中画 / 后台播放" desc="切到后台时继续小窗播放">
              <Switch on={s.pipEnabled} onToggle={() => set({ pipEnabled: !s.pipEnabled })} />
            </Row>
            <Row label="本地流式代理" desc="关闭回退旧版过桥链路">
              <Switch
                on={s.useMediaProxy !== false}
                onToggle={() => set({ useMediaProxy: s.useMediaProxy === false })}
              />
            </Row>
            <Row label="链路诊断浮层" desc="播放器左下角显示链路信息">
              <Switch on={s.showMediaProbe} onToggle={() => set({ showMediaProbe: !s.showMediaProbe })} />
            </Row>
          </>
        )}
        {cat === 'look' && (
          <>
            <h2>外观</h2>
            <p className="d-lead">幕海固定紫蓝皮肤，不提供其他皮肤切换。</p>
            <Row label="深色模式" desc="使用深色主题">
              <Switch on={s.darkMode} onToggle={() => set({ darkMode: !s.darkMode })} />
            </Row>
            <Row label="皮肤" desc="紫蓝（默认，固定）">
              <div className="d-seg">
                <button className="on">紫蓝</button>
              </div>
            </Row>
            <Row label="首页壁纸" desc="留空使用默认渐变">
              <input
                className="d-text-input"
                placeholder="https:// 图片地址"
                value={s.wallpaper ?? ''}
                onChange={(e) => set({ wallpaper: e.target.value })}
              />
            </Row>
          </>
        )}
        {cat === 'net' && (
          <>
            <h2>网络 / 缓存</h2>
            <p className="d-lead">管理播放链路与本地缓存。</p>
            <Row label="播放链路走本地代理" desc="关闭后改回全量过桥">
              <Switch
                on={s.useMediaProxy !== false}
                onToggle={() => set({ useMediaProxy: s.useMediaProxy === false })}
              />
            </Row>
            <Row label="播放诊断浮层" desc="排查播放问题时打开">
              <Switch on={s.showMediaProbe} onToggle={() => set({ showMediaProbe: !s.showMediaProbe })} />
            </Row>
            <Row label="清除缓存" desc="清理本地图片与历史缓存">
              <button
                className="d-btn-ghost"
                onClick={() => {
                  invoke('clear_webview_cache').catch(() => {});
                  try {
                    localStorage.removeItem('muhai_home_cache');
                  } catch {
                    /* ignore */
                  }
                }}
              >
                清除
              </button>
            </Row>
          </>
        )}
        {cat === 'system' && (
          <>
            <h2>系统与快捷键</h2>
            <p className="d-lead">幕海 v{version} · Windows 版。</p>
            <Row label="开机自启" desc="系统登录后自动启动">
              <Switch on={false} onToggle={() => invoke('plugin:autostart|enable').catch(() => {})} />
            </Row>
            <Row label="检查更新" desc={`当前版本 v${version}`}>
              <button className="d-btn-primary" onClick={() => invoke('plugin:updater|check').catch(() => {})}>
                检查更新
              </button>
            </Row>
            <div style={{ fontWeight: 600, margin: '1.2rem 0 .6rem' }}>键盘快捷键</div>
            <div className="d-kbd-grid">
              {[
                ['空格', '播放 / 暂停'],
                ['← →', '快退 / 快进'],
                ['↑ ↓', '音量'],
                ['F', '全屏'],
                ['M', '静音'],
                ['N', '下一集'],
                ['P', '上一集'],
                ['Esc', '退出 / 返回'],
              ].map(([k, d]) => (
                <div key={k}>
                  <kbd>{k}</kbd>
                  <span>{d}</span>
                </div>
              ))}
            </div>
            <div style={{ fontWeight: 600, margin: '1.5rem 0 .6rem', color: 'var(--red)' }}>危险操作</div>
            <button
              className={'d-danger-btn' + (resetArmed ? ' d-reset-armed' : '')}
              onClick={() => {
                if (!resetArmed) {
                  setResetArmed(true);
                  return;
                }
                setResetArmed(false);
                onReset();
              }}
            >
              {resetArmed ? '再按一次确认重置' : '重置软件（清除数据）'}
            </button>
          </>
        )}
        {cat === 'about' && (
          <>
            <h2>关于幕海</h2>
            <p className="d-lead">开源本地媒体聚合播放器。</p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1.2rem', flexWrap: 'wrap' }}>
              <svg className="d-about-logo" viewBox="0 0 512 512">
                <use href="#muhai-logo" />
              </svg>
              <div>
                <div style={{ fontSize: '1.6rem', fontWeight: 900 }}>
                  幕海 <span style={{ color: 'var(--accent2)' }}>MuHai</span>
                </div>
                <div style={{ color: 'var(--muted)', fontSize: '.85rem', marginTop: '.3rem' }}>
                  v{version} · Windows 版
                </div>
              </div>
            </div>
            <p className="d-desc" style={{ marginTop: '1.5rem' }}>
              本软件不提供、存储或分发任何内容，所有资源来自用户自行添加的第三方源。
            </p>
          </>
        )}
      </div>
    </div>
  );
}
