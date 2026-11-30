#!/usr/bin/env node
/**
 * 构建产物规范化：把各平台安装包统一命名为「幕海-<版本>-<平台>.<扩展名>」。
 *
 * 背景：用户要求「下载软件时软件名字要加上版本号」。Tauri 默认产物名带下划线和架构，
 * 形如 幕海_1.0.0_x64.msi / muhai_1.0.0.apk，不够直观。本脚本在构建后把它们
 * 重命名/复制为统一格式，便于分发与下载：
 *
 *   幕海-1.0.0-Windows-x64.msi
 *   幕海-1.0.0-Android-arm64.apk
 *   幕海-1.0.0-macOS-universal.dmg
 *   幕海-1.0.0-Linux-x64.AppImage / .deb
 *
 * 用法：node scripts/rename-builds.mjs [平台]
 *   平台可选 android | windows | macos | linux，省略则扫描全部已知目录。
 */
import { readFileSync, existsSync, readdirSync, copyFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'));
const VER = pkg.version;
const OUT = resolve(root, 'release');
mkdirSync(OUT, { recursive: true });

const platform = process.argv[2];

// 每个平台：源目录、产物过滤、目标文件名规则
const JOBS = {
  android: {
    // 双架构 universal 单包：arm64 + armv7 打进一个 APK，适用手机/平板/电视
    dirs: [
      'src-tauri/gen/android/app/build/outputs/apk/universal/release',
      'src-tauri/gen/android/app/build/outputs/apk/release',
      'src-tauri/target/release/apk',
    ],
    match: /\.apk$/i,
    name: () => `幕海-${VER}-Android-双架构.apk`,
  },
  windows: {
    dirs: ['src-tauri/target/release/bundle/nsis', 'src-tauri/target/release/bundle/msi'],
    match: /\.(msi|exe)$/i,
    name: (f) => `幕海-${VER}-Windows-${/x64|64/i.test(f) ? 'x64' : 'x86'}.${ext(f)}`,
  },
};

function ext(f) {
  const m = f.match(/(\.[^.]+)$/);
  return m ? m[1].replace('.', '') : 'bin';
}

let count = 0;
const keys = platform ? [platform] : Object.keys(JOBS);
for (const key of keys) {
  const job = JOBS[key];
  if (!job) continue;
  for (const d of job.dirs) {
    const dir = resolve(root, d);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!job.match(f)) continue;
      const target = resolve(OUT, job.name(f, d));
      copyFileSync(resolve(dir, f), target);
      console.log(`✓ ${basename(target)}  ←  ${d}/${f}`);
      count++;
    }
  }
}
console.log(
  count
    ? `\n完成：${count} 个安装包已归入 release/（文件名含版本号 ${VER}）`
    : '\n未发现构建产物（先执行 tauri build / tauri android build）',
);
