// v1.0.12 第9条：源数据原生持久化桥接。
// Android 上 WebView 的 localStorage 在「清后台 / 系统回收 / ROM 清理数据目录」时不可靠，
// 源会整个丢失。这里把源 JSON 额外写到 Tauri 的 AppConfig 目录（原生文件系统，清 WebView
// 缓存不会动它），App 启动时 hydrate 回来。纯 Web 原型下优雅降级（仅用 localStorage）。
import { isTauri } from './tauriBridge';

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

/** 写源 JSON 到原生 AppConfig 目录（异步，不阻塞 UI）。 */
export async function writeSourcesPersisted(json: string): Promise<void> {
  if (!isTauri()) return;
  try {
    const { writeTextFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    await writeTextFile(FILE, json, { baseDir: BaseDirectory.AppConfig });
  } catch {
    /* ignore：写失败也不影响本次会话 */
  }
}
