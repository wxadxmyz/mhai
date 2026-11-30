// TV 历史/收藏/设置：1:1 原型 §9。真 library + 设置项 + 添加源双输入框 + 重置二次确认。
import { useState } from 'react';
import type { MediaItem, SourceConfig } from '@/engine';
import type { AppSettings } from '@/lib/settings';
import { UniCard } from '../common';

export function TVLibrary({
  kind,
  items,
  onOpenItem,
  onRemove,
  toast,
}: {
  kind: 'hist' | 'fav';
  items: MediaItem[];
  onOpenItem: (it: MediaItem) => void;
  onRemove: (it: MediaItem) => void;
  toast: (m: string) => void;
}) {
  const [delMode, setDelMode] = useState(false);
  return (
    <div className="page show" id={kind === 'hist' ? 'p-history' : 'p-fav'}>
      <div className="ph">
        <h2>{kind === 'hist' ? '观看历史' : '影视收藏'}</h2>
        <div className="del-box">
          <div
            className={`dbtn${delMode ? ' act' : ''}`}
            data-f
            id={kind === 'hist' ? 'delBtnHist' : 'delBtnFav'}
            onClick={() => setDelMode(!delMode)}
          >
            {delMode ? '完成' : kind === 'hist' ? '删除记录' : '删除收藏'}
          </div>
        </div>
      </div>
      <div className="list-scroll uni-grid" id={kind === 'hist' ? 'histList' : 'favList'} style={{ top: 74 }}>
        {items.map((it, i) => (
          <UniCard
            key={`${it.sourceId}:${it.id}:${i}`}
            item={it}
            index={i}
            showProgress={kind === 'hist'}
            onClick={() => (delMode ? (onRemove(it), toast('已删除')) : onOpenItem(it))}
          />
        ))}
        {!items.length && (
          <div className="hist-empty" style={{ gridColumn: '1/-1' }}>
            {kind === 'hist' ? '暂无观看历史' : '暂无影视收藏'}
          </div>
        )}
      </div>
    </div>
  );
}

const SET_ITEMS = [
  { key: 'play', label: '播放设置' },
  { key: 'source', label: '添加源' },
  { key: 'sourcelist', label: '源管理' },
  { key: 'about', label: '关于' },
  { key: 'reset', label: '重置软件' },
];

