# 幕海 MuHai

> 三端自适应的影视播放器。一套代码，按设备形态自动切换 **手机 / TV / Windows** 界面。

- 版本：**1.0.0**（全新仓库起点）
- 技术栈：Tauri 2 + React 18 + TypeScript + Rust（QuickJS 引擎）
- 品牌：幕海 / MuHai，固定紫蓝主题
- 合规：本项目为播放器框架，不含任何内置片源，不提供/存储/分发内容，不接远程解密。请仅添加你拥有合法使用权的资源。

---

## 三端界面

| 端      | 形态判定                    | 界面                                                                                   |
| ------- | --------------------------- | -------------------------------------------------------------------------------------- |
| 手机    | 触摸小屏                    | 首页(有源/无源)、搜索、详情、播放、直播、历史/收藏、设置、更多                         |
| TV      | 大屏安卓 / 无触摸大屏遥控器 | 5 列卡片首页、三栏搜索、结果页、详情动态选集、直播选台、设置、无源二维码、播放选集浮层 |
| Windows | 无触摸桌面                  | 固定比例电脑窗口、四分类首页、搜索、详情、播放、直播、历史收藏、设置、无源二维码       |

设备形态判定见 `src/lib/deviceMode.ts`（`phone | desktop | tv`）。

## 功能

- 自定义影视源（TVBox / drpy / 苹果 CMS / alist 网盘等适配器在 `src/engine/adapters/`）
- 跨源聚合搜索、多线路切换、选集与续播
- 直播：m3u 频道解析 + HLS 播放（**不内置任何源**，直播源由用户自行添加）
- 弹幕、外挂字幕、倍速、跳过片头片尾、画中画
- 下载缓存、扫码推送（手机↔电视）、遥控器焦点导航

## 版本与出包

版本号单一真源是 `package.json` 的 `version`。

```bash
# 升级版本（如 1.0.1）：自动同步 package.json / tauri.conf.json / Cargo.toml
node scripts/sync-version.mjs 1.0.1

# 前端构建
pnpm build

# Windows 安装包 → release/幕海-<版本>-Windows-x64.msi
pnpm build:desktop

# Android APK（双架构单包，一份覆盖手机/平板/电视）
pnpm build:android
```

只构建 **Windows** 与 **Android** 两个平台（Android 双架构单包适用手机 / 平板 / 电视）。
所有安装包统一命名 `幕海-<版本号>-<平台>.<扩展名>`，**文件名带版本号**。重命名逻辑见 `scripts/rename-builds.mjs`。

**安装包瘦身**（沿用已验证的优化）：已移除无用的 shell 插件、release 启用 `opt-level=z + lto + strip`、Android 打 **arm64 + armv7 双架构单包**（一个 APK 覆盖新旧机型，剔除 i686/x86_64 模拟器架构，不拆包）。详见 `docs/archive/安装包瘦身清单.md`。

**不内置任何源**：直播和点播源一律由用户在「源管理」中自行添加，仓库不含任何内置源。

## 开发

```bash
pnpm install
pnpm dev        # http://localhost:5173
pnpm tauri dev
```

## 目录

```
src/
  engine/        源解析引擎与各适配器（真实内核）
  lib/           播放/弹幕/直播/焦点/下载等工具（真实内核）
  components/    三端通用组件
  video/
    views/       手机界面
    tv/          TV 界面
    SettingsPageDesktop / SettingsPage / VideoPlayer ...
  styles.css     样式（紫蓝主题）
src-tauri/       Rust 后端（代理/托盘/快捷键/更新等）
scripts/         版本同步、出包重命名、图标同步
docs/archive/    老版本历史归档（v4.5.10 及更早）
```

## 历史

`1.0.0` 为全新仓库起点，界面按定版原型 1:1 重写。老仓库已改名为 `mh` 冻结存档，历史代码与变更清单在 `docs/archive/`。

## 许可证

[MIT](./LICENSE)
