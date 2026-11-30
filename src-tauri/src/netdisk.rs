//! 网盘登录原生能力：App 内 WebView + 桌面 UA + 注入抓 token 脚本。
//! 负责阿里 refresh_token / 夸克 / UC / 百度 / 迅雷 的登录态获取与回传。
//! 从 lib.rs 按职责拆分，逻辑零改动。
use super::*;

// V3.7.8 #2/#5：网盘登录——App 内 WebView + 桌面 UA + 注入返回/抓 token 脚本。
// 解决 system browser 打开夸克/UC 被重定向到下载页、且无返回按钮的问题。
#[derive(Clone)]
struct NetdiskLoginState {
    original_ua: String,
    back_url: String,
    provider: String,
}

static NETDISK_LOGIN_STATE: OnceLock<Mutex<Option<NetdiskLoginState>>> = OnceLock::new();

// P1：保存注入脚本，供每次页面加载完成时重新注入（解决夸克整页跳转后按钮/token 消失）
static ND_SCRIPT: Mutex<Option<String>> = Mutex::new(None);
// P3：登录抓到的 token 暂存在 Rust 侧（不再塞进 URL），由前端 take_netdisk_token 主动取
static PENDING_ND: Mutex<Option<(String, String)>> = Mutex::new(None); // (provider, token)
// V4.1.5 ②：流程代际计数器。每次 open_netdisk_login 自增；注入循环每次 tick 校验，
// 再次打开另一网盘时，旧流程的循环立即退出，避免旧循环误调 netdisk_finalize 清空新流程状态导致闪退。
static ND_EPOCH: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

const DESKTOP_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

#[cfg(target_os = "android")]
fn webview_ua(
    webview: &tauri::webview::PlatformWebview,
    new_ua: Option<String>,
) -> Result<Option<String>, String> {
    use jni::objects::{JString, JValue};
    let (tx, rx) = std::sync::mpsc::channel::<Result<Option<String>, String>>();
    let new_ua = new_ua.map(|s| s.to_string());
    webview.jni_handle().exec(move |env, _, wv| {
        let res = (|| -> Result<Option<String>, jni::errors::Error> {
            let settings = env
                .call_method(wv, "getSettings", "()Landroid/webkit/WebSettings;", &[])?
                .l()?;
            if let Some(ua) = new_ua {
                let ua_jstring = env.new_string(ua.as_str())?;
                env.call_method(
                    settings,
                    "setUserAgentString",
                    "(Ljava/lang/String;)V",
                    &[JValue::Object(&*ua_jstring)],
                )?;
                Ok(None)
            } else {
                let ua_jstring = env
                    .call_method(settings, "getUserAgentString", "()Ljava/lang/String;", &[])?
                    .l()?;
                // 必须先把 JString 绑到具名变量：get_string 返回的 JavaStr 持有 &JString 引用，
                // 临时值会在语句结束被释放，导致 "temporary value dropped while borrowed"。
                let ua_string = JString::from(ua_jstring);
                let java_str = env.get_string(&ua_string)?;
                // jni 0.21.1 的 JavaStr 有 From<JavaStr> for String，直接消费转成 String。
                let ua: String = java_str.into();
                Ok(Some(ua))
            }
        })()
        .map_err(|e| e.to_string());
        let _ = tx.send(res);
    });
    rx.recv().map_err(|e| e.to_string())?
}

