//! 本地流式媒体代理：127.0.0.1 临时端口承接 WebView 媒体请求，向真实源流式拉取。
//! 含 m3u8 相对路径重写、HTTP Range、诊断命令与单测。
//! 从 lib.rs 按职责拆分，逻辑零改动。
use crate::*;

// ─────────────────────────────────────────────────────────────
// V3.6.5：本地流式媒体代理（根治播放卡顿 / 转圈）
// ─────────────────────────────────────────────────────────────
// 旧 fetchmedia 把整段响应（m3u8 主/子清单、ts 分片、甚至 mp4 直链）完整读进内存、base64
// 编码、再整段 JSON 回传前端，前端再 atob 解码交给 hls.js。HLS 每播一个分片都走一遍这个完整
// 往返，hls.js 没法高效预取。表现：master playlist 到了但首片迟迟不回 → loadedmetadata 不触发 →
// 画面一直转圈；苹果源高码率分片（1~4MB）播完缓冲里那 2 秒、下一片还在过桥 → 「播 2 秒卡好久」。
//
// 新方案：在 127.0.0.1 临时端口起一个轻量 HTTP server，承接 WebView 的媒体请求，向真实源
// 「流式」拉取并直接 pipe 回 <video>/hls.js，支持 HTTP Range（mp4 拖动 / 分片续传）。
// 这样 hls.js 可边下边播、正常预取；mp4 支持 range seek；防盗链头照样能带。

static PROXY_PORT: OnceLock<u16> = OnceLock::new();

/// 返回本地流式代理监听端口（首次调用时启动 server）。前端拿到端口后把所有媒体 URL 改写为
/// `http://127.0.0.1:<port>/proxy?url=<真实地址>&referer=&ua=` 再交给 <video>/hls.js。
#[tauri::command]
pub(crate) fn media_proxy_port() -> u16 {
    *PROXY_PORT.get_or_init(|| {
        let listener = StdTcpListener::bind("127.0.0.1:0").expect("bind media proxy port");
        listener.set_nonblocking(true).ok();
        let port = listener.local_addr().unwrap().port();
        tauri::async_runtime::spawn(serve_proxy(listener));
        port
    })
}

async fn serve_proxy(std_listener: StdTcpListener) {
    let listener = match TokioTcpListener::from_std(std_listener) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("media proxy listener init failed: {e}");
            return;
        }
    };
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let io = TokioIo::new(stream);
                tokio::spawn(async move {
                    let _ = hyper::server::conn::http1::Builder::new()
                        .serve_connection(io, service_fn(proxy_handler))
                        .await;
                });
            }
            // V3.6.7 修复：原来这里是 break —— 单次 accept 错误（客户端刚连上就断开、
            // 连接数瞬时打满等）会让整个代理循环退出，而 PROXY_PORT 是 OnceLock 不会重置，
            // 前端继续拿这个死端口请求 → 表现为「一直转圈」且无法自愈。
            // 改为：短暂退避后继续循环。EMFILE（句柄耗尽）退避久一点，给系统回收时间。
            Err(e) => {
                let backoff = if e.raw_os_error() == Some(24) {
                    // EMFILE: Too many open files
                    std::time::Duration::from_millis(500)
                } else {
                    std::time::Duration::from_millis(50)
                };
                eprintln!("media proxy: accept 失败({e})，{backoff:?} 后继续");
                tokio::time::sleep(backoff).await;
            }
        }
    }
}

// 代理统一响应体类型：流式 / 空 / 小文本都用 BoxBody 统一，便于函数返回单一类型
type ProxyBody = BoxBody<Bytes, Box<dyn std::error::Error + Send + Sync>>;

fn empty_proxy_body() -> ProxyBody {
    Empty::<Bytes>::new()
        .map_err(|e: Infallible| -> Box<dyn std::error::Error + Send + Sync> { e.into() })
        .boxed()
}
fn text_proxy_body(s: String) -> ProxyBody {
    Full::new(Bytes::from(s))
        .map_err(|e: Infallible| -> Box<dyn std::error::Error + Send + Sync> { e.into() })
        .boxed()
}
fn full_proxy_body(b: Bytes) -> ProxyBody {
    Full::new(b)
        .map_err(|e: Infallible| -> Box<dyn std::error::Error + Send + Sync> { e.into() })
        .boxed()
}

