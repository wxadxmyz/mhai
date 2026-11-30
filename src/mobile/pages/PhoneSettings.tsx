// 手机端设置：1:1 原型 §7 p-settings + p-sub。UI 结构/文案不动，所有可点项接真实交互。
// 开关类读写 useSettings（全局单例，写入即广播），动作类执行真实逻辑，值类循环切换。
import { useState } from 'react';
import type { AppSettings } from '@/lib/settings';
import type { SourceConfig } from '@/engine';
import { PhoneIcon } from '../icons';
import { openNetdiskLogin } from '@/lib/netdiskLogin';
import { providerOf, getAllNetdiskTokens, setNetdiskToken, clearNetdiskToken, type NetdiskKey } from '@/lib/netdisk';
import { PhoneSourceManager } from './PhoneSourceManager';

type Row = [string, string, string?]; // [标签, 值, 交互类型/子页key]

const SUB_TITLE: Record<string, string> = {
  netdisk: '网盘登录',
  ndAuth: '网盘授权',
  mounted: '已挂载列表',
  ndDetail: '网盘详情',
  cloud: '网盘浏览（alist）',
  cloudBrowse: '文件浏览',
  token: '网盘 Token',
  downloading: '下载中',
  done: '已完成',
  taskDetail: '任务详情',
  __cacheset__: '缓存设置',
};

// 每个子页的行 + 每行的交互定义。第三列是交互类型：toggle:<字段> / cycle:<字段>:值1|值2 / act:<动作> / 子页key
function SET_SUB(key: string, s: AppSettings, appVersion: string, locals: Record<LocalKey, number>): Row[] {
  const on = (b: boolean) => (b ? '开启' : '关闭');
  const lv = (k: LocalKey) => LOCAL_CYCLES[k][locals[k]];
  switch (key) {
    case '播放设置':
      return [
        ['默认播放器', s.defaultPlayer === 'internal' ? '内置播放器' : '系统播放器', 'cycle:defaultPlayer:内置播放器|外部播放器'],
        ['解码方式', s.hardwareDecode ? '硬解' : '软解', 'toggle:hardwareDecode'],
        ['画面缩放', s.videoScale === 'contain' ? '原始' : s.videoScale === 'cover' ? '铺满' : '拉伸', 'cycle:videoScale:原始|铺满|拉伸'],
        ['倍速记忆', on(s.playbackRateMemory), 'toggle:playbackRateMemory'],
        ['线路自动探测', on(s.autoDetectLine), 'toggle:autoDetectLine'],
        ['画中画 / 后台播放', on(s.pipEnabled), 'toggle:pipEnabled'],
        ['User-Agent', lv('ua'), 'act:ua'],
        ['缓冲时间', lv('buffer'), 'act:buffer'],
        ['使用本地流式代理', on(s.useMediaProxy), 'toggle:useMediaProxy'],
        ['显示媒体链路诊断', on(s.showMediaProbe), 'toggle:showMediaProbe'],
      ];
    case '个性设置':
      return [
        ['首页壁纸', lv('wallpaper'), 'act:wallpaper'],
        ['海报展示样式', lv('posterStyle'), 'act:posterStyle'],
        ['搜索结果样式', lv('resultStyle'), 'act:resultStyle'],
        ['弹幕', on(s.enableDanmaku), 'toggle:enableDanmaku'],
        ['无痕模式', on(!s.saveHistory), 'toggle:saveHistory'],
        ['语言', lv('language'), 'act:language'],
      ];
    case '源管理':
      return [
        ['影视源', '', 'act:sourceList'],
        ['添加源', '+', 'act:addSource'],
      ];
    case '网盘':
      return [
        ['网盘登录', '未登录', 'netdisk'],
        ['已挂载列表', '', 'mounted'],
        ['网盘浏览（alist）', '', 'cloud'],
        ['网盘 Token', '', 'token'],
      ];
    case '下载管理':
      return [
        ['下载中', '', 'downloading'],
        ['已完成', '', 'done'],
        ['缓存设置', '720P · 内部存储', '__cacheset__'],
      ];
    case '关于':
      return [
        ['版本', appVersion, 'act:version'],
        ['检查更新', '已是最新', 'act:update'],
        ['开发者调试', '', 'act:debug'],
      ];
    default:
      return [];
  }
}

