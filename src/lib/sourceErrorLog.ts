// V1.0.19 第8/10条：源错误直接显形。
//
// 背景：量子「接口返回非 JSON」、网盘 23018 / 播放解析失败这类错误，过去只 throw 后
// 被上层吞掉，开发者面板的「复制报错日志」只记录 WebView fetch 和 spider 原始返回，
// drpy3/normal 规则层的错误根本进不去——所以用户点复制，内容永远是空的。
//
// 这里建一个独立的环形缓冲，专门收集「规则/网盘/播放层」的明确错误，
// 手机端开发者面板在列表下方直接渲染（不用点复制，也不用单独 TAB），截图即可取证。

export type SourceErrorKind = 'json' | 'netdisk' | 'play' | 'rule';

export interface SourceErrorEntry {
  id: number;
  ts: number;
  kind: SourceErrorKind;
  /** 源名（如 量子 / 玩偶哥哥 / 4kcz） */
  source: string;
  /** 阶段（搜索 / 详情 / 播放） */
  stage: string;
  /** 错误原文 */
  message: string;
}

const MAX = 100;
let entries: SourceErrorEntry[] = [];
let seq = 0;
const listeners = new Set<() => void>();
let cached: SourceErrorEntry[] | null = null;

function emit() {
  cached = null;
  for (const l of listeners) l();
}

/** 记录一条源错误。source/stage 可空，调用方尽量带上便于定位。 */
export function recordSourceError(
  kind: SourceErrorKind,
  message: string,
  source = '',
  stage = '',
): void {
  const msg = String(message ?? '').slice(0, 500);
  if (!msg) return;
  const full: SourceErrorEntry = { id: ++seq, ts: Date.now(), kind, source, stage, message: msg };
  entries = [...entries, full].slice(-MAX);
  emit();
  // 开发期控制台也打一份，真机生产环境不噪
  if (import.meta.env.DEV) console.warn('[source-error]', kind, source, stage, msg);
}

export const sourceErrorLog = {
  /** 返回稳定引用（倒序，最新在前），供 useSyncExternalStore 使用 */
  get(): SourceErrorEntry[] {
    if (cached === null) cached = entries.slice().reverse();
    return cached;
  },
  clear() {
    entries = [];
    emit();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export const SOURCE_ERROR_LABELS: Record<SourceErrorKind, string> = {
  json: '接口异常',
  netdisk: '网盘',
  play: '播放',
  rule: '规则',
};