/// V3.6.6 A2：把 m3u8 文本里的**相对路径**补全为上游绝对地址。
///
/// 需要处理两类：
///   1. 标签属性里的 URI —— `#EXT-X-KEY:...URI="enc.key"`、`#EXT-X-MAP:URI="init.mp4"`
///   2. 纯路径行 —— 分片地址（ts/m4s/aac 等），以及 master playlist 的变体地址
///
/// base 取「跟随重定向后的最终 URL」，保证 `new URL(rel, base)` 的目录语义正确
/// （如 base = `https://h/play/xxx/index.m3u8` → `enc.key` 解析为 `https://h/play/xxx/enc.key`）。
/// 已经是绝对地址（http/https）或 data:/blob: 的保持不变。
fn rewrite_m3u8_paths(text: &str, base: &str) -> String {
    // 手工按 base 的目录部分拼接，避免依赖额外 crate；query/锚点保留
    let base_dir = match base.rfind('/') {
        Some(i) => &base[..=i],
        None => base,
    };
    let absolutize = |rel: &str| -> String {
        let r = rel.trim();
        if r.is_empty()
            || r.starts_with("http://")
            || r.starts_with("https://")
            || r.starts_with("data:")
            || r.starts_with("blob:")
            || r.starts_with("//")
        {
            return rel.to_string(); // 绝对地址 / 协议相对 / 内联数据，原样返回
        }
        if let Some(stripped) = r.strip_prefix('/') {
            // 站点绝对路径：接在 scheme://host 之后
            if let Some(scheme_end) = base.find("://") {
                let host_end = base[scheme_end + 3..]
                    .find('/')
                    .map(|i| scheme_end + 3 + i)
                    .unwrap_or(base.len());
                return format!("{}/{}", &base[..host_end], stripped);
            }
        }
        format!("{}{}", base_dir, r)
    };

    let mut out = String::with_capacity(text.len() + 64);
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\r', '\n']);
        let newline = &line[trimmed.len()..];
        let t = trimmed.trim_start();
        // 1) 标签里的 URI="..."
        if t.starts_with('#') {
            if let Some(pos) = t.find("URI=\"") {
                let head = &t[..pos + 5];
                let rest = &t[pos + 5..];
                if let Some(end) = rest.find('"') {
                    let rel = &rest[..end];
                    let abs = absolutize(rel);
                    out.push_str(head);
                    out.push_str(&abs);
                    out.push_str(&rest[end..]);
                    out.push_str(newline);
                    continue;
                }
            }
            // 其它注释行原样保留
            out.push_str(trimmed);
            out.push_str(newline);
            continue;
        }
        // 2) 纯路径行（跳过空行）
        if t.is_empty() {
            out.push_str(trimmed);
            out.push_str(newline);
            continue;
        }
        // 保留缩进，只替换路径本体
        let indent_len = trimmed.len() - t.len();
        out.push_str(&trimmed[..indent_len]);
        out.push_str(&absolutize(t));
        out.push_str(newline);
    }
    out
}

