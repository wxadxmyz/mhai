#!/bin/bash
set -e
NDK=/opt/android-sdk/ndk/26.1.10909125
export ANDROID_HOME=/opt/android-sdk
export ANDROID_SDK_ROOT=/opt/android-sdk
export ANDROID_NDK_HOME=$NDK
export NDK_HOME=$NDK
export ANDROID_NDK_ROOT=$NDK
export JAVA_HOME=/root/.sdkman/candidates/java/current
export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/build-tools/34.0.0"

# 交叉编译器（关键）：rquickjs-sys 的 bindgen 需要目标平台 sysroot 头文件，
# 若用宿主 gcc 就会报 "'bits/libc-header-start.h' file not found"。
TC=$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin
for T in aarch64-linux-android armv7a-linux-androideabi i686-linux-android x86_64-linux-android; do
  API=21
  case $T in armv7a*) API=21;; i686*) API=21;; x86_64*) API=21;; esac
  export CC_${T//-/_}=$TC/$T$API-clang
  export CXX_${T//-/_}=$TC/$T$API-clang++
  export AR_${T//-/_}=$TC/llvm-ar
  export CARGO_TARGET_$(echo $T | tr 'a-z-' 'A-Z_')_LINKER=$TC/$T$API-clang
done
export LIBCLANG_PATH=/usr/lib/llvm-18/lib
# bindgen（rquickjs-sys 用它生成 FFI 绑定）走 libclang，而本机 clang-18 的
# "InstalledDir" 为空 → 不会自动把 multiarch 头目录 /usr/include/x86_64-linux-gnu
# 加进搜索路径，于是报 "'bits/libc-header-start.h' file not found"。
# 显式补上该路径即可（只影响 bindgen 探测，不影响实际编译用的 NDK clang）。
# bindgen 必须用「目标平台」的 sysroot（Android/bionic），否则会去找宿主 glibc 的
# gnu/stubs-32.h（Ubuntu 22.04 的 libc6-dev-i386 源里没有）。
SR=$NDK/toolchains/llvm/prebuilt/linux-x86_64/sysroot
# 关键：只用纯 --sysroot，不要写死 --target=aarch64。
# 写死 target 会让 bindgen 把所有架构的 JSValue 都生成成 64 位布局，
# 交叉编译 armv7(32位) 时 rquickjs-sys 的 NAN-boxing 位运算全部类型不匹配而失败。
# 纯 --sysroot 让 bindgen 按当前 CARGO target 自动判断指针宽度（与 CI android.yml 一致）。
export BINDGEN_EXTRA_CLANG_ARGS="--sysroot $SR"

# 以脚本所在目录为工程根，避免硬编码绝对路径
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
# 版本号同步：优先用命令行参数（如 ./build-android.sh 1.0.9），否则用环境变量
# APP_VERSION，再否则沿用 package.json 现值。getVersion() 读打包进 APK 的
# tauri.conf.json version，不同步的话软件内永远显示旧版本。
if [ -n "$1" ]; then
  VER="$1"
elif [ -n "$APP_VERSION" ]; then
  VER="${APP_VERSION#v}"
else
  VER="$(node -p "require('./package.json').version")"
fi
node scripts/sync-version.mjs "$VER"
echo "=== 环境 ==="
echo "工程: $ROOT"
echo "版本: $VER"
echo "NDK: $NDK"
echo "CC aarch64: $CC_aarch64_linux_android"

# --- 原生桥注入（横屏旋转 / 返回键 / 亮度音量 / 沉浸 / 导航栏高度）---
# 前端 lib/orientation.ts、tauriBridge.ts 等依赖 window.MuHaiAndroid，
# 这套桥由老仓库真机验证过的补丁打进 MainActivity。首次构建需先生成 Android 工程。
MAIN="src-tauri/gen/android/app/src/main/java/com/muhai/app/MainActivity.kt"
if [ ! -f "$MAIN" ]; then
  echo "=== 初始化 Tauri Android 工程 ==="
  npx tauri android init
fi
if [ -f "$MAIN" ]; then
  echo "=== 注入 MuHaiAndroid 原生桥 ==="
  python3 scripts/patch-mainactivity.py "$MAIN"
else
  echo "⚠ MainActivity.kt 未找到，跳过原生桥注入（真机横屏/返回可能不可用）"
fi

echo "=== 开始构建（双架构 universal：aarch64 + armv7 打进一个 APK）==="
# 不拆包：一个 APK 同时含 arm64-v8a + armeabi-v7a，适用手机 / 平板 / 电视；
# 剔除 i686/x86_64 模拟器架构以减小体积。优化沿用 profile.release 的 lto+strip。
npx tauri android build --apk --target aarch64 --target armv7
# 产物统一命名为 幕海-<版本>-Android-双架构.apk，归入 release/
node scripts/rename-builds.mjs android
