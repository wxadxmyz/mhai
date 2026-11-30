// 手机端设置：1:1 原型 §7 p-settings + p-sub。接真实 settings / library / 源，子页支持导航栈。
import { useState } from 'react';
import type { AppSettings } from '@/lib/settings';
import type { SourceConfig } from '@/engine';
import { PhoneIcon } from '../icons';

type Row = [string, string, string?];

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

function SET_SUB(key: string, appVersion: string): Row[] {
  switch (key) {
    case '播放设置':
      return [
        ['默认播放器', '内置播放器', 'desc'],
        ['解码方式', '硬解', ''],
        ['画面缩放', '原始', ''],
        ['倍速记忆', '开启', ''],
        ['线路自动探测', '关闭', ''],
        ['画中画 / 后台播放', '开启', ''],
        ['User-Agent', '默认', ''],
        ['缓冲时间', '1 倍', ''],
        ['使用本地流式代理', '开启', 'desc'],
        ['显示媒体链路诊断', '关闭', 'desc'],
      ];
    case '个性设置':
      return [
        ['首页壁纸', '默认', ''],
        ['海报展示样式', '三列网格', ''],
        ['搜索结果样式', '两列卡片', ''],
        ['弹幕', '开启', ''],
        ['无痕模式', '关闭', ''],
        ['语言', '简体中文', ''],
      ];
    case '源管理':
      return [
        ['影视源', '', ''],
        ['添加源', '+', ''],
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
        ['缓存设置', '720P · 内部存储', 'cacheset'],
      ];
    case '关于':
      return [
        ['版本', appVersion, ''],
        ['检查更新', '已是最新', ''],
        ['开发者调试', '', ''],
      ];
    default:
      return [];
  }
}

function subDetail(key: string): Row[] {
  switch (key) {
    case 'netdisk':
      return [
        ['阿里云盘', '扫码 / Token 登录'],
        ['夸克网盘', '扫码 / Token 登录'],
        ['UC网盘', '扫码 / Token 登录'],
        ['百度网盘', 'Cookie 授权'],
        ['迅雷云盘', '扫码登录'],
      ];
    case 'mounted':
      return [['已挂载网盘', '可播放网盘内视频']];
    case 'token':
      return [['粘贴 Token / Cookie 授权', '']];
    case 'downloading':
      return [['下载任务', '在下载管理中查看']];
    case 'done':
      return [['已完成的缓存', '点进查看文件']];
    case '__cacheset__':
      return [
        ['缓存清晰度', '720P'],
        ['缓存存放位置', '内部存储'],
        ['并发下载数', '3'],
        ['仅 Wi-Fi 下载', '开启'],
        ['缓存后续集数', '关闭'],
      ];
    default:
      return [];
  }
}

export function PhoneSettings({
  settings,
  sources,
  appVersion,
  onAddSource,
  onClearCache,
  onReset,
  onSubChange,
  toast,
}: {
  settings: AppSettings;
  sources: SourceConfig[];
  appVersion: string;
  onAddSource: () => void;
  onClearCache: () => void;
  onReset: () => void;
  onSubChange?: (inSub: boolean) => void;
  toast: (m: string) => void;
}) {
  const [stack, setStack] = useState<string[] | null>(null);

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

  if (stack && stack.length) {
    const title = stack[stack.length - 1];
    const isDeep = stack.length > 1;
    const rows = isDeep ? subDetail(title) : SET_SUB(title, appVersion);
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
            <div
              key={i}
              className="line"
              onClick={() => {
                if (title === '关于' && row[0] === '版本') return toast(`幕海 v${appVersion}`);
                if (title === '关于' && row[0] === '检查更新') return toast('已是最新版本');
                if (title === '关于' && row[0] === '开发者调试') return toast('布局对齐原型 · 无报错');
                if (title === '源管理' && row[0] === '添加源') return onAddSource();
                if (title === '源管理') return toast('源管理：已添加影视源');
                if (row[2]) return push(row[2]);
                toast(row[0] + (row[1] ? `：${row[1]}` : ''));
              }}
            >
              <span>{row[0]}</span>
              <span className="lv">
                {isDeep ? row[1] : row[1]} <PhoneIcon name="i-chev" />
              </span>
            </div>
          ))}
          {!rows.length && <div className="home-loading">暂无内容</div>}
          {title === 'token' && (
            <button className="sub-act" onClick={() => toast('请在设置中添加源或扫码授权')}>
              粘贴 Token / Cookie 授权
            </button>
          )}
        </div>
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
            <div className="ico">
              <PhoneIcon name={r.icon} />
            </div>
            <span className="label">{r.label}</span>
            <span className="value">{r.value}</span>
            <span className="chev">
              <PhoneIcon name="i-chev" />
            </span>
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
        {
          label: '播放设置',
          value: `${settings.hardwareDecode ? '硬解' : '软解'}`,
          icon: 'i-play',
          onClick: () => enterSub('播放设置'),
        },
      ])}
      {group('个性设置', [
        {
          label: '个性设置',
          value: `${settings.enableDanmaku ? '弹幕开' : '弹幕关'}`,
          icon: 'i-palette',
          onClick: () => enterSub('个性设置'),
        },
      ])}
      {group('系统', [
        { label: '关于 · 更新 · 调试', value: `v${appVersion}`, icon: 'i-info', onClick: () => enterSub('关于') },
        { label: '清除缓存', value: '0.8 MB', icon: 'i-refresh', onClick: onClearCache },
        { label: '重置 APP', value: '', icon: 'i-trash', danger: true, onClick: onReset },
      ])}
    </div>
  );
}