/// V3.6.9（二修）：Range 请求分类。
///
/// ## 逐版演进与真机证据
///
/// **v3.6.7**：把 `Range` 头一律丢掉 → hls.js 收不到它「预期」的响应，反复重发。
///
/// **v3.6.8**（**错误方案，已被证伪**）：把 `bytes=0-0` 判为「探测」，由代理自己回
/// 一个 1 字节的 206。真机 + 沙箱抓包（`verify206.js`）实测结论：
///
///   · 同一分片仍被重复请求 5 次（`eb56…fa.ts × 5`）；
///   · 出现 `mediaError / fragParsingError × 7` —— hls.js 把回给它的那 1 字节
///     **当成 TS 分片数据去解析**，解析失败 → 重试 → 再失败，死循环；
///   · 播放器 `readyState=0 / currentTime=0.00`。
///   · `Content-Range=null`（验证服务侧 bug，但足以说明链路没接通）。
///
/// 结论：**「回 1 字节 / 回一小段 206」不是正解**。读 hls.js 源码（`hls.js:31917`）确认：
///
/// ```js
/// initParams.headers.set('Range', 'bytes=' + context.rangeStart + '-' + String(context.rangeEnd - 1));
/// ```
///
/// 而 `context.rangeStart/rangeEnd` 默认是 `0/0`（`createLoaderContext` 里赋值），
/// 只有 `segment.byteRangeStartOffset/EndOffset` **是有限数**时才会被覆盖。
/// 抓包实测这两个字段**都是 `undefined`** —— 也就是说：
///
///   `bytes=0-0` 是 `'bytes=' + 0 + '-' + String(0 - 1)` 拼出来的**畸形头**，
///   它不代表「我要第 0 个字节」，而是 hls.js 在「没有 byteRange 信息」时发出的
///   一个语义未定义的请求。
///
/// ## 正解
///
/// **对这种畸形头（`start == 0 && end <= start`）不做任何特殊处理，当它不存在**，
/// 让代理照常返回 **200 + 完整分片体**。hls.js 拿到完整数据后不会再重试。
/// 真正需要透传的只有「前进型的大窗口」（拖动、`rangeStart>0` 的预取）。
///
/// ## 分类
///
///   · [`RangeKind::None`]         —— 无 Range / 畸形探测头（`bytes=0-0`），**回全量 200**
///   · [`RangeKind::Forward`]      —— 真实预取 / 拖动。原样透传给上游
///   · [`RangeKind::Invalid`]      —— 多区间或非法格式。不透传，退回完整资源（最安全）
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum RangeKind {
    None,
    Forward,
    Invalid,
}

/// 小于该字节数、且 `start == 0` 的窗口，视为「畸形探测头」，按无 Range 处理。
/// 真实分片预取远大于 1KB（几百 KB ~ 1MB），不会误伤。
const PREFETCH_MIN: u64 = 1024;

/// 解析 Range 头，返回 (分类, 起, 止)。
fn parse_range(raw: &str) -> (RangeKind, Option<u64>, Option<u64>) {
    let raw = raw.trim();
    if raw.is_empty() {
        return (RangeKind::None, None, None);
    }
    let Some(spec) = raw.strip_prefix("bytes=") else {
        return (RangeKind::Invalid, None, None);
    };
    let spec = spec.trim();
    // 多区间（bytes=0-1,5-6）一律不透传：上游对多区间的回应是 multipart，hls.js 处理不了
    if spec.contains(',') {
        return (RangeKind::Invalid, None, None);
    }
    let Some((s, e)) = spec.split_once('-') else {
        return (RangeKind::Invalid, None, None);
    };
    let Ok(start) = s.trim().parse::<u64>() else {
        return (RangeKind::Invalid, None, None);
    };
    let end_str = e.trim();
    if end_str.is_empty() {
        // bytes=N- 开放区间：N==0 时等价于「整个资源」，按无 Range 处理；
        // N>0 才是真正的前进型预取/拖动，透传。
        return if start == 0 {
            (RangeKind::None, None, None)
        } else {
            (RangeKind::Forward, Some(start), None)
        };
    }
    let Ok(end) = end_str.parse::<u64>() else {
        return (RangeKind::Invalid, None, None);
    };
    // ── 核心修复（V3.6.9 二修）───────────────────────────────────────────
    // `bytes=0-0`（start==0 且 end<=start）是 hls.js 在缺少 byteRange 信息时
    // 拼出的畸形头，语义未定义。**当作无 Range 处理，回全量 200**，
    // 否则会把 1 字节当分片数据喂给 hls.js，触发 fragParsingError。
    if start == 0 && end <= start {
        return (RangeKind::None, None, None);
    }
    if end < start {
        return (RangeKind::Invalid, None, None);
    }
    let len = end - start + 1;
    if len >= PREFETCH_MIN {
        (RangeKind::Forward, Some(start), Some(end))
    } else {
        // start>0 的小窗口（罕见）：既不透传也不自回 206，按全量处理最安全。
        (RangeKind::None, None, None)
    }
}

/// V3.6.7 兼容包装：仅判断是否需要透传给上游。
/// V3.6.9 起只有 Forward（前进型大窗口）才透传。
fn should_forward_range(raw: &str) -> bool {
    matches!(parse_range(raw).0, RangeKind::Forward)
}