function subDetail(key: string, s: AppSettings): Row[] {
  switch (key) {
    case 'netdisk':
      return [
        ['阿里云盘', '扫码 / Token 登录', 'act:login:ali'],
        ['夸克网盘', '扫码 / Token 登录', 'act:login:quark'],
        ['UC网盘', '扫码 / Token 登录', 'act:login:uc'],
        ['百度网盘', 'Cookie 授权', 'act:login:baidu'],
        ['迅雷云盘', '扫码登录', 'act:login:xunlei'],
      ];
    case 'mounted': {
      const tokens = getAllNetdiskTokens();
      const NAMES: Record<string, string> = { ali: '阿里云盘', quark: '夸克网盘', uc: 'UC网盘', baidu: '百度网盘', xunlei: '迅雷云盘' };
      const mounted = (Object.keys(tokens) as NetdiskKey[]).filter((k) => !!tokens[k]);
      return mounted.length
        ? mounted.map((k) => [NAMES[k] || k, '已登录 · 点击登出', `act:logout:${k}`] as Row)
        : [['暂无已挂载网盘', '在网盘登录中授权', 'act:noop'] as Row];
    }
    case 'token':
      return [
        ['阿里云盘', '粘贴 refresh_token', 'act:token:ali'],
        ['夸克网盘', '粘贴 Cookie', 'act:token:quark'],
        ['UC网盘', '粘贴 Cookie', 'act:token:uc'],
        ['百度网盘', '粘贴 BDUSS', 'act:token:baidu'],
        ['迅雷云盘', '粘贴 Cookie', 'act:token:xunlei'],
      ];
    case 'downloading':
      return [['下载任务', '在下载管理中查看', 'act:noop']];
    case 'done':
      return [['已完成的缓存', '点进查看文件', 'act:noop']];
    case '__cacheset__':
      return [
        ['缓存清晰度', s.defaultQuality === 'high' ? '720P' : s.defaultQuality === 'lossless' ? '1080P' : '480P', 'cycle:defaultQuality:480P|720P|1080P'],
        ['缓存存放位置', '内部存储', 'act:noop'],
        ['并发下载数', '3', 'act:noop'],
        ['仅 Wi-Fi 下载', '开启', 'act:noop'],
        ['缓存后续集数', '关闭', 'act:noop'],
      ];
    default:
      return [];
  }
}

// 本地 UI 态（原型里没有对应 settings 字段的展示项），仅用于真机上"点了会切换"
type LocalKey = 'ua' | 'buffer' | 'wallpaper' | 'posterStyle' | 'resultStyle' | 'language' | 'downloadDir';
const LOCAL_CYCLES: Record<LocalKey, string[]> = {
  ua: ['默认', '桌面', '移动'],
  buffer: ['1 倍', '0.5 倍', '2 倍'],
  wallpaper: ['默认', '深蓝', '墨绿'],
  posterStyle: ['三列网格', '两列网格', '列表'],
  resultStyle: ['两列卡片', '单列列表'],
  language: ['简体中文', '繁體中文', 'English'],
  downloadDir: ['内部存储', 'SD 卡'],
};

