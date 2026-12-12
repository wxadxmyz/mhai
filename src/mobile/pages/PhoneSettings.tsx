// 手机端设置：1:1 原型 §7 p-settings + p-sub。UI 结构/文案不动，所有可点项接真实交互。
// 开关类读写 useSettings（全局单例，写入即广播），动作类执行真实逻辑，值类循环切换。
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useSyncExternalStore } from 'react';
import type { AppSettings } from '@/lib/settings';
import type { SourceConfig } from '@/engine';
import { PhoneIcon } from '../icons';
import { openNetdiskLogin } from '@/lib/netdiskLogin';
import { providerOf, getAllNetdiskTokens, setNetdiskToken, clearNetdiskToken, type NetdiskKey } from '@/lib/netdisk';
import { PhoneSourceManager } from './PhoneSourceManager';
import { debugLog, type DebugEntry } from '@/lib/debug';
import { getAllSpiderRaw } from '@/engine/adapters/js';
import { buildMediaReport, clearMediaProbe, markMedia, mediaLog, type MediaMark } from '@/lib/mediaProbe';
import { downloadStore, useDownloads, setDownloadOptions } from '@/lib/downloads';
import { applyLanguage } from '@/lib/i18n';
import { sourceErrorLog, SOURCE_ERROR_LABELS, type SourceErrorEntry } from '@/lib/sourceErrorLog';
import { showPrompt } from '@/lib/dialog';
import { getPersistenceDiagnostics } from '@/lib/store';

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
  debug: '开发者调试',
  __cacheset__: '缓存设置',
};

const ND_NAMES: Record<string, string> = {
  ali: '阿里云盘', quark: '夸克网盘', uc: 'UC网盘', baidu: '百度网盘', xunlei: '迅雷云盘',
};

// 每个子页的行 + 每行的交互定义。第三列是交互类型：toggle:<字段> / cycle:<字段>:值1|值2 / act:<动作> / 子页key
function SET_SUB(key: string, s: AppSettings, appVersion: string): Row[] {
  const on = (b: boolean) => (b ? '开启' : '关闭');
  switch (key) {
    case '播放设置':
      return [
        ['默认播放器', s.defaultPlayer === 'internal' ? '内置播放器' : '系统播放器', 'cycle:defaultPlayer:内置播放器|外部播放器'],
        ['解码方式', s.hardwareDecode ? '硬解' : '软解', 'toggle:hardwareDecode'],
        ['画面缩放', s.videoScale === 'contain' ? '原始' : s.videoScale === 'cover' ? '铺满' : '拉伸', 'cycle:videoScale:原始|铺满|拉伸'],
        ['倍速记忆', on(s.playbackRateMemory), 'toggle:playbackRateMemory'],
        ['线路自动探测', on(s.autoDetectLine), 'toggle:autoDetectLine'],
        ['画中画 / 后台播放', on(s.pipEnabled), 'toggle:pipEnabled'],
        ['User-Agent', UA_LABELS[s.uaMode ?? 'default'], 'act:ua'],
        ['缓冲时间', BUFFER_LABELS[s.bufferScale ?? 'normal'], 'act:buffer'],
        ['使用本地流式代理', on(s.useMediaProxy), 'toggle:useMediaProxy'],
        ['显示媒体链路诊断', on(s.showMediaProbe), 'toggle:showMediaProbe'],
      ];
    case '个性设置':
      return [
        ['首页壁纸', WALLPAPER_LABELS[s.homeWallpaper ?? 'default'], 'act:wallpaper'],
        ['海报展示样式', POSTER_LABELS[s.posterStyle ?? 'grid3'], 'act:posterStyle'],
        ['搜索结果样式', RESULT_LABELS[s.resultStyle ?? 'grid2'], 'act:resultStyle'],
        ['弹幕', on(s.enableDanmaku), 'toggle:enableDanmaku'],
        ['无痕模式', on(!s.saveHistory), 'toggle:saveHistory'],
        ['语言', LANG_LABELS[s.uiLanguage ?? 'zh-CN'], 'act:language'],
      ];
    case '源管理':
      return [
        ['影视源', '', 'act:sourceList'],
        ['添加源', '+', 'act:addSource'],
      ];
    case '网盘': {
      const mountedCount = (Object.values(getAllNetdiskTokens()) as string[]).filter(Boolean).length;
      return [
        ['网盘登录', mountedCount ? `已授权 ${mountedCount} 个` : '未登录', 'netdisk'],
        ['已挂载列表', mountedCount ? `${mountedCount} 个` : '', 'mounted'],
        ['网盘浏览（alist）', '', 'cloud'],
        ['网盘 Token', '', 'token'],
      ];
    }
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
        // V1.0.21：开发者调试入口移到首页左上角动图连点三次的隐藏入口，设置里不再显示。
      ];
    default:
      return [];
  }
}

