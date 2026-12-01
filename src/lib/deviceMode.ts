// 设备形态判定（平板/电视适配的地基）。
//
// 为什么需要：之前「手机 / 横屏平板(=电脑版) / 电视」的判定散落在各处
//（orientation.ts 的 isAndroidEnv、tauriBridge 的 isTauri），没有统一出口。
// TV 界面层（HomeTV/SearchTV/...）、focusNav（遥控器焦点）、横屏放开（orientation）
// 都依赖"当前是什么设备形态"，统一在这里判定，避免各组件各写一套。
//
// 判定优先级（V4.2.7）：
//   1. 大屏 Android 直接判电视（最高优先）：手机 CSS 逻辑宽最多 ~600px，
//      ≥1280 在安卓生态里几乎只可能是电视 / 盒子 / 大屏设备；
//      不再依赖会被国产盒子 ROM 谎报的「触摸 / 精细指针 / Leanback UA」信号。
//   2. 无触摸大屏：Android + (Leanback UA 或 宽≥1024) → tv；否则 desktop。
//   3. 有触摸：按宽度区分（竖屏平板=手机放大，横屏平板=电脑版）。
//
// 注意：本模块只"判定形态"，不强制渲染任何 UI。VideoApp 是否切到 TV 组件、orientation
// 是否放开横屏，都由调用方读取这里的结果决定。这样本文件可以独立存在、不影响现有手机/桌面。

export type DeviceMode = 'phone' | 'desktop' | 'tv';

function hasTouch(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
  } catch {
    /* matchMedia 不可用时退回 ontouchstart 探测 */
  }
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

function isAndroid(): boolean {
  try {
    return /Android/i.test(navigator.userAgent);
  } catch {
    return false;
  }
}

// Android TV / Google TV 的 UA 会带 Leanback / AndroidTV 字样；纯手机 UA 不带。
// 但不少盒子 UA 不暴露 TV 字样（风险清单 #2），故仅作"是电视"的加强信号，不作为唯一依据。
function isLeanbackUA(): boolean {
  try {
    return /(Leanback|AndroidTV|GoogleTV|googletv|android\.tv)/i.test(navigator.userAgent);
  } catch {
    return false;
  }
}

function viewportWidth(): number {
  return typeof window !== 'undefined' ? window.innerWidth : 1024;
}

/** 无 hover / 无精细指针：遥控器 + 电视的典型特征（鼠标/触屏设备一般至少具备其一）。 */
function hasNoHoverPointer(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    const noHover = window.matchMedia('(hover: none)').matches;
    const noFine =
      window.matchMedia('(any-pointer: coarse)').matches || !window.matchMedia('(any-pointer: fine)').matches;
    return noHover && noFine;
  } catch {
    return false;
  }
}

// 核心判定（纯函数，便于单测）。
// 手机形态锁：真机 App 一旦以 phone 启动，就锁定为手机形态。
// 根因：手机旋转到横屏后 window.innerWidth 会 >820（甚至 >1024），旧判定会把
// 手机横屏误判为 desktop → VideoApp 切到桌面版界面（用户所说"点横屏变成电脑版"），
// 且 PhoneApp 被卸载导致返回栈丢失（用户所说"返回直接回首页"）。
// 用户已明确"优先手机、TV 后置"，因此 Android 触屏设备一律保持 phone，
// 不再因旋转/宽度变化切到 desktop。
let phoneLocked = false;
export function lockPhoneMode(): void {
  phoneLocked = true;
  if (cached !== 'phone') {
    cached = 'phone';
    listeners.forEach((cb) => {
      try { cb('phone'); } catch { /* ignore */ }
    });
  }
}

export function detectDeviceMode(): DeviceMode {
  const touch = hasTouch();
  const w = viewportWidth();

  // 已锁定手机形态（真机 App）：横屏旋转不再切换到桌面/电视界面
  if (phoneLocked) return 'phone';

  // 大屏 Android 且无触摸：电视 / 盒子（手机横屏有触摸，不会命中）
  if (isAndroid() && !touch && (w >= 1024 || isLeanbackUA())) return 'tv';
  if (isAndroid() && w >= 1280 && !touch) return 'tv';

  if (!touch) {
    // 无触摸大屏：可能是桌面(键鼠)或电视(遥控器)
    if (isAndroid() && (isLeanbackUA() || w >= 1024)) return 'tv';
    return 'desktop';
  }

  if (isAndroid() && w >= 1024 && (isLeanbackUA() || hasNoHoverPointer())) return 'tv';

  // Android 触屏设备一律 phone（手机优先，横屏不切电脑版）
  if (isAndroid()) return 'phone';

  // 非 Android 触屏（如浏览器里模拟）：按宽度区分
  return w > 820 ? 'desktop' : 'phone';
}

// ── 缓存 + 变更通知 ──
// 形态在运行期会因旋转/缩放/手动开关变化，调用方（VideoApp）可订阅变更重渲染。
let cached: DeviceMode | null = null;
const listeners = new Set<(m: DeviceMode) => void>();

export function getDeviceMode(): DeviceMode {
  if (cached === null) cached = detectDeviceMode();
  return cached;
}

/** 订阅形态变更；返回取消订阅函数。 */
export function onDeviceModeChange(cb: (m: DeviceMode) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function recompute(): void {
  const next = detectDeviceMode();
  if (next !== cached) {
    cached = next;
    listeners.forEach((cb) => {
      try {
        cb(next);
      } catch {
        /* 单个订阅者异常不影响其他 */
      }
    });
  }
}

// 首屏后注册监听（窗口尺寸/旋转变化可能导致形态切换，如横屏平板转竖屏→phone）。
let installed = false;
export function installDeviceMode(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // 旋转/尺寸变化时重算；debounce 避免抖动
  let timer: number | undefined;
  const onResize = () => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(recompute, 150);
  };
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('orientationchange', onResize, { passive: true });
}

// ── 便捷判定 ──
export const isTV = (): boolean => getDeviceMode() === 'tv';
export const isDesktop = (): boolean => getDeviceMode() === 'desktop';
export const isPhone = (): boolean => getDeviceMode() === 'phone';
/** 触屏设备（手机/平板）——焦点系统对触屏必须透明。 */
export const isTouchDevice = (): boolean => hasTouch();