/// P2：JNI 实测状态栏高度。外站登录页没有 viewport-fit=cover，env(safe-area-inset-top)
/// 取不到，故走 Android Resources。
/// V4.1.4 ③：同时返回 (物理px, CSS px)。CSS px = 物理px / DisplayMetrics.density，
/// 由原生直接算好，避免 JS 侧除 devicePixelRatio 在桌面 UA 下漂移导致顶栏错位。
/// 取不到时返回 (0,0)（顶栏贴顶，与不测量时表现一致，不退化）。
#[cfg(target_os = "android")]
fn status_bar_metrics(webview: &tauri::webview::PlatformWebview) -> (f64, f64) {
    use jni::objects::JValue;
    let (tx, rx) = std::sync::mpsc::channel::<(f64, f64)>();
    webview.jni_handle().exec(move |env, activity, _wv| {
        let res = (|| -> Result<(f64, f64), jni::errors::Error> {
            // activity.getResources()
            let resources = env
                .call_method(activity, "getResources", "()Landroid/content/res/Resources;", &[])?
                .l()?;
            // DisplayMetrics.density：1.0 = mdpi，3.0 = xxhdpi（与 devicePixelRatio 同一量纲）
            let density = (|| -> Result<f64, jni::errors::Error> {
                let dm = env
                    .call_method(
                        &resources,
                        "getDisplayMetrics",
                        "()Landroid/util/DisplayMetrics;",
                        &[],
                    )?
                    .l()?;
                let d = env.get_field(&dm, "density", "F")?.f()?;
                Ok(d as f64)
            })()
            .unwrap_or(0.0);
            let name_j = env.new_string("status_bar_height")?;
            let dimen_j = env.new_string("dimen")?;
            let android_j = env.new_string("android")?;
            let id = env
                .call_method(
                    &resources,
                    "getIdentifier",
                    "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)I",
                    &[
                        JValue::Object(&*name_j),
                        JValue::Object(&*dimen_j),
                        JValue::Object(&*android_j),
                    ],
                )?
                .i()?;
            if id <= 0 {
                return Ok((24.0 * 3.0, if density > 0.5 { 24.0 } else { 0.0 }));
            }
            let px = env
                .call_method(&resources, "getDimensionPixelSize", "(I)I", &[JValue::Int(id)])?
                .i()?;
            let css = if density > 0.5 {
                (px as f64) / density
            } else {
                0.0
            };
            Ok((px as f64, css))
        })()
        .unwrap_or((0.0, 0.0));
        let _ = tx.send(res);
    });
    rx.recv().unwrap_or((0.0, 0.0))
}

/// V4.1.4 ③：把系统真实状态栏高度（CSS px）交给前端，作为 --sat 的权威值。
/// 背景：--sat 原来只靠探针量 env(safe-area-inset-top)，冷启动能测到、从网盘页(外域)
/// 导航回本地页时首帧量到 0 → 落到 28px 兜底，两次数值不一致，表现为"返回首页后顶栏被
/// 通知栏压住"。改用系统值后两条路径拿到同一个数，不再漂移。
/// 非 Android 返回 0（前端继续用 env()/兜底）。
#[tauri::command]
pub(crate) async fn safe_area_top(app: tauri::AppHandle) -> Result<f64, String> {
    #[cfg(target_os = "android")]
    {
        let window = app.get_webview_window("main").ok_or("找不到主窗口")?;
        let (tx, rx) = std::sync::mpsc::channel::<f64>();
        let _ = window.with_webview(move |wv| {
            let (_, css) = status_bar_metrics(&wv);
            let _ = tx.send(css);
        });
        Ok(rx.recv().unwrap_or(0.0))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(0.0)
    }
}

