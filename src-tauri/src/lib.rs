#![cfg_attr(all(not(debug_assertions), windows), windows_subsystem = "windows")]

use tauri::Manager;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};

#[cfg(desktop)]
use tauri::tray::TrayIconBuilder;

// v2.3.0 统一 JS 沙箱引擎（幕海/律云共用）
mod js_engine;
// V3.6.0 drpy3 / drpy2 蜘蛛源引擎（影视仓生态的 JS 规则源）
mod drpy3;
// 4kvm 播放签名桥（WASM 自定义哈希，JS 沙箱无法复现）
mod vm4k_sign;
// V3.6.8：本地流式媒体代理的运行时诊断（真机排障用，环形缓冲 + 累计计数）
mod probe;

// V3.3.1 #5：全局复用的 HTTP 客户端（连接池）。
// 旧实现里 fetchsource / fetchimage 每次调用都 Client::builder().build() 新建一个客户端，
// 客户端不复用 = 连接池不复用 = 每个请求都要重走 DNS + TCP + TLS 握手。首页二十多张封面
// 就是二十多次完整握手，点详情、解析播放地址又各来一轮，是"点什么都慢"的主因之一。
// 这里改成进程内单例：连接常驻复用，超时改为按请求单独设置（各自业务需要不同时长）。
use std::sync::{Mutex, OnceLock};

// V3.6.5：本地流式媒体代理所需依赖（根治播放卡顿/转圈，替代 fetchmedia 的 base64 全量过桥）
use std::convert::Infallible;
use std::net::TcpListener as StdTcpListener;
use bytes::Bytes;
use futures_util::StreamExt;
use http_body::Frame;
use http_body_util::{BodyExt, Empty, Full, StreamBody};
use http_body_util::combinators::BoxBody;
use hyper::service::service_fn;
use hyper::body::Incoming;
use hyper::{Method, Request, Response};
use hyper_util::rt::TokioIo;
use tokio::net::TcpListener as TokioTcpListener;


// ===== 按职责拆分的业务模块（详见各文件头注释）=====
mod netdisk;
mod push;
mod dlna;
mod net {
    pub mod fetch;
    pub mod media_proxy;
}
// 命令重导出：generate_handler! 在本文件，需要这些函数在当前模块可见。
// 显式列名（不用 glob），避免连 #[tauri::command] 生成的隐藏宏符号一起导入。
pub(crate) use dlna::{castvideo, dlnascan};
pub(crate) use net::fetch::{fetchimage, fetchmedia, fetchsource, fetchtext};
pub(crate) use net::media_proxy::{
    media_proxy_port, proxy_probe_clear, proxy_probe_set_recording, proxy_probe_snapshot,
};
pub(crate) use netdisk::{close_netdisk_login, open_netdisk_login, safe_area_top, take_netdisk_token};
pub(crate) use push::{poll_push_result, start_push_listener, stop_push_listener};