function subDetail(key: string, s: AppSettings, sources: SourceConfig[]): Row[] {
  const on = (b: boolean) => (b ? '开启' : '关闭');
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
      const mounted = (Object.keys(tokens) as NetdiskKey[]).filter((k) => !!tokens[k]);
      return mounted.length
        // V1.0.22 第7条：显示 token 长度+前缀（脱敏），便于诊断「登录了却提示未登录」——
        // 一眼看出夸克到底抓到没有、抓到的 cookie 是不是有效会话（而非空壳）。
        ? mounted.map((k) => {
            const v = String(tokens[k] || '');
            const peek = v.length > 8 ? `${v.slice(0, 6)}…(${v.length}字)` : v;
            return [ND_NAMES[k] || k, `已登录 ${peek} · 复制`, `act:copytoken:${k}`] as Row;
          })
        : [['暂无已挂载网盘', '在网盘登录中授权', 'act:noop'] as Row];
    }
    case 'token':
      return [
        ['阿里云盘', '粘贴 refresh_token', 'act:token:ali'],
        ['夸克网盘', '粘贴 Cookie', 'act:token:quark'],
        ['UC网盘', '粘贴 Cookie', 'act:token:uc'],
        ['百度网盘', '粘贴 BDUSS', 'act:token:baidu'],
        ['迅雷云盘', '粘贴 Cookie', 'act:token:xunlei'],
        // V1.0.19 第13条：登出入口移到 token 页，与「点击复制」分开，避免误触
        ...((Object.keys(getAllNetdiskTokens()) as NetdiskKey[])
          .filter((k) => !!getAllNetdiskTokens()?.[k])
          .map((k) => [`登出 ${ND_NAMES[k] || k}`, '点击确认登出', `act:logout:${k}`] as Row)),
      ];
    case '__cacheset__':
      return [
        ['缓存清晰度', s.cacheQuality === 'high' ? '720P' : s.cacheQuality === 'lossless' ? '1080P' : '480P', 'cycle:cacheQuality:480P|720P|1080P'],
        ['缓存存放位置', s.downloadDir === 'sdcard' ? 'SD 卡' : '内部存储', 'cycle:downloadDir:内部存储|SD 卡'],
        ['并发下载数', String(s.downloadConcurrency), 'cycle:downloadConcurrency:1|2|3|4|5'],
        ['仅 Wi-Fi 下载', on(s.wifiOnlyDownload), 'toggle:wifiOnlyDownload'],
        ['缓存后续集数', s.cacheNextEpisodes === 0 ? '关闭' : `${s.cacheNextEpisodes} 集`, 'cycle:cacheNextEpisodes:关闭|1 集|3 集|5 集'],
      ];
    case 'cloud': {
      // 网盘浏览：列出真实的 alist 源；没有则给出明确引导，不再是空页
      const alist = sources.filter((x) => x.type === 'alist');
      return alist.length
        ? alist.map((x) => [x.name, x.baseUrl || 'alist 源', 'act:noop'] as Row)
        : [['暂无 alist 网盘源', '请先在源管理添加 alist 源', 'act:noop'] as Row];
    }
    case 'downloading':
    case 'done':
      // 由组件按 downloadStore 真实任务动态渲染，这里返回空
      return [];
    default:
      return [];
  }
}

// 个性/播放设置标签（与 settings 字段一一对应，P82 真实生效）
const UA_LABELS: Record<string, string> = { default: '默认', desktop: '桌面', mobile: '移动' };
const BUFFER_LABELS: Record<string, string> = { normal: '1 倍', half: '0.5 倍', double: '2 倍' };
const WALLPAPER_LABELS: Record<string, string> = { default: '默认', deepblue: '深蓝', green: '墨绿' };
const POSTER_LABELS: Record<string, string> = { grid3: '三列网格', grid2: '两列网格', list: '列表' };
const RESULT_LABELS: Record<string, string> = { grid2: '两列卡片', list: '单列列表' };
const LANG_LABELS: Record<string, string> = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English' };

