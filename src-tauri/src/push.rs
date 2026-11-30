//! TV 扫码添加源 / 远程搜索的局域网接收后端。
//! TV 端起 HTTP 服务 + token，手机扫码提交源/搜索词，前端轮询取回。
//! 从 lib.rs 按职责拆分，逻辑零改动。
use super::*;

// ─────────────────────────────────────────────────────────────
// TV 扫码添加源 / 远程搜索 —— 局域网接收后端（V4.3.4 补全，原风险清单 #4）
// 架构：TV 端起一个局域网 HTTP 服务并生成 token；二维码指向
//   http://<lan-ip>:<port>/?token=<token>&type=<source|search>
// 手机浏览器扫码打开承接页，提交源 JSON 或搜索词 → POST /submit?token=...&type=...
// → 写入全局 payloads；前端 poll_push_result 轮询取到后导入源 / 触发搜索。
// ─────────────────────────────────────────────────────────────
struct PushState {
    payloads: std::collections::HashMap<String, String>,
    servers: std::collections::HashMap<String, tauri::async_runtime::JoinHandle<()>>,
}
static PUSH: OnceLock<Mutex<PushState>> = OnceLock::new();
fn push_state() -> &'static Mutex<PushState> {
    PUSH.get_or_init(|| {
        Mutex::new(PushState {
            payloads: std::collections::HashMap::new(),
            servers: std::collections::HashMap::new(),
        })
    })
}

fn push_lan_ip() -> String {
    use std::net::UdpSocket;
    match UdpSocket::bind("0.0.0.0:0") {
        Ok(s) => {
            if s.connect("8.8.8.8:80").is_ok() {
                if let Ok(a) = s.local_addr() {
                    return a.ip().to_string();
                }
            }
            "127.0.0.1".to_string()
        }
        Err(_) => "127.0.0.1".to_string(),
    }
}

fn push_gen_token() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    static C: AtomicU64 = AtomicU64::new(0);
    let n = C.fetch_add(1, Ordering::SeqCst);
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{:x}{:x}", t, n)
}

fn push_query_param(q: &str, key: &str) -> Option<String> {
    for pair in q.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next()?;
        let v = it.next().unwrap_or("");
        if k == key {
            return Some(v.to_string());
        }
    }
    None
}

type PushBody = BoxBody<Bytes, Box<dyn std::error::Error + Send + Sync>>;

fn push_resp(status: u16, content_type: &str, body: String) -> Response<PushBody> {
    Response::builder()
        .status(status)
        .header("content-type", content_type)
        .header("access-control-allow-origin", "*")
        .body(
            Full::new(Bytes::from(body))
                .map_err(|e: Infallible| -> Box<dyn std::error::Error + Send + Sync> { e.into() })
                .boxed(),
        )
        .unwrap()
}

