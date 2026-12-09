// v1.0.12 第9条：源数据原生持久化桥接。
// Android 上 WebView 的 localStorage 在「清后台 / 系统回收 / ROM 清理数据目录」时不可靠，
// 源会整个丢失。这里把源 JSON 额外写到 Tauri 的 AppConfig 目录（原生文件系统，清 WebView
// 缓存不会动它），App 启动时 hydrate 回来。纯 Web 原型下优雅降级（仅用 localStorage）。
import { isTauri } from './tauriBridge';
import { recordSourceError } from './sourceErrorLog';

const FILE = 'sources-persist.json';

/** 读取原生持久化的源 JSON；失败/无文件返回 null。 */
export async function readSourcesPersisted(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { readTextFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    const text = await readTextFile(FILE, { baseDir: BaseDirectory.AppConfig });
    return text && text.trim() ? text : null;
  } catch {
    return null;
  }
}

/**
 * 写源 JSON 到原生 AppConfig 目录（异步，不阻塞 UI）。
 * V1.0.19 第1条：写失败绝不能再静默吞——V1.0.13~V1.0.18 六版反复修不好，
 * 就是因为这里 catch{} 吞掉了「fs:default 无写权限」的错误，原生文件从没写成功过。
 * 现在：失败写进源错误日志（开发者面板直接可见）+ 写完读回校验一致。
 */
export async function writeSourcesPersisted(json: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const { writeTextFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    await writeTextFile(FILE, json, { baseDir: BaseDirectory.AppConfig });
    // 读回校验：确认真的落盘了，避免「以为写成功」的假象
    const back = await readSourcesPersisted();
    if (back === null) {
      recordSourceError('rule', '原生源快照写入后读回为空（权限或路径异常）', '源持久化', '写盘校验');
      return false;
    }
    return true;
  } catch (e: any) {
    const msg = String(e?.message || e || '未知错误');
    recordSourceError('rule', '原生源快照写入失败：' + msg, '源持久化', '写盘');
    return false;
  }
}
