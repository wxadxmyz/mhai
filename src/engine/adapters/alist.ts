// alist 适配器：云盘统一网关（阿里云盘/夸克/UC/115/天翼/移动云盘...）
// 登录仅 Token + 扫码（alist 内完成），App 仅持有 alist API Token。
import { fetchJson, withTimeout } from '@/engine/http';
import { MediaItem, MediaSource, PlayUrl, SourceConfig } from '@/engine/types';

const VIDEO_EXT = ['mp4', 'mkv', 'm3u8', 'ts', 'webm', 'mov', 'flv', 'avi', 'rm', 'rmvb', 'wmv', 'iso'];
const isVideo = (name: string) => VIDEO_EXT.includes((name.split('.').pop() || '').toLowerCase());

export function createAlistSource(cfg: SourceConfig): MediaSource {
  const base = cfg.baseUrl.replace(/\/$/, '');
  const headers: Record<string, string> = cfg.token ? { Authorization: cfg.token } : {};
  const mountPath = cfg.extra?.mountPath ?? '/';

  // 第4条(v1.0.9)：AList 搜索命中的常是「文件夹」（type=1，如"仙逆"），视频藏在里面
  // （甚至再套一层 Season 1）。旧实现只看顶层、文件夹被过滤 → count=0 → 左侧子站不显示。
  // 这里对文件夹做限深递归展开（最多 2 层、最多 40 个视频），把里面的视频文件挖出来。
  const normPath = (p: string) => (p || '/').replace(/^\/guest_dir/, '').replace(/\/$/, '') || '/';
  const toItem = (f: any, parentPath: string): MediaItem => ({
    // id 用「真实 API 路径」（去 guest_dir 前缀），getPlayUrl 才能 fs/get 命中
    id: encodeURIComponent(`${normPath(parentPath)}/${f.name}`),
    sourceId: cfg.id,
    sourceName: cfg.name,
    title: f.name,
    cover: undefined,
    mediaType: 'video' as const,
    raw: f,
  });
  const MAX_EXPAND = 40;
  async function expandFolder(path: string, depth: number, acc: MediaItem[]): Promise<void> {
    if (depth > 2 || acc.length >= MAX_EXPAND) return;
    const data = await withTimeout(
      fetchJson(`${base}/api/fs/list`, {
        method: 'POST',
        headers,
        body: { path, page: 1, per_page: 100, refresh: false },
      }),
      6000,
    );
    const content = data?.data?.content ?? [];
    for (const f of content) {
      if (acc.length >= MAX_EXPAND) break;
      if (f.type === 2 || (!f.is_dir && isVideo(f.name))) {
        acc.push(toItem(f, path));
      } else if (f.is_dir || f.type === 1) {
        try {
          await expandFolder(`${normPath(path)}/${f.name}`, depth + 1, acc);
        } catch {
          /* 子目录展开失败就跳过，不影响其它结果 */
        }
      }
    }
  }

  return {
    async search(keyword: string): Promise<MediaItem[]> {
      // 优先在挂载目录下搜索
      const data = await withTimeout(
        fetchJson(`${base}/api/fs/search`, {
          method: 'POST',
          headers,
          body: { parent: mountPath, keywords: keyword, page: 1, per_page: 50 },
        }),
        8000,
      );
      const hits = data?.data?.content ?? [];
      const out: MediaItem[] = [];
      for (const f of hits) {
        if (out.length >= MAX_EXPAND) break;
        if (f.type === 2 || (!f.is_dir && isVideo(f.name))) {
          out.push(toItem(f, f.parent ?? mountPath));
        } else if (f.is_dir || f.type === 1) {
          // 文件夹：递归展开取里面的视频
          try {
            await expandFolder(`${normPath(f.parent ?? mountPath)}/${f.name}`, 1, out);
          } catch {
            /* 单个文件夹展开失败不影响其它命中 */
          }
        }
      }
      return out;
    },

    async getPlayUrl(itemId: string): Promise<PlayUrl> {
      const path = decodeURIComponent(itemId);
      const data = await fetchJson(`${base}/api/fs/get`, {
        method: 'POST',
        headers,
        body: { path },
      });
      const url = data?.data?.raw_url ?? data?.data?.url ?? '';
      return { url, headers };
    },

    async test(): Promise<boolean> {
      try {
        const data = await withTimeout(fetchJson(`${base}/api/me`, { headers }), 6000);
        return data?.code === 0 || !!data?.data;
      } catch {
        return false;
      }
    },
  };
}