/// 在 App 内 WebView 打开网盘登录页。
/// Android 下会强制设置桌面 UA，避免官网返回下载页；注入的 JS 负责添加返回按钮并抓取 token。
#[tauri::command]
pub(crate) async fn open_netdisk_login(
    app: tauri::AppHandle,
    url: String,
    back_url: String,
    provider: String,
    capture_script: String,
) -> Result<Option<NetdiskLoginResult>, String> {
    // V4.1.6 A：Android 由独立原生 NetdiskLoginActivity（自己的 WebView + 原生顶栏）接管登录，
    // 主 WebView 不被导航，返回登录页不会整页重载（"重启"）。命令在用户关闭登录页后返回 token。
    #[cfg(target_os = "android")]
    {
        return android_open_netdisk_login(&app, &url, &provider, &capture_script).await;
    }
    let state = NETDISK_LOGIN_STATE.get_or_init(|| Mutex::new(None));
    let window = app.get_webview_window("main").ok_or("找不到主窗口")?;

    // 先把 back_url 序列化为 JS 字面量（注入 __ND_BACK 用），必须在 move 进状态前完成，
    // 否则后面借用已 move 的值会触发 E0382。
    let back_json = serde_json::to_string(&back_url).unwrap_or_else(|_| "\"\"".to_string());

    // Android：读取并保存原 UA，再设成桌面 UA
    #[cfg(target_os = "android")]
    {
        let (tx1, rx1) = std::sync::mpsc::channel::<Result<Option<String>, String>>();
        window
            .with_webview(move |wv| {
                let r = webview_ua(&wv, None);
                let _ = tx1.send(r);
            })
            .map_err(|e| e.to_string())?;
        let original_ua = rx1.recv().map_err(|e| e.to_string())??;

        let (tx2, rx2) = std::sync::mpsc::channel::<Result<Option<String>, String>>();
        window
            .with_webview(move |wv| {
                let r = webview_ua(&wv, Some(DESKTOP_UA.to_string()));
                let _ = tx2.send(r);
            })
            .map_err(|e| e.to_string())?;
        rx2.recv().map_err(|e| e.to_string())??;

        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.replace(NetdiskLoginState {
            original_ua: original_ua.unwrap_or_default(),
            back_url,
            provider,
        });
    }
    // 非 Android：只保存状态，不改 UA
    #[cfg(not(target_os = "android"))]
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.replace(NetdiskLoginState {
            original_ua: String::new(),
            back_url,
            provider,
        });
    }

    // P2：测量状态栏高度（Android 经 JNI；非 Android 为 0），注入脚本据此把顶栏背景铺满状态栏
    // V4.1.4 ③：同时拿 CSS px（原生除 density），注入给 __ND_TOP_CSS 优先使用
    #[cfg(target_os = "android")]
    let (top_px, top_css): (f64, f64) = {
        let (tx, rx) = std::sync::mpsc::channel::<(f64, f64)>();
        let w = window.clone();
        let _ = w.with_webview(move |wv| {
            let r = status_bar_metrics(&wv);
            let _ = tx.send(r);
        });
        rx.recv().unwrap_or((0.0, 0.0))
    };
    #[cfg(not(target_os = "android"))]
    let (top_px, top_css): (f64, f64) = (0.0, 0.0);

    // P2：把状态栏高度常量前置进注入脚本，供 __ndEnsureBar 使用；并前置回跳地址 __ND_BACK
    // （back_json 已在 move 前计算，此处仅复用）
    // V4.1.4：const → var。本脚本每秒被重注入到同一文档，全局 `const` 重复声明会抛
    // SyntaxError 让整段脚本不执行（顶栏/token 抓取全失效）；`var` 重复声明安全，
    // 且会挂到 window 上（`window.__ND_BACK` 也能取到，与裸变量两种写法都兼容）。
    let capture_script = format!(
        "var __ND_TOP = {top_px};\nvar __ND_TOP_CSS = {top_css};\nvar __ND_BACK = {back_json};\n{capture_script}"
    );

    // P1：保存捕获脚本；夸克等会整页跳转子页，一次性注入会被销毁 → 返回键/token 丢失。
    // 改用 Rust 侧定时重注入（脚本幂等：__ndEnsureBar 自带存在性判断，setInterval 用
    // window.__ND_INTERVAL 防重复注册），导航后新文档也能重建捕获脚本。
    if let Ok(mut s) = ND_SCRIPT.lock() {
        *s = Some(capture_script.clone());
    }
    let ri_app = app.clone();
    let ri_script = capture_script.clone();
    // V4.1.5 ②：本流程代际；再次打开另一网盘时旧流程的循环凭此立即退出，避免误 finalize 新流程状态
    let my_epoch = ND_EPOCH.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        let mut ticks: u32 = 0;
        loop {
            // V4.1.5 ②：代际不符说明已有更新的网盘登录流程，本循环立即退出
            if ND_EPOCH.load(std::sync::atomic::Ordering::SeqCst) != my_epoch {
                break;
            }
            // 登录流程已结束（close_netdisk_login 清了状态）→ 退出，避免空转
            let active = NETDISK_LOGIN_STATE
                .get_or_init(|| Mutex::new(None))
                .lock()
                .map(|s| s.is_some())
                .unwrap_or(false);
            if !active || ticks > 3600 {
                break;
            }
            if let Some(w) = ri_app.get_webview_window("main") {
                let url = w.url().map(|u| u.to_string()).unwrap_or_default();
                let is_remote = url.contains("aliyundrive.com")
                    || url.contains("quark.cn")
                    || url.contains("uc.cn");
                if is_remote {
                    // 远程登录页：注入返回顶栏 + 抓 token 脚本（幂等：__ndEnsureBar 自带存在性判断）
                    let _ = w.eval(&ri_script);
                } else {
                    // V4.1.3 #4：已回本地页（如 hash 回跳带回 token），自动收尾：
                    // 清状态 + 恢复 UA + 停止注入，彻底避免首页残留顶栏、注入循环空转。
                    let _ = netdisk_finalize(&ri_app);
                    break;
                }
            }
            ticks += 1;
            tokio::time::sleep(std::time::Duration::from_millis(1000)).await;
        }
    });

    // 导航到登录页
    let target = url.parse().map_err(|e: url::ParseError| e.to_string())?;
    window.navigate(target).map_err(|e| e.to_string())?;

    // 立即注入一次（兜底；页面若尚未就绪，__ndEnsureBar/setInterval 仍会反复尝试）
    // V4.1.3 #4：仅对远程登录页注入，避免 navigate 尚未生效时往本地页误注入顶栏
    let url_now = window.url().map(|u| u.to_string()).unwrap_or_default();
    let is_remote_now = url_now.contains("aliyundrive.com")
        || url_now.contains("quark.cn")
        || url_now.contains("uc.cn");
    if is_remote_now {
        let _ = window.eval(&capture_script);
    }

    Ok(None)
}