async fn proxy_handler(req: Request<Incoming>) -> Result<Response<ProxyBody>, Infallible> {
    // V3.6.8：诊断信息从请求头里先取出来（req 后续会被 builder.send() 消费掉）。
    // 注：hyper 1.x 的 service_fn 拿不到 TCP peer 地址（需要自定义 MakeService 注入），
    // 而「WebView 有没有连上代理」已由 probe 的累计计数 TOTAL 回答，故此处不再尝试取 client IP。
    let probe_method = req.method().to_string();

    // url 只来自 query（App 自己拼），避免外部注入任意目标
    let q = req.uri().query().unwrap_or("");
    let params: std::collections::HashMap<String, String> =
        url::form_urlencoded::parse(q.as_bytes()).into_owned().collect();
    let target = match params.get("url") {
        Some(u) if !u.is_empty() => u.clone(),
        _ => {
            probe::record(probe::ProxyEvent {
                seq: 0,
                ts: 0,
                url: String::new(),
                method: probe_method.clone(),
                client: String::new(),
                status: 400,
                range: String::new(),
                fwd_range: String::new(),
                body_len: 0,
                m3u8: false,
                note: "缺少 url 参数".into(),
            });
            return Ok(Response::builder().status(400).body(empty_proxy_body()).unwrap());
        }
    };
    if !(target.starts_with("http://") || target.starts_with("https://")) {
        probe::record(probe::ProxyEvent {
            seq: 0,
            ts: 0,
            url: probe::truncate_url(&target),
            method: probe_method.clone(),
            client: String::new(),
            status: 400,
            range: String::new(),
            fwd_range: String::new(),
            body_len: 0,
            m3u8: false,
            note: "目标非 http(s)".into(),
        });
        return Ok(Response::builder().status(400).body(empty_proxy_body()).unwrap());
    }

    // 预检：放开跨域（部分 WebView / Safari 会先发 OPTIONS）
    if req.method() == Method::OPTIONS {
        probe::record(probe::ProxyEvent {
            seq: 0,
            ts: 0,
            url: probe::truncate_url(&target),
            method: "OPTIONS".into(),
            client: String::new(),
            status: 204,
            range: String::new(),
            fwd_range: String::new(),
            body_len: 0,
            m3u8: false,
            note: "CORS 预检".into(),
        });
        return Ok(Response::builder()
            .status(204)
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            .header("Access-Control-Allow-Headers", "*")
            .body(empty_proxy_body())
            .unwrap());
    }

    // V3.6.5：透传 Range（hls.js 分片预取 / mp4 拖动），并带上防盗链头
    //
    // ── Range 处理的三代演进（别再把前两代的做法改回去）──────────────────────
    //   V3.6.4 走 invoke('fetchmedia')，压根不带 Range，所以没事。
    //   V3.6.5 上代理后开始透传 Range。
    //   V3.6.7 发现「原样透传探测请求 → 上游回 1 字节 → hls.js 拿来解 TS 失败」，
    //          改成**丢弃**探测 Range，让上游回完整资源。
    //   V3.6.9 真机报告证明「丢弃」也不对：hls.js 期望一个 206 短响应，得到 200 完整响应
    //          后判定不符预期 → 重发探测 → 被丢弃 → 再重发……形成循环，表现仍是转圈，
    //          且白白整段拉取分片。
    //          正解：**代理自己如实回应探测**——它要 1 字节就给 1 字节合法 206。
    // ──────────────────────────────────────────────────────────────────────
    let mut builder = http_client().get(&target);
    let req_range = req
        .headers()
        .get(hyper::header::RANGE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let mut fwd_range = String::new();
    // query 里的 range（前端显式传的 mp4 拖动）优先于请求头
    let effective_range = if !req_range.is_empty() {
        req_range.clone()
    } else {
        params.get("range").cloned().unwrap_or_default()
    };
    let (kind, r_start, r_end) = parse_range(&effective_range);
    // V3.6.9 二修：畸形探测头（bytes=0-0）归为 None，这里不再需要 start/end，
    // 但仍然接收以免后续签名变化；仅用于诊断日志。
    let _ = (r_start, r_end);
    match kind {
        RangeKind::Forward => {
            fwd_range = effective_range.clone();
            builder = builder.header(hyper::header::RANGE, effective_range.clone());
        }
        RangeKind::Invalid => {
            if !effective_range.is_empty() {
                probe::note_range_dropped(&effective_range);
                eprintln!("media proxy: 丢弃非法 Range {effective_range:?}，改取完整资源");
            }
        }
        // None 包含「无 Range」与「畸形 bytes=0-0」两种情况：都不设上游 Range，
        // 上游会返回 200 + 完整资源。hls.js 拿到完整分片后不会再重发。
        RangeKind::None => {
            if !effective_range.is_empty() {
                probe::note_range_dropped(&effective_range);
                eprintln!(
                    "media proxy: 畸形 Range {effective_range:?} 已按全量返回（200，避免 fragParsingError）"
                );
            }
        }
    }
    if let Some(r) = params.get("referer") {
        if !r.is_empty() {
            builder = builder.header("Referer", r.as_str());
        }
    }
    if let Some(ua) = params.get("ua") {
        if !ua.is_empty() {
            builder = builder.header("User-Agent", ua.as_str());
        }
    } else {
        builder = builder.header("User-Agent", "okhttp/4.10.0");
    }
    // 【补丁】转发 Cookie：网盘分享直链（夸克/UC）必须带登录 Cookie 才能下载，
    // 代理此前不透传 Cookie，导致播放器加载直链失败 → 「视频加载超时」。
    if let Some(c) = params.get("cookie") {
        if !c.is_empty() {
            builder = builder.header("Cookie", c.as_str());
        }
    }
    builder = builder.header("Accept", "*/*");

    // 诊断事件模板：上面已解析完所需字段，这里只等 status / body_len 补齐后落盘。
    let mk_event = |status: u16, body_len: i64, m3u8: bool, note: String| probe::ProxyEvent {
        seq: 0,
        ts: 0,
        url: probe::truncate_url(&target),
        method: probe_method.clone(),
        client: String::new(),
        status,
        range: req_range.clone(),
        fwd_range: fwd_range.clone(),
        body_len,
        m3u8,
        note,
    };

    let resp = match builder.timeout(std::time::Duration::from_secs(300)).send().await {
        Ok(r) => r,
        Err(e) => {
            probe::record(mk_event(502, 0, false, format!("上游请求失败：{e}")));
            return Ok(Response::builder()
                .status(502)
                .header("Access-Control-Allow-Origin", "*")
                .body(text_proxy_body(format!("代理上游请求失败：{}", e)))
                .unwrap());
        }
    };
    let status = resp.status();
    let upstream = resp.headers().clone();
    // bytes_stream 会 move 掉 resp，先把需要的最终 URL 取出来（跟随重定向后的真实地址）
    let final_url = resp.url().to_string();

    // ── V3.6.6 A2：m3u8 相对路径重写 ──────────────────────────────────────────
    // 根因：分享页源（豪华/红牛/光速…）的 m3u8 里密钥是相对路径 `URI="enc.key"`，
    // hls.js 会以「它拿到的 m3u8 URL」为基准解析。但该 URL 已被本代理改写成
    // `http://127.0.0.1:<port>/proxy?url=...`，于是相对路径被拼成不存在的本地地址
    // → 密钥 404 → AES 解密失败 → 画面永远不出。
    // 解决：代理是唯一同时知道「原始 URL」与「改写后 URL」的一方，在此把 m3u8 内
    // 相对路径统一补全为上游绝对地址，再回传（m3u8 仅 KB 级，不影响流式收益）。
    let ctype = upstream
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let looks_m3u8 = ctype.contains("mpegurl")
        || ctype.contains("x-mpegurl")
        || final_url.contains(".m3u8")
        || target.contains(".m3u8");

    // ── V3.6.9 二修：删除了「探测 Range 回 206 切片」分支 ──────────────────────
    // 该分支在 v3.6.8 尝试「如实回应 1 字节 206」，但真机 + 抓包证明它会导致
    // `fragParsingError`（hls.js 把 1 字节当 TS 分片解析失败）→ 反复重发 → 转圈。
    // 现改为：畸形 Range 归为 None，上游直接返回 200 全量，见上面 parse_range 的注释。

    if looks_m3u8 {
        // m3u8 体积小（几 KB ~ 几十 KB），整体读入做文本重写是可接受的
        match resp.text().await {
            Ok(text) => {
                let rewritten = rewrite_m3u8_paths(&text, &final_url);
                let body_bytes = Bytes::from(rewritten);
                // V3.6.8 诊断：记下重写后的清单大小。若清单是 0 字节或只有几十字节，
                // 说明上游返回了空/占位清单（防盗链/签名过期），而不是播放器的锅。
                probe::record(mk_event(
                    status.as_u16(),
                    body_bytes.len() as i64,
                    true,
                    format!("m3u8 重写 {}({} 字节)", final_url, body_bytes.len()),
                ));
                let mut rb = Response::builder().status(status);
                // 不沿用上游 content-length（文本长度已变，用错会截断/挂起）
                rb = rb
                    .header("Content-Type", "application/vnd.apple.mpegurl")
                    .header("Content-Length", body_bytes.len().to_string())
                    .header("Accept-Ranges", "bytes")
                    .header("X-Proxy-Final-Url", final_url)
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
                    .header("Access-Control-Allow-Headers", "*");
                return Ok(rb.body(full_proxy_body(body_bytes)).unwrap());
            }
            Err(e) => {
                // 读取失败：无法回退到流式（resp 已被 text() 消费），如实返回 502 供前端提示
                eprintln!("m3u8 rewrite: read body failed: {e}");
                probe::record(mk_event(502, 0, true, format!("m3u8 读取失败：{e}")));
                return Ok(Response::builder()
                    .status(502)
                    .header("Access-Control-Allow-Origin", "*")
                    .body(text_proxy_body(format!("m3u8 读取失败：{}", e)))
                    .unwrap());
            }
        }
    }

    // 流式转发：不再把整段响应读进内存 + base64，直接把上游字节流逐帧 pipe 回 WebView
    let stream = resp.bytes_stream();
    let framed = stream.map(|res| {
        res
            .map(|b| Frame::<Bytes>::data(b))
            .map_err(|e| -> Box<dyn std::error::Error + Send + Sync> { e.to_string().into() })
    });
    let body: ProxyBody = BodyExt::boxed(StreamBody::new(framed));

    // V3.6.8 诊断：分片流式转发。content-length 是上游声明的完整大小（206 时为分片长度），
    // 记成负数表示「流式、长度以响应头为准」，与 m3u8 的正数长度区分开。
    let stream_len = upstream
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok())
        .map(|n| -n)
        .unwrap_or(-1);
    probe::record(mk_event(
        status.as_u16(),
        stream_len,
        false,
        if stream_len < -1 {
            format!("分片流式转发（声明 {} 字节）", -stream_len)
        } else {
            "分片流式转发（无 content-length）".into()
        },
    ));

    let mut rb = Response::builder().status(status);
    // 透传关键响应头，保证 Range / 长度 / 类型正确（缺了 hls.js 会解析失败）
    for name in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "cache-control",
        "etag",
        "last-modified",
    ] {
        if let Some(v) = upstream.get(name) {
            rb = rb.header(name, v);
        }
    }
    // 回传真实最终 URL（跟随重定向后的），供前端 hls.js 解析相对路径 variant
    rb = rb
        .header("X-Proxy-Final-Url", final_url)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        .header("Access-Control-Allow-Headers", "*");
    Ok(rb.body(body).unwrap())
}

