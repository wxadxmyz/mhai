// 竖屏 / 横屏播放状态同步（方案 A）：切换形态时传递进度，横屏接着播，不重新起播。
// 只传轻量标量，不共享播放器实例——两个页面仍是独立 video，靠这份快照对齐起点。
export interface PlaybackSnapshot {
  time: number; // 当前播放秒数
  playing: boolean; // 切换瞬间是否在播
  speed: number; // 倍速（0.5~2）
  qualityIndex: number; // 清晰度档位索引
  lineIdx: number; // 线路索引（竖屏）
  epIdx: number; // 集数索引（0 基）
}

export const DEFAULT_PLAYBACK: PlaybackSnapshot = {
  time: 0,
  playing: true,
  speed: 1,
  qualityIndex: 0,
  lineIdx: 0,
  epIdx: 0,
};