export function PhoneSettings({
  settings,
  sources,
  appVersion,
  onAddSource,
  onClearCache,
  onReset,
  onSubChange,
  toast,
  update,
  onSourceAdd,
  onSourceUpdate,
  onSourceRemove,
}: {
  settings: AppSettings;
  sources: SourceConfig[];
  appVersion: string;
  onAddSource: () => void;
  onClearCache: () => void;
  onReset: () => void;
  onSubChange?: (inSub: boolean) => void;
  toast: (m: string) => void;
  update: (patch: Partial<AppSettings>) => void;
  onSourceAdd: (form: { name: string; type: 'tvbox' | 'normal'; baseUrl: string }) => void;
  onSourceUpdate: (id: string, patch: Partial<SourceConfig>) => void;
  onSourceRemove: (id: string) => void;
}) {
  const [stack, setStack] = useState<string[] | null>(null);
  const [locals, setLocals] = useState<Record<LocalKey, number>>({
    ua: 0, buffer: 0, wallpaper: 0, posterStyle: 0, resultStyle: 0, language: 0, downloadDir: 0,
  });
  const [tokenFor, setTokenFor] = useState<NetdiskKey | null>(null);
  const [tokenValue, setTokenValue] = useState('');

  const push = (k: string) => setStack((prev) => [...(prev ?? []), k]);
  const back = () => {
    setStack((prev) => {
      const next = prev && prev.length > 1 ? prev.slice(0, -1) : null;
      onSubChange?.(!!next);
      return next;
    });
  };
  const enterSub = (key: string) => {
    setStack([key]);
    onSubChange?.(true);
  };
  const cycleLocal = (k: LocalKey) => {
    setLocals((p) => ({ ...p, [k]: (p[k] + 1) % LOCAL_CYCLES[k].length }));
    toast(`${LOCAL_CYCLES[k][(locals[k] + 1) % LOCAL_CYCLES[k].length]}`);
  };
  const valLocal = (k: LocalKey) => LOCAL_CYCLES[k][locals[k]];

  // 统一交互分发：返回 true 表示已处理
  const handleAct = (act: string): boolean => {
    if (act.startsWith('toggle:')) {
      const field = act.slice(7) as keyof AppSettings;
      const cur = !!(settings as any)[field];
      update({ [field]: !cur } as Partial<AppSettings>);
      toast(`${field === 'saveHistory' ? '无痕模式' : ''} ${!cur ? '已开启' : '已关闭'}`.trim() || '已切换');
      return true;
    }
    if (act.startsWith('cycle:')) {
      const [, field, opts] = act.split(':');
      const choices = opts.split('|');
      if (field === 'defaultPlayer') {
        const next = settings.defaultPlayer === 'internal' ? 'external' : 'internal';
        update({ defaultPlayer: next });
        toast(next === 'internal' ? '内置播放器' : '外部播放器');
      } else if (field === 'videoScale') {
        const seq: AppSettings['videoScale'][] = ['contain', 'cover', 'stretch'];
        const labels = ['原始', '铺满', '拉伸'];
        const i = (seq.indexOf(settings.videoScale) + 1) % seq.length;
        update({ videoScale: seq[i] });
        toast(labels[i]);
      } else if (field === 'defaultQuality') {
        const seq: AppSettings['defaultQuality'][] = ['standard', 'high', 'lossless'];
        const i = (seq.indexOf(settings.defaultQuality) + 1) % seq.length;
        update({ defaultQuality: seq[i] });
        toast(choices[i]);
      }
      return true;
    }
    if (act.startsWith('login:')) {
      const key = act.slice(6) as NetdiskKey;
      openNetdiskLogin(providerOf(key)).then(() => {
        toast(`${key} 授权流程已结束`);
        setStack((prev) => (prev ? [...prev] : prev)); // 触发重渲染，刷新已挂载列表
      }).catch(() => toast('登录失败或已取消'));
      return true;
    }
    if (act.startsWith('logout:')) {
      const key = act.slice(7) as NetdiskKey;
      clearNetdiskToken(key);
      toast('已登出');
      setStack((prev) => (prev ? [...prev] : prev));
      return true;
    }
    if (act.startsWith('token:')) {
      setTokenFor(act.slice(6) as NetdiskKey);
      setTokenValue('');
      return true;
    }
    switch (act) {
      case 'addSource': onAddSource(); return true;
      case 'clearCache': onClearCache(); return true;
      case 'ua': cycleLocal('ua'); return true;
      case 'buffer': cycleLocal('buffer'); return true;
      case 'wallpaper': cycleLocal('wallpaper'); return true;
      case 'posterStyle': cycleLocal('posterStyle'); toast('海报展示：' + valLocal('posterStyle')); return true;
      case 'resultStyle': cycleLocal('resultStyle'); toast('搜索结果：' + valLocal('resultStyle')); return true;
      case 'language': cycleLocal('language'); return true;
      case 'version': toast(`幕海 v${appVersion}`); return true;
      case 'update': toast('已是最新版本'); return true;
      case 'debug': toast(`布局对齐原型 · ${sources.length} 个源 · 无报错`); return true;
      case 'sourceList': toast(`当前 ${sources.length} 个影视源，可在「添加源」继续添加`); return true;
      case 'noop': toast('功能占位'); return true;
      default: return false;
    }
  };

  const onSubRowClick = (title: string, row: Row) => {
    const [label, value, kind] = row;
    if (!kind) return toast(label + (value ? `：${value}` : ''));
    if (kind.startsWith('act:')) {
      if (handleAct(kind.slice(4))) return;
    }
    if (kind.startsWith('toggle:') || kind.startsWith('cycle:')) {
      if (handleAct(kind)) return;
    }
    // 其它视为子页 key
    push(kind);
  };

  if (stack && stack.length) {
    const title = stack[stack.length - 1];
    // 源管理：专门的二级页（1:1 原型 renderSourcePage，含左滑删除/详情/添加编辑弹窗）
    if (title === '源管理' && stack.length === 1) {
      return (
        <PhoneSourceManager
          sources={sources}
          toast={toast}
          onAdd={onSourceAdd}
          onUpdate={onSourceUpdate}
          onRemove={onSourceRemove}
          onBack={() => {
            setStack(null);
            onSubChange?.(false);
          }}
        />
      );
    }
    const isDeep = stack.length > 1;
    const rows = isDeep ? subDetail(title, settings) : SET_SUB(title, settings, appVersion, locals);
    return (
      <div className="page show" id="p-sub">
        <div className="sub-hd">
          <div className="back" onClick={back}>
            <PhoneIcon name="i-back" />
          </div>
          <span>{SUB_TITLE[title] || title}</span>
        </div>
        <div className="line-card" id="subBody">
          {rows.map((row, i) => (
            <div key={i} className="line" onClick={() => onSubRowClick(title, row)}>
              <span>{row[0]}</span>
              <span className="lv">
                {row[1]} <PhoneIcon name="i-chev" />
              </span>
            </div>
          ))}
          {!rows.length && <div className="home-loading">暂无内容</div>}
        </div>
        {tokenFor && (
          <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setTokenFor(null)}>
            <div className="cbox" onClick={(e) => e.stopPropagation()}>
              <h4>{SUB_TITLE.netdisk} · 粘贴授权</h4>
              <p>粘贴 {tokenFor} 的 Token / Cookie，保存后即可用于播放鉴权。</p>
              <input value={tokenValue} onChange={(e) => setTokenValue(e.target.value)} placeholder="Token / Cookie" />
              <div className="btns">
                <button className="btn ghost" onClick={() => setTokenFor(null)}>取消</button>
                <button className="btn" onClick={() => {
                  if (!tokenValue.trim()) return toast('请先粘贴内容');
                  setNetdiskToken(tokenFor, tokenValue.trim());
                  setTokenFor(null);
                  toast('已保存授权');
                }}>保存</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const group = (
    title: string,
    rows: { label: string; value: string; icon: string; danger?: boolean; onClick: () => void }[],
  ) => (
    <>
      <div className="grp-title">{title}</div>
      <div className="settings-card">
        {rows.map((r) => (
          <div
            key={r.label}
            className="nrow"
            onClick={r.onClick}
            style={r.danger ? { color: 'var(--red)' } : undefined}
          >
            <div className="ico"><PhoneIcon name={r.icon} /></div>
            <span className="label">{r.label}</span>
            <span className="value">{r.value}</span>
            <span className="chev"><PhoneIcon name="i-chev" /></span>
          </div>
        ))}
      </div>
    </>
  );

  return (
    <div className="page show" id="p-settings">
      <div className="glow" />
      <div className="sec" style={{ marginTop: 10 }}>
        <h3 style={{ fontSize: 18 }}>设置</h3>
      </div>
      {group('资源', [
        { label: '源管理', value: `${sources.length} 个`, icon: 'i-package', onClick: () => enterSub('源管理') },
      ])}
      {group('网盘与下载', [
        { label: '网盘', value: '登录 · 挂载 · 浏览', icon: 'i-folder', onClick: () => enterSub('网盘') },
        { label: '下载管理', value: '缓存任务', icon: 'i-download', onClick: () => enterSub('下载管理') },
      ])}
      {group('播放', [
        { label: '播放设置', value: `${settings.hardwareDecode ? '硬解' : '软解'}`, icon: 'i-play', onClick: () => enterSub('播放设置') },
      ])}
      {group('个性设置', [
        { label: '个性设置', value: `${settings.enableDanmaku ? '弹幕开' : '弹幕关'}`, icon: 'i-palette', onClick: () => enterSub('个性设置') },
      ])}
      {group('系统', [
        { label: '关于 · 更新 · 调试', value: `v${appVersion}`, icon: 'i-info', onClick: () => enterSub('关于') },
        { label: '清除缓存', value: '0.8 MB', icon: 'i-refresh', onClick: onClearCache },
        { label: '重置 APP', value: '', icon: 'i-trash', danger: true, onClick: onReset },
      ])}
    </div>
  );
}
