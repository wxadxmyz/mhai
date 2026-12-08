//! 网络抓取命令：fetchsource / fetchmedia / fetchtext / fetchimage。
//! 统一走全局 http_client 连接池，friendly_net_err 翻译底层错误。
//! 从 lib.rs 按职责拆分，逻辑零改动。
use crate::*;

// 方案C：由 Rust 后端代前端抓取外网 URL（含明文 http / 跨域源），
// 彻底绕开 WebView 前端的 CORS 与 Android 明文 HTTP 限制。
// 仅取文本并返回，解析逻辑仍在前端 sourceFetch 完成。
// UA 固定 okhttp：TVBox 生态（订阅/蜘蛛/jiemi 解密）普遍只对 okhttp UA 返回
// 真实内容，浏览器型 UA 会被反爬返回 HTML 占位页。调用方（TVBox 源/解密）
// 一律需要 okhttp，故无需在命令参数上暴露可覆盖项（避免 serde 属性作用域问题）。
// V3.3.5 B3：把 reqwest 底层错误翻译成用户可读的中文分类文案（附一行可操作建议），
// 不再让英文技术串（"error sending request for url (...)"）直接露给用户。
fn friendly_net_err(e: reqwest::Error) -> String {
    let s = e.to_string();
    if e.is_timeout() {
        "连接超时：源服务器长时间没有响应，请检查网络后重试，或更换其它源".into()
    } else if e.is_connect() {
        if s.contains("dns") || s.contains("lookup") || s.contains("resolve") {
            "域名解析失败：源地址可能已失效，请检查源地址或在设置里更换源".into()
        } else {
            "无法连接到源服务器：请检查网络是否可用、源地址是否正确".into()
        }
    } else {
        format!("网络请求失败：{}", s)
    }
}

#[tauri::command]
pub(crate) async fn fetchsource(url: String) -> Result<String, String> {
    let ua = "okhttp/4.10.0";
    let resp = http_client()
        .get(&url)
        .timeout(std::time::Duration::from_secs(30))
        .header("User-Agent", ua)
        .header("Accept", "*/*")
        .send()
        .await
        .map_err(friendly_net_err)?;
    let status = resp.status();
    // V3.3.5 B3：读响应体失败也给人话（旧版直接透传 reqwest 英文串）
    let text = resp
        .text()
        .await
        .map_err(|_| "读取源响应失败：连接中途断开，请重试".to_string())?;
    if !status.is_success() {
        // V3.3.5 B3：HTTP 错误带分类提示（404=地址失效，5xx=源服务器故障）
        let hint = if status.as_u16() == 404 {
            "源地址不存在或已下线"
        } else if status.is_server_error() {
            "源服务器故障，稍后重试或换源"
        } else {
            "源拒绝了本次请求"
        };
        return Err(format!("源返回错误：HTTP {}（{}）", status, hint));
    }
    Ok(text)
}

