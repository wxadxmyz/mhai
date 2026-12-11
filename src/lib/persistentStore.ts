// v1.0.12 第9条：源数据原生持久化桥接。
// Android 上 WebView 的 localStorage 在「清后台 / 系统回收 / ROM 清理数据目录」时不可靠，
// 源会整个丢失。这里把源 JSON 额外写到 Tauri 的 AppConfig 目录（原生文件系统，清 WebView
// 缓存不会动它），App 启动时 hydrate 回来。纯 Web 原型下优雅降级（仅用 localStorage）。
import { isTauri } from './tauriBridge';
import { recordSourceError } from './sourceErrorLog';

// V1.0.21 第12条：改用原生 Rust 命令读写，彻底绕开 plugin-fs 的 AppConfig baseDir
// 解析问题——真机实测 plugin-fs 写 AppConfig 从来没成功过（原生文件一直 0 字节/1970），
// 而 capabilities 里权限其实是齐的，问题出在插件的 baseDir 解析。Rust 直接 std::fs 写最可靠。
import { invoke } from '@tauri-apps/api/core';

/** 读取原生持久化的源 JSON；失败/无文件返回 null。 */
export async function readSourcesPersisted(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const text = await invoke<string | null>('read_sources_snapshot');
    return text && text.trim() ? text : null;
  } catch {
    return null;
  }
}

/**
 * 写源 JSON 到原生 AppConfig 目录（异步，不阻塞 UI）。
 * V1.0.21：走原生命令 save_sources_snapshot，写失败如实抛错并记日志，绝不静默吞。
 */
export async function writeSourcesPersisted(json: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    await invoke<void>('save_sources_snapshot', { json });
    // 读回校验：确认真的落盘了，避免「以为写成功」的假象
    const back = await readSourcesPersisted();
    if (back === null) {
      recordSourceError('rule', '原生源快照写入后读回为空（原生写文件或路径异常）', '源持久化', '写盘校验');
      return false;
    }
    return true;
  } catch (e: any) {
    const msg = String(e?.message || e || '未知错误');
    recordSourceError('rule', '原生源快照写入失败：' + msg, '源持久化', '写盘');
    return false;
  }
}