// ─────────────────────────────────────────────────────────────
// V3.6.8：媒体代理运行时诊断命令
// ─────────────────────────────────────────────────────────────
// 真机排障用。三个命令都极轻量：snapshot 只拷最近 N 条 + 读几个原子计数，
// clear / set_recording 是 O(1)。前端「设置 → 开发者调试」调用它们，
// 把结果拼成可复制的文本报告，用户截图或粘贴给开发者即可定位播放链路断点。

/// 取最近 `limit` 条媒体代理事件（时间正序）+ 累计计数。
/// 返回 JSON 字符串，字段见 [`probe::ProxyEvent`] / [`probe::Counters`]。
#[tauri::command]
pub(crate) fn proxy_probe_snapshot(limit: Option<usize>) -> String {
    let n = limit.unwrap_or(200).min(probe::MAX_EVENTS);
    let (events, counters) = probe::snapshot(n);
    serde_json::json!({ "events": events, "counters": counters }).to_string()
}

/// 清空事件与计数器，便于「复现一次 → 抓一次」的干净对照。
#[tauri::command]
pub(crate) fn proxy_probe_clear() {
    probe::clear();
}

/// 开关事件记录（计数器始终保留）。
#[tauri::command]
pub(crate) fn proxy_probe_set_recording(on: bool) {
    probe::set_recording(on);
}