/// V4.1.6 A：网盘登录结果（原生 Activity 回传）。
#[derive(serde::Serialize)]
pub(crate) struct NetdiskLoginResult {
    provider: String,
    token: String,
}

/// V4.1.6 A：Android 专用——启动原生 NetdiskLoginActivity 承载登录，并轮询结果文件拿回 token。
#[cfg(target_os = "android")]
async fn android_open_netdisk_login(
    app: &tauri::AppHandle,
    url: &str,
    provider: &str,
    script: &str,
) -> Result<Option<NetdiskLoginResult>, String> {
    // 结果文件：放在应用私有 files 目录，Rust 与 Kotlin 两侧都用同一路径（由 Rust 算出后传给 Activity）。
    let result_path = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("netdisk_login_result.json");
    // 清掉上一次残留，避免读到旧结果
    let _ = std::fs::remove_file(&result_path);

    // 经主 WebView 的 JNI 句柄启动原生 Activity（setClassName + startActivity）
    let window = app.get_webview_window("main").ok_or("找不到主窗口")?;
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    let url_s = url.to_string();
    let prov_s = provider.to_string();
    let script_s = script.to_string();
    let path_s = result_path.to_string_lossy().to_string();
    window
        .with_webview(move |wv| {
            wv.jni_handle().exec(move |env, activity, _wv| {
                let r = android_launch_netdisk_login(env, &activity, &url_s, &prov_s, &script_s, &path_s);
                let _ = tx.send(r);
            });
        })
        .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())??;

    // 轮询结果文件（Activity 关闭时写入）：canceled → None；含 token → 返回。超时 7.5 分钟兜底。
    let deadline = tokio::time::Instant::now() + tokio::time::Duration::from_secs(450);
    loop {
        if tokio::time::Instant::now() >= deadline {
            let _ = std::fs::remove_file(&result_path);
            return Ok(None);
        }
        if let Ok(content) = std::fs::read_to_string(&result_path) {
            let c = content.trim();
            if !c.is_empty() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(c) {
                    let _ = std::fs::remove_file(&result_path);
                    if v.get("canceled").and_then(|x| x.as_bool()).unwrap_or(false) {
                        return Ok(None);
                    }
                    if let (Some(p), Some(t)) = (
                        v.get("provider").and_then(|x| x.as_str()),
                        v.get("token").and_then(|x| x.as_str()),
                    ) {
                        return Ok(Some(NetdiskLoginResult {
                            provider: p.to_string(),
                            token: t.to_string(),
                        }));
                    }
                }
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
}

/// V4.1.6 A：用 JNI 在 Android 主线程启动 NetdiskLoginActivity，并传入登录页地址/注入脚本/结果文件路径。
#[cfg(target_os = "android")]
fn android_launch_netdisk_login(
    env: &mut jni::JNIEnv,
    activity: &jni::objects::JObject,
    url: &str,
    provider: &str,
    script: &str,
    result_path: &str,
) -> Result<(), String> {
    use jni::objects::JValue;
    use jni::objects::JObject;
    use jni::JNIEnv;
    let intent_cls = env
        .find_class("android/content/Intent")
        .map_err(|e| format!("find Intent: {e}"))?;
    let intent = env
        .new_object(&intent_cls, "()V", &[])
        .map_err(|e| format!("new Intent: {e}"))?;

    // setClassName(包名, 全类名) 避免显式构造 JClass
    let pkg_val = env
        .call_method(activity, "getPackageName", "()Ljava/lang/String;", &[])
        .map_err(|e| format!("getPackageName: {e}"))?;
    let pkg_obj = pkg_val
        .l()
        .map_err(|e| format!("pkg obj: {e}"))?;
    let cls_name = env
        .new_string("com.muhai.app.NetdiskLoginActivity")
        .map_err(|e| format!("cls name: {e}"))?;
    env.call_method(
        &intent,
        "setClassName",
        "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/Intent;",
        &[JValue::Object(&pkg_obj), JValue::Object(&*cls_name)],
    )
    .map_err(|e| format!("setClassName: {e}"))?;

    // 字符串 extras
    let put = |env: &mut JNIEnv, intent: &JObject, key: &str, val: &str| -> Result<(), String> {
        let k = env.new_string(key).map_err(|e| format!("extra key: {e}"))?;
        let v = env.new_string(val).map_err(|e| format!("extra val: {e}"))?;
        env.call_method(
            intent,
            "putExtra",
            "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/Intent;",
            &[JValue::Object(&*k), JValue::Object(&*v)],
        )
        .map_err(|e| format!("putExtra: {e}"))?;
        Ok(())
    };
    put(env, &intent, "url", url)?;
    put(env, &intent, "provider", provider)?;
    put(env, &intent, "script", script)?;
    put(env, &intent, "result_path", result_path)?;

    env.call_method(
        activity,
        "startActivity",
        "(Landroid/content/Intent;)V",
        &[JValue::Object(&intent)],
    )
    .map_err(|e| format!("startActivity: {e}"))?;
    Ok(())
}

/// V4.1.3 #4：登录流程收尾——恢复原始 UA（仅 Android 且有记录时），并清理登录状态与注入脚本。
/// 供「注入循环检测到已回本地页」与「close_netdisk_login」共用，保证无论哪条路径都能干净收尾。
fn netdisk_finalize(app: &tauri::AppHandle) -> Result<(), String> {
    // 先取出原 UA（需在清空状态之前）
    let original_ua = {
        let state = NETDISK_LOGIN_STATE.get_or_init(|| Mutex::new(None));
        let s = state.lock().map_err(|e| e.to_string())?;
        s.as_ref().map(|st| st.original_ua.clone()).unwrap_or_default()
    };
    // Android：恢复原始 UA（登录时改成了桌面 UA）
    if !original_ua.is_empty() {
        #[cfg(target_os = "android")]
        {
            let original = original_ua.clone();
            let window = app.get_webview_window("main").ok_or("找不到主窗口")?;
            let (tx, rx) = std::sync::mpsc::channel::<Result<Option<String>, String>>();
            window
                .with_webview(move |wv| {
                    let r = webview_ua(&wv, Some(original));
                    let _ = tx.send(r);
                })
                .map_err(|e| e.to_string())?;
            rx.recv().map_err(|e| e.to_string())??;
        }
    }
    // 清理登录状态与注入脚本，避免残留监听器继续往页面注入
    if let Ok(mut s) = NETDISK_LOGIN_STATE.get_or_init(|| Mutex::new(None)).lock() {
        *s = None;
    }
    if let Ok(mut s) = ND_SCRIPT.lock() {
        *s = None;
    }
    Ok(())
}

/// 网盘登录结束：保存 token（兼容旧通道）、重置 UA、跳转回 App。
#[tauri::command]
pub(crate) async fn close_netdisk_login(app: tauri::AppHandle, token: Option<String>) -> Result<(), String> {
    // 先读回跳地址与 provider（netdisk_finalize 会清空状态，必须在之前读）
    let (back_url, provider) = {
        let state = NETDISK_LOGIN_STATE.get_or_init(|| Mutex::new(None));
        let s = state.lock().map_err(|e| e.to_string())?;
        let st = s.as_ref().ok_or("当前未处于网盘登录流程")?;
        (st.back_url.clone(), st.provider.clone())
    };

    // 暂存 token（兼容旧通道；新通道走 hash 回跳，Rust 不再依赖此暂存）
    if let Some(t) = &token {
        if let Ok(mut g) = PENDING_ND.lock() {
            *g = Some((provider.clone(), t.clone()));
        }
    }

    // V4.1.3 #4：统一收尾（恢复 UA + 清状态 + 清注入脚本）
    netdisk_finalize(&app)?;

    // 直接导航回干净的 back_url（hash 路由已在 JS 侧保留）
    let window = app.get_webview_window("main").ok_or("找不到主窗口")?;
    let target = back_url.parse().map_err(|e: url::ParseError| e.to_string())?;
    window.navigate(target).map_err(|e| e.to_string())?;
    Ok(())
}

/// P3：前端在 App 顶层消费登录抓到的 token（Rust 侧暂存，取走即清空）。
#[tauri::command]
pub(crate) fn take_netdisk_token() -> Option<(String, String)> {
    PENDING_ND.lock().ok().and_then(|mut g| g.take())
}

// P2 原生能力层：注册系统插件（对话框/文件系统/通知/自启/全局快捷键），
// 并建立系统托盘。全局快捷键由前端通过 @tauri-apps JS 插件调用，