export function TVSettings({
  settings,
  update,
  sources,
  appVersion,
  onAddSource,
  onRemoveSource,
  onReset,
  toast,
}: {
  settings: AppSettings;
  update: (patch: Partial<AppSettings>) => void;
  sources: SourceConfig[];
  appVersion: string;
  onAddSource: (name: string, url: string) => void;
  onRemoveSource: (id: string) => void;
  onReset: () => void;
  toast: (m: string) => void;
}) {
  const [curSet, setCurSet] = useState(0);
  const [resetArmed, setResetArmed] = useState(false);
  const [srcName, setSrcName] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const key = SET_ITEMS[curSet].key;

  const sw = (label: string, desc: string, field: keyof AppSettings) => (
    <div className="pcfg-row">
      <div>
        <div className="rl">{label}</div>
        <div className="rd">{desc}</div>
      </div>
      <span
        className={`sw${settings[field] ? ' on' : ''}`}
        data-f
        data-pcfg={String(field)}
        onClick={() => {
          update({ [field]: !settings[field] } as any);
          toast((settings[field] ? '已关闭 ' : '已开启 ') + label);
        }}
      >
        <i />
      </span>
    </div>
  );
  const seg = <T extends string>(label: string, desc: string, field: keyof AppSettings, opts: [T, string][]) => (
    <div className="pcfg-row">
      <div>
        <div className="rl">{label}</div>
        <div className="rd">{desc}</div>
      </div>
      <div className="segsel" data-f data-pcfg={String(field)}>
        {opts.map(([v, t]) => (
          <span
            key={v}
            className={`ss${settings[field] === v ? ' on' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              update({ [field]: v } as any);
              toast(t + ' 已设置');
            }}
          >
            {t}
          </span>
        ))}
      </div>
    </div>
  );

  const content = () => {
    if (key === 'play') {
      return (
        <>
          <h3>播放设置</h3>
          <div className="pcfg-note">下一集自动连播已默认开启，无需单独设置。</div>
          {seg('默认播放器', '内置播放器已适配多数影视源', 'defaultPlayer', [
            ['internal', '内置'],
            ['external', '系统'],
          ])}
          {sw('硬件解码', '硬解更省电，软解兼容性更好', 'hardwareDecode')}
          {sw('倍速记忆', '记住每部影片上次使用的播放倍速', 'playbackRateMemory')}
          {sw('线路自动探测', '打开时自动尝试可用播放线路', 'autoDetectLine')}
          {seg('画面缩放', '默认保持比例，铺满会裁切边缘', 'videoScale', [
            ['contain', '默认'],
            ['cover', '铺满'],
            ['stretch', '拉伸'],
          ])}
          {seg('默认清晰度', '进入播放时优先选择的画质', 'defaultQuality', [
            ['standard', '标清'],
            ['high', '高清'],
            ['lossless', '原画'],
          ])}
          {sw('画中画 / 后台播放', '切到后台时继续小窗播放', 'pipEnabled')}
          {sw('本地流式代理', '关闭则回退到旧版全量过桥，部分源更稳', 'useMediaProxy')}
          {sw('链路诊断浮层', '播放器左下角显示链路信息，便于排查', 'showMediaProbe')}
        </>
      );
    }
    if (key === 'source') {
      return (
        <>
          <h3>添加源</h3>
          <div className="src-add-wrap">
            <div className="src-add-qr">
              <div className="qrbox" />
              <div className="qr-sub">
                手机扫码，把影视源推送到电视
                <br />
                或在右侧手动填写
              </div>
            </div>
            <div className="src-add-form">
              <div className="fld">
                <label>源名称</label>
                <input
                  className="tvin"
                  data-f
                  id="setSrcName"
                  value={srcName}
                  onChange={(e) => setSrcName(e.target.value)}
                  placeholder="如：热播线路 · 多线"
                />
              </div>
              <div className="fld">
                <label>接口地址</label>
                <input
                  className="tvin"
                  data-f
                  id="setSrcUrl"
                  value={srcUrl}
                  onChange={(e) => setSrcUrl(e.target.value)}
                  placeholder="https://api.example.com/"
                />
              </div>
              <button
                className="set-cta"
                data-f
                onClick={() => {
                  if (!srcName.trim() || !srcUrl.trim()) return toast('请填写源名称和接口地址');
                  onAddSource(srcName.trim(), srcUrl.trim());
                  setSrcName('');
                  setSrcUrl('');
                }}
              >
                保存添加
              </button>
            </div>
          </div>
        </>
      );
    }
    if (key === 'sourcelist') {
      return (
        <>
          <h3>源管理</h3>
          {sources.length ? (
            sources.map((s, i) => (
              <div className="set-row" key={s.id} id={`srcRow${i}`}>
                {s.name}{' '}
                <button className="set-del" data-f onClick={() => onRemoveSource(s.id)}>
                  删除
                </button>
              </div>
            ))
          ) : (
            <div className="about-card">暂无影视源</div>
          )}
        </>
      );
    }
    if (key === 'about') {
      return (
        <>
          <h3>关于</h3>
          <div className="about-card">
            幕海 MUHAI TV v{appVersion}
            <br />
            开源本地媒体聚合播放器
            <br />
            不提供、存储或分发任何内容。
          </div>
        </>
      );
    }
    return (
      <>
        <h3>重置软件</h3>
        <div className="about-card" style={{ color: '#ff9aa8' }}>
          将清除所有源、观看记录与缓存数据，且不可恢复。
        </div>
        <button
          className={`reset-btn${resetArmed ? ' confirm' : ''}`}
          data-f
          id="resetBtn"
          onClick={() => {
            if (!resetArmed) {
              setResetArmed(true);
              toast('再按一次以确认清除全部数据');
            } else {
              setResetArmed(false);
              onReset();
            }
          }}
        >
          {resetArmed ? '再按一次确认重置' : '重置软件 · 清除数据'}
        </button>
      </>
    );
  };

  return (
    <div className="page show" id="p-settings">
      <div className="ph">
        <h2>设置</h2>
      </div>
      <div className="set-wrap">
        <div className="set-menu" id="setMenu">
          {SET_ITEMS.map((s, i) => (
            <div
              key={s.key}
              className={`mi${i === curSet ? ' on' : ''}${s.key === 'reset' ? ' danger' : ''}`}
              data-f
              onClick={() => {
                setCurSet(i);
                setResetArmed(false);
              }}
            >
              {s.label}
            </div>
          ))}
        </div>
        <div className="set-content" id="setContent">
          {content()}
        </div>
      </div>
    </div>
  );
}