#[cfg(test)]
mod range_tests {
    use super::{parse_range, RangeKind};

    /// 无 Range 头 → 原样透传，不做任何处理
    #[test]
    fn no_range_header() {
        assert_eq!(parse_range("").0, RangeKind::None);
        assert_eq!(parse_range("   ").0, RangeKind::None);
    }

    /// `bytes=0-0` 是 hls.js 在缺少 byteRange 信息时拼出的**畸形头**。
    /// V3.6.9 二修：不再「回 1 字节 206」（那会导致 fragParsingError），
    /// 而是归为 None → 回全量 200。
    #[test]
    fn zero_zero_is_none_not_probe() {
        let (k, s, e) = parse_range("bytes=0-0");
        assert_eq!(k, RangeKind::None, "bytes=0-0 应判为 None（回全量 200）");
        assert_eq!((s, e), (None, None));
        assert!(!super::should_forward_range("bytes=0-0"), "畸形头不应转发给上游");
    }

    /// start==0 的小窗口同样是畸形头 → None，不回 206 切片
    #[test]
    fn zero_start_small_window_is_none() {
        assert_eq!(parse_range("bytes=0-100").0, RangeKind::None);
        assert_eq!(parse_range("bytes=0-1022").0, RangeKind::None);
    }

    /// start>0 的小窗口（罕见）也按全量处理，避免误判
    #[test]
    fn nonzero_start_small_window_is_none() {
        assert_eq!(parse_range("bytes=100-200").0, RangeKind::None);
    }