// V3.4.9：直播拉流后端代理。HLS.js 自定义 Loader 调用本命令拉 m3u8 / ts 分片。
// 既能带上频道自定义头（如 CCTV 源要求的 User-Agent: AptvPlayer-UA），
// 又不受 WebView 的 CORS 限制（WebView 的 JS fetch 对无 CORS 头的服务器会被拦 → 黑屏）。
// 返回 JSON：{ "data": base64(二进制), "url": 最终跳转后的 URL }。
// —— 后者用于 HLS.js 以最终 URL 为 base 解析 master playlist 里的相对路径 variant
//    （如 CCTV1 的 live.php 302 到 migu 后，variant 是相对路径 `01.m3u8?...`）。
#[tauri::command]
pub(crate) async fn fetchmedia(
    url: String,
    headers: Option<std::collections::HashMap<String, String>>,
    // V4.1.3 #7：新增 body 参数，支持 POST（已登录网盘文件列表等需带 JSON body 的 API）。
    // 前端不传则为 None，现有媒体代理调用不受影响。
    body: Option<String>,
) -> Result<String, String> {
    use base64::Engine;
    let mut req = if body.is_some() {
        http_client().post(&url)
    } else {
        http_client().get(&url)
    }
    .timeout(std::time::Duration::from_secs(30));
    let mut has_ua = false;
    if let Some(hs) = &headers {
        for (k, v) in hs {
            if k.eq_ignore_ascii_case("user-agent") {
                has_ua = true;
            }
            req = req.header(k.as_str(), v.as_str());
        }
    }
    if !has_ua {
        // 默认兜底 UA（与 fetchsource 一致），避免部分源对空 UA 拒连
        req = req.header("User-Agent", "okhttp/4.10.0");
    }
    req = req.header("Accept", "*/*");
    if let Some(b) = &body {
        req = req.header("Content-Type", "application/json").body(b.clone());
    }
    let resp = req.send().await.map_err(friendly_net_err)?;
    let status = resp.status();
    if !status.is_success() {
        let hint = if status.as_u16() == 404 {
            "源地址不存在或已下线"
        } else if status.is_server_error() {
            "源服务器故障，稍后重试或换源"
        } else {
            "源拒绝了本次请求"
        };
        return Err(format!("源返回错误：HTTP {}（{}）", status, hint));
    }
    // reqwest 默认跟随重定向（最多 10 次），resp.url() 即最终 URL（master 相对 variant 靠它解析）
    let final_url = resp.url().to_string();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(serde_json::json!({ "data": b64, "url": final_url }).to_string())
}

// V4.5.10 #弹幕：专用文本代理——decode 掉 B站 raw deflate 后回传 UTF-8 文本。
// 背景：B站 search/view/comment 接口无条件返回 Content-Encoding: deflate，但内容是
// **raw deflate**（无 zlib 头 0x78）。reqwest 的 deflate feature 用 ZlibDecoder（要带头），
// 解压失败 → fetchmedia 拿到的字节要么报错要么乱码 → 前端正则匹配不到 <d> 弹幕节点。
// 这里用一个「禁用自动解压」的 client 拿原始字节，再按 Content-Encoding 手动解压：
//   gzip   → GzDecoder
//   deflate→ 先试 raw DeflateDecoder（B站），失败再试 ZlibDecoder（标准站点兜底）
//   其余   → 原样按 UTF-8 解码
#[tauri::command]
pub(crate) async fn fetchtext(
    url: String,
    headers: Option<std::collections::HashMap<String, String>>,
) -> Result<String, String> {
    use flate2::read::{DeflateDecoder, GzDecoder, ZlibDecoder};
    use std::io::Read;

    // 禁用 reqwest 自动解压的专用 client（单例），保证拿到的是原始压缩字节
    static RAW_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    let client = RAW_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            // v1.0.18 第4条：统一 HTTP/1.1（fetchtext 弹幕/文本链路）。
            .http1_only()
            .no_gzip()
            .no_deflate()
            .no_brotli()
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    });

    let mut req = client.get(&url).timeout(std::time::Duration::from_secs(20));
    let mut has_ua = false;
    if let Some(hs) = &headers {
        for (k, v) in hs {
            if k.eq_ignore_ascii_case("user-agent") { has_ua = true; }
            req = req.header(k.as_str(), v.as_str());
        }
    }
    if !has_ua {
        req = req.header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36");
    }
    // 明确告诉上游不要压缩；即便 B站无视仍返回 deflate，下面按响应头手动解
    req = req.header("Accept-Encoding", "identity");

    let resp = req.send().await.map_err(friendly_net_err)?;
    if !resp.status().is_success() {
        return Err(format!("源返回错误：HTTP {}", resp.status().as_u16()));
    }
    let encoding = resp.headers()
        .get(reqwest::header::CONTENT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let raw = resp.bytes().await.map_err(|e| e.to_string())?;

    let text: String = if encoding.contains("gzip") {
        let mut d = GzDecoder::new(raw.as_ref());
        let mut out = Vec::new();
        d.read_to_end(&mut out).map_err(|e| format!("gzip 解压失败：{}", e))?;
        String::from_utf8_lossy(&out).into_owned()
    } else if encoding.contains("deflate") {
        // 优先 raw deflate（B站）：DeflateDecoder 就是无头 raw 流
        let mut d = DeflateDecoder::new(raw.as_ref());
        let mut out = Vec::new();
        match d.read_to_end(&mut out) {
            Ok(_) if !out.is_empty() => String::from_utf8_lossy(&out).into_owned(),
            _ => {
                // 兜底：标准 zlib deflate（部分站点带头）
                let mut d2 = ZlibDecoder::new(raw.as_ref());
                let mut out2 = Vec::new();
                d2.read_to_end(&mut out2).map_err(|e| format!("deflate 解压失败：{}", e))?;
                String::from_utf8_lossy(&out2).into_owned()
            }
        }
    } else if encoding.contains("br") {
        // brotli：reqwest 关了自动解压，这里没有 brotli 解码器；B站不会返回 br，原样 UTF-8 兜底
        String::from_utf8_lossy(raw.as_ref()).into_owned()
    } else {
        String::from_utf8_lossy(raw.as_ref()).into_owned()
    };
    Ok(text)
}