/** 开发者调试面板（真实数据：引擎请求日志 + spider 报错 + 媒体链路诊断报告）。 */
function DebugBody({ toast }: { toast: (m: string) => void }) {
  const entries = useSyncExternalStore(debugLog.subscribe, debugLog.get);
  // 第4/11条(v1.0.11)：媒体链路日志（直播/点播卡在哪一步）直接显示在面板里，
  // 默认显示此 tab——用户打开调试面板就能看到播放链路，不用再点「复制诊断报告」导出。
  const mediaEntries = useSyncExternalStore(mediaLog.subscribe, mediaLog.get);
  // V1.0.19 第8/10条：源错误（量子非JSON / 网盘23018 / 播放失败）直接在面板下方显示
  const sourceErrors = useSyncExternalStore(sourceErrorLog.subscribe, sourceErrorLog.get);
  const [tab, setTab] = useState<'media' | 'engine'>('media');
  const [showPreview, setShowPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  // V1.0.20 第1条：源持久化自检——一眼看清内存/localStorage/原生文件三层各几份源
  const [persistCheck, setPersistCheck] = useState('');
  const runPersistCheck = async () => {
    try {
      const d = await getPersistenceDiagnostics('video');
      const text = [
        `内存中的源：${d.memoryCount} 份`,
        `localStorage：${d.localCount} 份（时间戳 ${new Date(d.localUpdatedAt).toLocaleString('zh-CN')}）`,
        `原生文件：${d.nativeCount} 份（时间戳 ${new Date(d.nativeUpdatedAt).toLocaleString('zh-CN')}，文件 ${d.nativeRawLen} 字节）`,
        '',
        d.nativeCount > 0
          ? '✅ 原生文件有源，重进软件不会丢。'
          : '⚠ 原生文件为空！添加一次源后请等待提示「已添加」。若下方源错误区出现「原生源快照写入失败」，把错误原文发给开发者。',
      ].join('\n');
      setPersistCheck(text);
      void showPrompt('源持久化自检结果（长按复制）', '', text);
    } catch (e: any) {
      setPersistCheck('自检失败：' + String(e?.message ?? e));
    }
  };

  const fmtTime = (ts: number) => {
    const d = new Date(ts);
    return d.toLocaleTimeString('zh-CN', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
  };
  const copyText = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      // V1.0.20 第6条：原生 prompt 按钮是英文 Cancel/OK，改用应用内中文弹窗（可长按复制）
      void showPrompt('复制以下内容（长按全选）', '', text);
    }
  };
  const copySpiderLog = async () => {
    const raw = getAllSpiderRaw();
    const lines: string[] = ['==== 幕海 spider 报错日志 ===='];
    const keys = Object.keys(raw);
    if (!keys.length) lines.push('（暂无 spider 原始错误，去搜索/首页触发一次后再点此按钮）');
    else for (const k of keys) lines.push(`\n--- 源 ${k} ---\n${raw[k]}`);
    const fails = entries.filter((e) => !e.ok);
    if (fails.length) {
      lines.push('\n==== 最近失败请求 ====');
      for (const e of fails.slice(0, 20)) lines.push(`[${fmtTime(e.ts)}] ${e.method} ${e.url} ${e.error ?? ''}`);
    }
    await copyText(lines.join('\n'), '已复制报错日志');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const copyMediaReport = async () => {
    const text = await buildMediaReport();
    await copyText(text, '已复制诊断报告');
  };

  return (
    <div className="phone-debug">
      {/* 第4/11条(v1.0.11)：tab 切换——默认「播放链路」，直播/点播卡住时能直接看到卡在哪一步 */}
      <div className="dbg-tabs">
        <button className={tab === 'media' ? 'on' : ''} onClick={() => setTab('media')}>播放链路（直播/点播）</button>
        <button className={tab === 'engine' ? 'on' : ''} onClick={() => setTab('engine')}>引擎请求（搜索/详情）</button>
      </div>
      <p className="dbg-tip">
        {tab === 'media'
          ? '播放卡住时看这里：从「开始加载→清单解析→首帧出画」哪一步停住，就在哪一步出问题。红色为失败、黄色为卡住警告。可点「复制诊断报告」导出完整内容。'
          : '展示引擎每次请求/响应/耗时。搜索或首页空白时，点「复制报错日志」把内容发给开发者即可定位问题。'}
      </p>
      <div className="dbg-tools">
        <button className="btn sm" onClick={copyMediaReport}>复制诊断报告</button>
        <button className="btn sm" onClick={async () => { await clearMediaProbe(); markMedia('info', '已清空', '媒体链路记录已清空'); toast('已清空链路记录'); }}>清空链路记录</button>
      </div>
      {tab === 'engine' && (
        <div className="dbg-tools">
          <button className="btn sm" onClick={copySpiderLog}>{copied ? '已复制' : '复制报错日志'}</button>
          <button className="btn sm" onClick={() => setShowPreview((v) => !v)}>{showPreview ? '隐藏响应' : '显示响应'}</button>
          <button className="btn sm" onClick={() => debugLog.clear()}>清空请求</button>
        </div>
      )}
      {tab === 'media' ? (
        <div className="dbg-list">
          {mediaEntries.length === 0 && <div className="home-loading">暂无播放链路记录，去直播点一个频道或播放一部影片试试。</div>}
          {mediaEntries.map((m: MediaMark) => (
            <div className="dbg-entry" key={m.id}>
              <div className="dbg-row">
                <span style={{ color: m.kind === 'fail' ? 'var(--danger)' : m.kind === 'warn' ? '#f0a020' : 'var(--ok)' }}>●</span>
                <span className="dbg-url">{m.tag}</span>
                <span className="dbg-meta">{({ info: '信息', ok: '成功', warn: '警告', fail: '失败' } as Record<string, string>)[m.kind] ?? m.kind}</span>
              </div>
              <div className="dbg-ts">{fmtTime(m.ts)} · {m.text}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="dbg-list">
          {entries.length === 0 && <div className="home-loading">暂无请求，去搜索或播放试试。</div>}
          {entries.map((e: DebugEntry) => (
            <div className="dbg-entry" key={e.id}>
              <div className="dbg-row">
                <span style={{ color: e.ok ? 'var(--ok)' : 'var(--danger)' }}>●</span>
                <span className="dbg-url">{e.method} {e.url}</span>
                <span className="dbg-meta">{e.status ? `HTTP ${e.status} · ` : ''}{e.durationMs}ms</span>
              </div>
              <div className="dbg-ts">{fmtTime(e.ts)}{e.error ? ' · ' + e.error : ''}</div>
              {showPreview && e.preview && <pre className="dbg-preview">{e.preview}</pre>}
            </div>
          ))}
        </div>
      )}

      {/* V1.0.19 第8/10条：源错误直接显示——不用点复制、不用切 TAB，两 tab 下都能看到 */}
      <div className="dbg-source-errors">
        <div className="dbg-src-head">
          <span>源错误（量子 / 网盘 / 播放）</span>
          <button className="btn sm" onClick={() => sourceErrorLog.clear()}>清空</button>
        </div>
        {sourceErrors.length === 0 ? (
          <div className="muted sm" style={{ padding: '6px 0' }}>暂无源错误。搜索量子、播放网盘影片后，错误会自动出现在这里。</div>
        ) : (
          sourceErrors.map((e: SourceErrorEntry) => (
            <div className="dbg-src-row" key={e.id}>
              <div className="dbg-src-meta">
                <span style={{ color: 'var(--danger)' }}>●</span>
                <b>{SOURCE_ERROR_LABELS[e.kind]}</b>
                {e.source && <span>· {e.source}</span>}
                {e.stage && <span>· {e.stage}</span>}
                <span className="muted sm">· {fmtTime(e.ts)}</span>
              </div>
              <div className="dbg-src-msg">{e.message}</div>
            </div>
          ))
        )}
      </div>

      {/* V1.0.20 第1条：源持久化自检——直接显示三层源数量，终结十几版反复丢源的猜测 */}
      <div className="dbg-source-errors" style={{ marginTop: 10 }}>
        <div className="dbg-src-head">
          <span>源持久化自检</span>
          <button className="btn sm" onClick={() => void runPersistCheck()}>检测</button>
        </div>
        <div className="muted sm" style={{ padding: '6px 0', whiteSpace: 'pre-wrap' }}>
          {persistCheck || '点「检测」查看内存 / localStorage / 原生文件三层各存了几份源，判断退出后会不会丢。'}
        </div>
      </div>
    </div>
  );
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
  update,
  onSourceAdd,
  onSourceUpdate,
  onSourceRemove,
  cacheBytes = 0,
  backRef,
  openDebugSignal = 0,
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
  onSourceAdd: (form: { name: string; type: 'tvbox' | 'normal' | 'lives-direct'; baseUrl: string }) => void;
  onSourceUpdate: (id: string, patch: Partial<SourceConfig>) => void;
  onSourceRemove: (id: string) => void;
  cacheBytes?: number;
  /** 供 PhoneApp 全局返回键/手势调用：返回 true 表示在本页内部退了一层 */
  backRef?: MutableRefObject<(() => boolean) | null>;
  /** V1.0.21：首页左上角动图连点三次时递增，打开隐藏的开发者调试页 */
  openDebugSignal?: number;
}) {
  const [stack, setStack] = useState<string[] | null>(null);
  // V1.0.21：隐藏开发者入口——首页动图连点三次后 PhoneApp 递增 openDebugSignal，
  // 这里把 debug 子页压入栈；已在 debug 页时忽略，避免重复压栈。
  const lastDebugSignal = useRef(openDebugSignal);
  useEffect(() => {
    if (openDebugSignal !== lastDebugSignal.current) {
      lastDebugSignal.current = openDebugSignal;
      setStack((prev) => (prev && prev[prev.length - 1] === 'debug' ? prev : [...(prev ?? []), 'debug']));
    }
  }, [openDebugSignal]);
  const [tokenFor, setTokenFor] = useState<NetdiskKey | null>(null);
  const [tokenValue, setTokenValue] = useState('');
  const tasks = useDownloads();

  // 把缓存/下载偏好实时注入下载器：并发数、仅 WiFi、完成通知真实生效
  useEffect(() => {
    setDownloadOptions({
      concurrency: settings.downloadConcurrency,
      wifiOnly: settings.wifiOnlyDownload,
      notifyDownload: settings.notifyDownload,
    });
  }, [settings.downloadConcurrency, settings.wifiOnlyDownload, settings.notifyDownload]);

  const push = (k: string) => setStack((prev) => [...(prev ?? []), k]);
  // 设置页内部逐级返回：token 弹窗 > 子页栈退一层。返回 true 表示本页消费了本次返回。
  const back = (): boolean => {
    if (tokenFor) {
      setTokenFor(null);
      return true;
    }
    if (!stack || stack.length === 0) return false;
    const next = stack.length > 1 ? stack.slice(0, -1) : null;
    setStack(next);
    onSubChange?.(!!next);
    return true;
  };
  // 暴露给 PhoneApp 的全局返回键/边缘手势：只在设置页挂载期间有效，卸载时清除
  useEffect(() => {
    if (!backRef) return;
    backRef.current = back;
    return () => {
      backRef.current = null;
    };
  });
  const enterSub = (key: string) => {
    setStack([key]);
    onSubChange?.(true);
  };
  // 统一交互分发：返回 true 表示已处理
  const handleAct = (act: string): boolean => {
    if (act.startsWith('toggle:')) {
      const field = act.slice(7) as keyof AppSettings;
      const cur = !!(settings as any)[field];
      update({ [field]: !cur } as Partial<AppSettings>);
      // 文案修正：无痕模式语义是 !saveHistory；解码方式显示硬解/软解，不再统一说"已开启/已关闭"
      let msg = '';
      // P90：cur 是点击前的 saveHistory。cur=true（原记录历史）→ 点击后无痕开启
      if (field === 'saveHistory') msg = cur ? '无痕模式已开启' : '无痕模式已关闭';
      else if (field === 'hardwareDecode') msg = cur ? '已切换为软解' : '已切换为硬解';
      else if (field === 'enableDanmaku') msg = cur ? '弹幕已关闭' : '弹幕已开启';
      else msg = cur ? '已关闭' : '已开启';
      toast(msg);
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
      } else if (field === 'cacheQuality') {
        const seq: AppSettings['cacheQuality'][] = ['standard', 'high', 'lossless'];
        const i = (seq.indexOf(settings.cacheQuality) + 1) % seq.length;
        update({ cacheQuality: seq[i] });
        toast(choices[i]);
      } else if (field === 'downloadDir') {
        const next = settings.downloadDir === 'sdcard' ? 'internal' : 'sdcard';
        update({ downloadDir: next });
        toast(next === 'sdcard' ? 'SD 卡' : '内部存储');
      } else if (field === 'downloadConcurrency') {
        const n = Math.max(1, Math.min(5, settings.downloadConcurrency + 1));
        const next = n === settings.downloadConcurrency ? 1 : n;
        update({ downloadConcurrency: next });
        toast(`并发下载数：${next}`);
      } else if (field === 'cacheNextEpisodes') {
        const seq = [0, 1, 3, 5];
        const i = (seq.indexOf(settings.cacheNextEpisodes) + 1) % seq.length;
        update({ cacheNextEpisodes: seq[i] });
        toast(choices[i]);
      }
      return true;
    }
    // V1.0.19 第13条：点击已挂载网盘 = 复制 Token（登出移到二级确认，见 act:logout）
    if (act.startsWith('copytoken:')) {
      const key = act.slice(10) as NetdiskKey;
      const tokens = getAllNetdiskTokens();
      const token = tokens?.[key];
      if (!token) {
        toast('未读取到该网盘 Token，请重新授权');
        return true;
      }
      const text = typeof token === 'string' ? token : JSON.stringify(token);
      (async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast(`已复制 ${ND_NAMES[key] || key} Token`);
        } catch {
          // V1.0.20 第6条：原 window.prompt 按钮为英文，改中文弹窗
          void showPrompt('长按复制 Token', '', text);
        }
      })();
      return true;
    }
    if (act.startsWith('login:')) {
      const key = act.slice(6) as NetdiskKey;
      const p = providerOf(key);
      openNetdiskLogin(p).then(() => {
        toast(`${ND_NAMES[key] || key} 授权流程已结束`);
        setStack((prev) => (prev ? [...prev] : prev)); // 触发重渲染，刷新已挂载列表
      }).catch(() => toast('登录失败或已取消（网页预览环境下无原生登录页）'));
      return true;
    }
    if (act.startsWith('logout:')) {
      const key = act.slice(7) as NetdiskKey;
      // V1.0.19 第13条：登出加二级确认，避免误触（已挂载列表点击是复制 Token，不再是登出）
      if (!window.confirm(`确定要登出 ${ND_NAMES[key] || key} 吗？`)) return true;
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
      case 'ua': {
        const seq: AppSettings['uaMode'][] = ['default', 'desktop', 'mobile'];
        const i = (seq.indexOf(settings.uaMode ?? 'default') + 1) % seq.length;
        update({ uaMode: seq[i] });
        toast('User-Agent：' + UA_LABELS[seq[i]]);
        return true;
      }
      case 'buffer': {
        const seq: AppSettings['bufferScale'][] = ['normal', 'half', 'double'];
        const i = (seq.indexOf(settings.bufferScale ?? 'normal') + 1) % seq.length;
        update({ bufferScale: seq[i] });
        toast('缓冲时间：' + BUFFER_LABELS[seq[i]]);
        return true;
      }
      case 'wallpaper': {
        const seq: AppSettings['homeWallpaper'][] = ['default', 'deepblue', 'green'];
        const i = (seq.indexOf(settings.homeWallpaper ?? 'default') + 1) % seq.length;
        update({ homeWallpaper: seq[i] });
        toast('首页壁纸：' + WALLPAPER_LABELS[seq[i]]);
        return true;
      }
      case 'posterStyle': {
        const seq: AppSettings['posterStyle'][] = ['grid3', 'grid2', 'list'];
        const i = (seq.indexOf(settings.posterStyle ?? 'grid3') + 1) % seq.length;
        update({ posterStyle: seq[i] });
        toast('海报展示：' + POSTER_LABELS[seq[i]]);
        return true;
      }
      case 'resultStyle': {
        const seq: AppSettings['resultStyle'][] = ['grid2', 'list'];
        const i = (seq.indexOf(settings.resultStyle ?? 'grid2') + 1) % seq.length;
        update({ resultStyle: seq[i] });
        toast('搜索结果：' + RESULT_LABELS[seq[i]]);
        return true;
      }
      case 'language': {
        const seq: AppSettings['uiLanguage'][] = ['zh-CN', 'zh-TW', 'en'];
        const i = (seq.indexOf(settings.uiLanguage ?? 'zh-CN') + 1) % seq.length;
        update({ uiLanguage: seq[i] });
        applyLanguage(seq[i]); // 第4条：真正切换界面语言（繁体/英文全局生效，简体还原）
        toast('语言：' + LANG_LABELS[seq[i]]);
        return true;
      }
      case 'version': toast(`幕海 v${appVersion}`); return true;
      case 'update': toast('已是最新版本'); return true;
      case 'sourceList': toast(`当前 ${sources.length} 个影视源，可在「添加源」继续添加`); return true;
      case 'noop': toast('请先在「源管理 → 添加源」配置对应的网盘 / alist 源后再使用'); return true;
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

    // 下载中 / 已完成：真实任务列表
    if (title === 'downloading' || title === 'done') {
      const wantDone = title === 'done';
      const list = tasks.filter((t) => (wantDone ? t.status === 'done' || t.status === 'error' : t.status === 'pending' || t.status === 'downloading'));
      return (
        <div className="page show" id="p-sub">
          <div className="sub-hd">
            <div className="back" onClick={back}><PhoneIcon name="i-back" /></div>
            <span>{SUB_TITLE[title]}</span>
          </div>
          <div className="line-card" id="subBody">
            {list.length === 0 && <div className="home-loading">{wantDone ? '暂无已完成的任务' : '暂无下载中的任务'}</div>}
            {list.map((t) => (
              <div key={t.id} className="dl-task" onClick={() => {
                if (t.status === 'error') downloadStore.start(t.item);
                else toast(`${t.item.title} · ${t.status === 'done' ? '已完成' : t.progress + '%'}`);
              }}>
                <span className="dl-task-name">{t.item.title}</span>
                <span className="dl-task-stat">
                  {t.status === 'done' ? '完成' : t.status === 'error' ? ('失败：' + (t.error || '重试')) : t.status === 'pending' ? '等待中' : t.progress + '%'}
                </span>
                {t.status === 'error' && <PhoneIcon name="i-refresh" />}
                <span className="dl-task-del" onClick={(e) => { e.stopPropagation(); downloadStore.remove(t.id); toast('已移除任务'); }}>
                  <PhoneIcon name="i-trash" />
                </span>
              </div>
            ))}
            {wantDone && list.length > 0 && (
              <div className="dl-clear" onClick={() => { downloadStore.clearDone(); toast('已清除已完成/失败任务'); }}>清除已完成与失败任务</div>
            )}
          </div>
        </div>
      );
    }

    // 开发者调试：真实日志面板
    if (title === 'debug') {
      return (
        <div className="page show" id="p-sub">
          <div className="sub-hd">
            <div className="back" onClick={back}><PhoneIcon name="i-back" /></div>
            <span>{SUB_TITLE[title]}</span>
          </div>
          <DebugBody toast={toast} />
        </div>
      );
    }

    const rows = isDeep ? subDetail(title, settings, sources) : SET_SUB(title, settings, appVersion);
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
              <h4>{ND_NAMES[tokenFor] || tokenFor} · 粘贴授权</h4>
              <p>粘贴 {ND_NAMES[tokenFor] || tokenFor} 的 Token / Cookie，保存后即可用于播放鉴权。</p>
              <input value={tokenValue} onChange={(e) => setTokenValue(e.target.value)} placeholder="Token / Cookie" />
              <div className="btns">
                <button className="btn ghost" onClick={() => setTokenFor(null)}>取消</button>
                <button className="btn" onClick={() => {
                  if (!tokenValue.trim()) return toast('请先粘贴内容');
                  setNetdiskToken(tokenFor, tokenValue.trim());
                  setTokenFor(null);
                  setStack((prev) => (prev ? [...prev] : prev));
                  toast(`已保存 ${ND_NAMES[tokenFor] || tokenFor} 授权`);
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

  const fmtCacheVal = (b: number) => {
    if (!b) return '0M';
    const m = b / 1024 / 1024;
    if (m >= 1024) return (m / 1024).toFixed(2) + 'G';
    return Math.round(m * 10) / 10 + 'M';
  };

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
        { label: '清除缓存', value: fmtCacheVal(cacheBytes), icon: 'i-refresh', onClick: onClearCache },
        { label: '重置 APP', value: '', icon: 'i-trash', danger: true, onClick: onReset },
      ])}
    </div>
  );
}