    /// 大窗口（>=1KB）是真实预取 / mp4 拖动，必须原样转发
    #[test]
    fn large_window_is_forward() {
        assert_eq!(parse_range("bytes=0-1023").0, RangeKind::Forward, "恰好 1KB 算预取");
        assert_eq!(parse_range("bytes=0-65535").0, RangeKind::Forward);
        assert_eq!(parse_range("bytes=1000000-1999999").0, RangeKind::Forward);
        assert!(super::should_forward_range("bytes=0-65535"));
    }

    /// 开放区间 `bytes=N-`：N>0 是 mp4 拖动/断点续传，必须转发；N==0 等价全量 → None
    #[test]
    fn open_ended_is_forward() {
        let (k, s, e) = parse_range("bytes=500-");
        assert_eq!(k, RangeKind::Forward);
        assert_eq!((s, e), (Some(500), None));
        assert_eq!(parse_range("bytes=0-").0, RangeKind::None, "bytes=0- 等价整个资源");
    }

    /// 多区间：上游会回 multipart，hls.js 处理不了 → 判非法，退回完整资源
    #[test]
    fn multi_range_is_invalid() {
        assert_eq!(parse_range("bytes=0-1,5-6").0, RangeKind::Invalid);
        assert!(!super::should_forward_range("bytes=0-1,5-6"));
    }

    /// 非法输入不能让代理 panic，也不能瞎转发
    #[test]
    fn malformed_is_invalid() {
        for bad in [
            "bytes=abc-5",
            "bytes=10-5",   // end < start
            "bytes=-",      // 无起止
            "bytes=5",      // 无连字符
            "bytes=x-y",
            "chars=0-9",    // 非 bytes 单位
            "0-9",          // 缺单位
        ] {
            let k = parse_range(bad).0;
            assert_eq!(k, RangeKind::Invalid, "{bad:?} 应判为非法");
            assert!(!super::should_forward_range(bad), "{bad:?} 不应被转发");
        }
    }

    /// 边界：与 PREFETCH_MIN 的分界必须精确
    #[test]
    fn prefetch_min_boundary_is_exact() {
        // start==0 且窗口 <1KB → None（畸形头，回全量）
        assert_eq!(parse_range("bytes=0-1022").0, RangeKind::None);
        // start==0 且窗口 >=1KB → Forward（真实预取，透传）
        assert_eq!(parse_range("bytes=0-1023").0, RangeKind::Forward);
    }
}