pub(crate) fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            // v1.0.18 第4条：统一 HTTP/1.1 —— 媒体代理(media_proxy)/fetchtext/fetchmedia 都走这个
            // 客户端；CCTV 等站点在 HTTP/2 下返回 stream CANCEL/空 content，强制 1.1 修复。
            .http1_only()
            // 空闲连接保留 90s，单 host 最多 8 条，够首页一屏封面并发复用
            .pool_idle_timeout(std::time::Duration::from_secs(90))
            .pool_max_idle_per_host(8)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                None,
            ))
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            // V4.3.6：暂不注册 updater 插件。tauri.conf.json 未提供 plugins.updater
            // 配置，注册会在启动时反序列化 null 失败并 panic（退出码 101），而发布版
            // 是 GUI 子系统程序，panic 不弹窗、不留事件日志，表现为「装得上打不开」。
            // 待补齐 endpoints + 签名公钥后再恢复自动更新。
            .setup(|app| {
                build_tray(app)?;
                Ok(())
            });
    }

    builder
        .invoke_handler(tauri::generate_handler![
            fetchsource,
            fetchimage,
            fetchmedia,
            fetchtext,
            media_proxy_port,
            // V3.6.8：媒体代理运行时诊断（真机排障，设置 → 开发者调试）
            proxy_probe_snapshot,
            proxy_probe_clear,
            proxy_probe_set_recording,
            spiderrun,
            drpy3run,
            dlnascan,
            castvideo,
            clear_webview_cache,
            // V1.0.21 第12条：源快照原生读写（绕开 plugin-fs 写 AppConfig 失败）
            save_sources_snapshot,
            read_sources_snapshot,
            // V3.7.8：网盘登录走 App 内 WebView + 桌面 UA + 注入返回/抓 token 脚本
            open_netdisk_login,
            close_netdisk_login,
            // P3：前端在 App 顶层主动取出登录抓到的 token（Rust 侧暂存）
            take_netdisk_token,
            // V4.1.4 ③：系统真实状态栏高度（CSS px），作为 --sat 权威值，冷启动/网盘返回同一数值
            safe_area_top,
            // V4.3.4：电视端扫码添加源 / 远程搜索 局域网接收后端（原风险清单 #4 补全）
            start_push_listener,
            poll_push_result,
            stop_push_listener
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

// spider 引擎命令（顶层暴露，供前端 js.ts invoke('spiderrun') 调用）。
// 实际逻辑在 js_engine::spiderrun（QuickJS 沙箱执行），此处仅作顶层命令封装，
// 以满足 Tauri v2 ACL 对应用自定义命令的权限标识要求。
#[tauri::command]
async fn spiderrun(payload: js_engine::SpiderCall) -> Result<String, String> {
    // V3.3.5 B1：QuickJS 执行是 CPU 密集的同步代码，直接在 async 上下文里跑会占死
    // tokio worker 线程——多源聚合搜索期间其它 invoke（fetchimage/fetchsource）全部排队卡顿。
    // 用 spawn_blocking 把 JS 执行挪到专用阻塞线程池，异步线程池保持畅通。
    let result = tokio::task::spawn_blocking(move || js_engine::spiderrun(payload))
        .await
        .map_err(|e| format!("spider 执行线程异常：{}", e))?;
    result
}

// V3.6.0 drpy3 引擎命令（前端 js.ts 对 drpy2/drpy3 规则源走这一路）。
// 与 spiderrun 同构：QuickJS 是同步 CPU 密集执行，必须挪到阻塞线程池，
// 否则多源聚合搜索期间会占死 tokio worker，其它 invoke 全部排队卡顿。
#[tauri::command]
async fn drpy3run(payload: drpy3::Drpy3Call) -> Result<String, String> {
    tokio::task::spawn_blocking(move || drpy3::drpy3run(payload))
        .await
        .map_err(|e| format!("drpy3 执行线程异常：{}", e))?
}

// V1.0.21 第12条：源快照原生读写。绕开 @tauri-apps/plugin-fs 的 AppConfig baseDir 解析
// （真机实测 plugin-fs 写 AppConfig 从来没成功过，原生文件一直 0 字节/1970），
// 直接用 Rust std::fs + app_config_dir() 硬编码路径写，失败如实返回 Err 让前端可见。
#[tauri::command]
fn save_sources_snapshot(app: tauri::AppHandle, json: String) -> Result<(), String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("获取 AppConfig 目录失败：{}", e))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建配置目录失败：{}", e))?;
    let file = dir.join("sources-persist.json");
    // 原子写：先写临时文件再 rename，避免写一半被杀进程留下半截 JSON
    let tmp = dir.join("sources-persist.json.tmp");
    std::fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写临时文件失败：{}", e))?;
    std::fs::rename(&tmp, &file).map_err(|e| format!("重命名快照失败：{}", e))?;
    // 写后读回校验：确认真的落盘、内容非空
    let back = std::fs::read_to_string(&file).map_err(|e| format!("写后读回失败：{}", e))?;
    if back.is_empty() {
        return Err("写后读回为空".into());
    }
    Ok(())
}

#[tauri::command]
fn read_sources_snapshot(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("获取 AppConfig 目录失败：{}", e))?;
    let file = dir.join("sources-persist.json");
    match std::fs::read_to_string(&file) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读快照失败：{}", e)),
    }
}

// 清除 WebView 全部浏览数据（HTTP 缓存 / 本地存储 / 应用缓存等）。
// 供前端"清除缓存 / 重置 APP"调用，使下次加载强制重新拉取 APK 内打包的最新前端资源，
// 根治"APK 升了但前端还是旧壳"的问题。
#[tauri::command]
async fn clear_webview_cache(_app: tauri::AppHandle) -> Result<(), String> {
    // v3.2.0 ⑪：改为 no-op。原先调 clear_all_browsing_data() 会清掉 WebView 全部数据，
    // 在部分 ROM 上导致 App 被系统回收（表现为"清完回到桌面"）。
    // 缓存清理改由前端负责（清 localStorage/sessionStorage/ProxiedImg 缓存），见 SettingsPage.clearCache。
    Ok(())
}

#[cfg(desktop)]
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "隐藏到托盘", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide, &PredefinedMenuItem::separator(app)?, &quit])?;
    let _tray = TrayIconBuilder::with_id("main-tray")
        .icon(app.default_window_icon().unwrap().clone())
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
            "hide" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}