fn push_phone_page(token: &str, ptype: &str) -> String {
    // V4.3.8：手机承接页改为「品牌渐变卡片风」（与软件深色主题一致），并给添加源模式
    // 增加「源名称」输入框，提交时把 {name,text} 一起 POST，电视端据此命名导入的源。
    // 用占位符 + replace 注入，避免 format! 与大段 CSS/JS 花括号冲突。
    let (title, subtitle, input_block, submit_js) = if ptype == "search" {
        (
            "远程搜索",
            "输入想搜的片名，提交后电视端立刻全站搜索。",
            r##"<div class="field"><label>搜索关键词</label><input id="q" placeholder="例如：庆余年" /></div>"##,
            "var v=document.getElementById('q').value.trim();",
        )
    } else {
        (
            "添加影视源",
            "填入订阅链接或源 JSON，提交后电视端自动导入。",
            r##"<div class="field"><label>源名称（可选）</label><input id="nm" placeholder="给这个源起个名字" /></div><div class="field"><label>订阅链接 / 源 JSON</label><textarea id="q" placeholder="https://example.com/all-sources.json&#10;或粘贴源 JSON 数组"></textarea></div><div class="tip">支持订阅链接（推荐）：电视端会自动下载链接里的 JSON 再导入；也可直接粘贴源数组。</div>"##,
            "var v=document.getElementById('q').value.trim();var nm=document.getElementById('nm').value.trim();v=JSON.stringify({name:nm,text:v});",
        )
    };
    let tpl = r##"<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>幕海 · __TITLE__</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC",sans-serif;background:linear-gradient(160deg,#0f172a,#1e293b);min-height:100vh;color:#e2e8f0}
.hd{padding:26px 20px 46px;text-align:center;background:linear-gradient(135deg,#3b82f6,#6366f1);color:#fff;position:relative;overflow:hidden}
.hd .ring{width:52px;height:52px;margin:0 auto 10px;border:3px solid rgba(255,255,255,.9);border-radius:50%;position:relative;animation:mhspin 6s linear infinite}
.hd .ring:after{content:"";position:absolute;inset:-6px;border:2px dashed rgba(255,255,255,.55);border-radius:50%}
@keyframes mhspin{to{transform:rotate(360deg)}}
.hd h1{margin:0;font-size:20px;letter-spacing:1px}.hd p{margin:6px 0 0;font-size:13px;opacity:.9}
.wrap{max-width:520px;margin:-28px auto 0;padding:0 16px 30px;position:relative}
.card{background:#fff;border-radius:18px;padding:22px 18px;box-shadow:0 12px 30px rgba(0,0,0,.18);color:#1f2736}
.field{margin-bottom:16px}.field label{display:block;font-size:13px;color:#64748b;margin-bottom:7px;font-weight:600}
input,textarea{width:100%;border:1.5px solid #e2e8f0;border-radius:11px;padding:12px;font-size:15px;outline:none;background:#f8fafc;color:#1f2736;font-family:inherit}
textarea{min-height:128px;resize:vertical;font-family:ui-monospace,monospace;font-size:13px;line-height:1.5}
input:focus,textarea:focus{border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.12)}
.tip{font-size:12px;color:#94a3b8;line-height:1.6;margin:-6px 0 16px}
button{width:100%;padding:14px;border:0;border-radius:12px;font-size:16px;font-weight:700;color:#fff;background:linear-gradient(135deg,#3b82f6,#6366f1);cursor:pointer;box-shadow:0 6px 16px rgba(99,102,241,.35)}button:active{transform:translateY(1px)}
#msg{margin-top:14px;font-size:13px;text-align:center;min-height:20px;line-height:1.5}
.foot{text-align:center;color:#64748b;font-size:12px;margin-top:20px;line-height:1.7}
</style></head><body>
<div class="hd"><div class="ring"></div><h1>幕海 · __TITLE__</h1><p>__SUBTITLE__</p></div>
<div class="wrap"><div class="card">__INPUT__<button onclick="submit()">提交到电视</button><div id="msg"></div></div>
<div class="foot">仅在电视与手机处于同一 WLAN 时可用<br/>提交内容仅在本机局域网传输，不会上传云端</div></div>
<script>
function msg(t,c){var m=document.getElementById('msg');m.textContent=t;m.style.color=c||'#64748b';}
function submit(){
__SUBMITJS__
if(!v){msg('请先填写内容','#ef4444');return;}
msg('提交中…','#3b82f6');
fetch('/submit?token=__TOKEN__&type=__PTYPE__',{method:'POST',headers:{'content-type':'text/plain'},body:v}).then(function(r){return r.text();}).then(function(){msg('✓ 已提交，请在电视上确认','#16a34a');}).catch(function(e){msg('提交失败：'+e,'#ef4444');});
}
</script></body></html>"##;
    tpl.replace("__TITLE__", title)
        .replace("__SUBTITLE__", subtitle)
        .replace("__INPUT__", input_block)
        .replace("__SUBMITJS__", submit_js)
        .replace("__TOKEN__", token)
        .replace("__PTYPE__", ptype)
}

async fn push_handler(req: Request<Incoming>, token: String) -> Result<Response<PushBody>, Infallible> {
    let (parts, body) = req.into_parts();
    let path = parts.uri.path().to_string();
    let query = parts.uri.query().unwrap_or("").to_string();
    if path == "/" {
        let ptype = push_query_param(&query, "type").unwrap_or_default();
        let page = push_phone_page(&token, &ptype);
        return Ok(push_resp(200, "text/html; charset=utf-8", page));
    }
    if path == "/submit" {
        let tk = push_query_param(&query, "token").unwrap_or_default();
        if let Ok(c) = body.collect().await {
            let data = String::from_utf8_lossy(&c.to_bytes()).to_string();
            if !tk.is_empty() {
                let mut st = push_state().lock().unwrap();
                st.payloads.insert(tk, data);
            }
        }
        return Ok(push_resp(200, "text/plain; charset=utf-8", "ok".to_string()));
    }
    Ok(push_resp(404, "text/plain; charset=utf-8", "not found".to_string()))
}

async fn serve_push(listener: TokioTcpListener, token: String) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let io = TokioIo::new(stream);
                let token = token.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = hyper::server::conn::http1::Builder::new()
                        .serve_connection(io, service_fn(move |req| push_handler(req, token.clone())))
                        .await;
                });
            }
            Err(e) => {
                eprintln!("push listener accept err: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn start_push_listener() -> Result<serde_json::Value, String> {
    let token = push_gen_token();
    let ip = push_lan_ip();
    let listener = TokioTcpListener::bind("0.0.0.0:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let handle = tauri::async_runtime::spawn(serve_push(listener, token.clone()));
    {
        let mut st = push_state().lock().unwrap();
        st.servers.insert(token.clone(), handle);
    }
    Ok(serde_json::json!({ "ip": ip, "port": port, "token": token }))
}

#[tauri::command]
pub(crate) fn poll_push_result(token: String) -> Result<Option<String>, String> {
    let mut g = push_state().lock().unwrap();
    Ok(g.payloads.remove(&token))
}

#[tauri::command]
pub(crate) fn stop_push_listener(token: String) -> Result<(), String> {
    if let Some(st) = PUSH.get() {
        let mut g = st.lock().unwrap();
        if let Some(h) = g.servers.remove(&token) {
            h.abort();
        }
        g.payloads.remove(&token);
    }
    Ok(())
}