/// V3.3.7 七：由图片 URL 推出同域 Referer（scheme://host/）。
/// 多数图床的防盗链只校验 Referer 是否同域，用图片自己站点的根域最通用。
/// 解析失败时退回旧的固定值，保证行为不劣化。
fn image_referer(url: &str) -> String {
    let mut parts = url.splitn(2, "://");
    let scheme = parts.next().unwrap_or("https");
    if let Some(rest) = parts.next() {
        let host = rest.split('/').next().unwrap_or("").split('?').next().unwrap_or("");
        if !host.is_empty() {
            return format!("{}://{}/", scheme, host);
        }
    }
    "https://cj.lziapi.com/".to_string()
}

// v2.7.0 图片代理：CMS 源（如量子）图床对 webview 的 Chrome UA 可能拒防盗链，
// 用 okhttp UA 拉图后返 base64 dataURL，前端 <img> 直接用 dataURL 显示，绕过
// webview CORS/防盗链/UA 检测。
#[tauri::command]
pub(crate) async fn fetchimage(url: String) -> Result<String, String> {
    use base64::Engine;
    // V3.2.5 #4：豆瓣图床（*.doubanio.com）防盗链严格（Referer/UA 校验），
    // 用浏览器 UA + 豆瓣 Referer 才能取到图；其余源沿用 okhttp UA + lziapi Referer。
    let is_douban = url.contains("doubanio.com");
    // V3.3.1 Q2：超时 20s → 8s；V3.3.4：8s → 5s（实测正常封面 1-2s 内返回，
    // 5s 仍无响应的链路大概率已阻断，更早失败让位给 webview 原生加载与文字兜底）；
    // #5：客户端改用全局单例复用连接，超时按请求单独设置。
    let mut req = http_client().get(&url).timeout(std::time::Duration::from_secs(5));
    if is_douban {
        req = req
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
            .header("Accept", "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8")
            .header("Referer", "https://movie.douban.com/");
    } else {
        req = req
            .header("User-Agent", "okhttp/4.10.0")
            .header("Accept", "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8")
            // V3.3.7 七：Referer 由「固定写死 cj.lziapi.com」改为「跟随图片自身域名」。
            // 根因：多数图床只校验 Referer 是否同域，跨域 Referer 一律 403 ——
            // 这正是 LZ 系等第三方图床「代理 + webview 原生两级加载都失败、只剩空白卡」的原因。
            .header("Referer", image_referer(&url));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("图片请求失败：HTTP {}", status));
    }
    let ct = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{};base64,{}", ct, b64))
}