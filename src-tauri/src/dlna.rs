//! DLNA / SSDP 投屏：局域网设备发现 + 推送播放 URL。
//! 从 lib.rs 按职责拆分，逻辑零改动。
//! 本模块完全自包含（发现走 UDP、推送走 TCP），不依赖 root 的公共项。

// ─────────────────────────────────────────────────────────────
// 投屏（DLNA / SSDP）
// 直播播放器调用 discover_dlna 扫描局域网 DLNA 设备，再用 cast_video
// 把当前播放 URL 推送到选中设备。电视/盒子需支持 DLNA 接收（如大多数
// 智能电视、小米盒子、当贝等）。发现失败则前端 fallback 到系统分享。
// ─────────────────────────────────────────────────────────────

// get_webview_window / with_webview 是 tauri::Manager 的方法，子模块需自行引入
#[cfg(target_os = "android")]
use tauri::Manager;

#[derive(serde::Serialize, Clone)]
pub(crate) struct DlnaDevice {
    name: String,
    location: String,
    #[serde(rename = "controlUrl")]
    control_url: String,
}

const SSDP_ADDR: &str = "239.255.255.250:1900";
// V1.0.21：广播通道地址提到模块级，组播/广播探测共用（部分电视只在广播通道应答）。
const SSDP_BCAST: &str = "255.255.255.255:1900";
const SSDP_MSG: &str = "M-SEARCH * HTTP/1.1\r\n\
HOST: 239.255.255.250:1900\r\n\
MAN: \"ssdp:discover\"\r\n\
MX: 3\r\n\
ST: urn:schemas-upnp-org:service:AVTransport:1\r\n\r\n";

// v1.0.13 第9条：补一条 ssdp:all 探测。部分电视/盒子只在 ssdp:all 下应答，
// 只搜 AVTransport 会一台都发现不到。两条一起发，去重后合并。
const SSDP_MSG_ALL: &str = "M-SEARCH * HTTP/1.1\r\n\
HOST: 239.255.255.250:1900\r\n\
MAN: \"ssdp:discover\"\r\n\
MX: 3\r\n\
ST: ssdp:all\r\n\r\n";

// ─────────────────────────────────────────────────────────────
// v1.0.12 第7条：Android 多播锁（WifiManager.MulticastLock）
// Android 默认丢弃入站组播包，SSDP 设备应答收不到 → 一台都搜不到。
// 必须 acquire MulticastLock 才能在局域网收到 UDP 组播。用 RAII guard 保证
// 扫描结束（含提前返回/报错）自动 release，避免一直持锁耗电。
// ─────────────────────────────────────────────────────────────

/// 多播锁守卫。非 Android 是零大小空类型，acquire/release 都是 no-op。
#[cfg(not(target_os = "android"))]
struct MulticastGuard;
#[cfg(not(target_os = "android"))]
fn acquire_multicast_lock(_app: &tauri::AppHandle) -> MulticastGuard {
    MulticastGuard
}

#[cfg(target_os = "android")]
struct MulticastGuard {
    app: tauri::AppHandle,
    /// acquire 时那把锁的全局引用——release 必须对同一个对象调用，
    /// 新建同名 lock 去 release 是无效的（createMulticastLock 每次返回新实例）。
    lock: Option<jni::objects::GlobalRef>,
}
#[cfg(target_os = "android")]
impl Drop for MulticastGuard {
    fn drop(&mut self) {
        if let Some(lock) = self.lock.take() {
            release_multicast_lock(&self.app, lock);
        }
    }
}
#[cfg(target_os = "android")]
fn acquire_multicast_lock(app: &tauri::AppHandle) -> MulticastGuard {
    use jni::objects::{GlobalRef, JObject, JValue};
    let mut guard = MulticastGuard { app: app.clone(), lock: None };
    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => return guard,
    };
    let (tx, rx) = std::sync::mpsc::channel::<Option<GlobalRef>>();
    let res = window.with_webview(move |wv| {
        wv.jni_handle().exec(move |env, activity, _wv| {
            let lock_ref = (|| -> Result<Option<GlobalRef>, jni::errors::Error> {
                // Context.WIFI_SERVICE = "wifi"
                let svc = env.new_string("wifi")?;
                let wm = env.call_method(
                    &activity, "getSystemService",
                    "(Ljava/lang/String;)Ljava/lang/Object;",
                    &[JValue::Object(&svc)],
                )?.l()?;
                // createMulticastLock("muhai-dlna")
                let name = env.new_string("muhai-dlna")?;
                let lock = env.call_method(
                    &JObject::from(wm), "createMulticastLock",
                    "(Ljava/lang/String;)Landroid/net/wifi/WifiManager$MulticastLock;",
                    &[JValue::Object(&name)],
                )?.l()?;
                // acquire()
                env.call_method(&lock, "acquire", "()V", &[])?;
                // 转全局引用带回，供扫描结束后 release 同一把锁
                env.new_global_ref(lock).map(Some)
            })();
            let _ = tx.send(lock_ref.unwrap_or(None));
        });
    });
    if res.is_ok() {
        guard.lock = rx.recv().ok().flatten();
    }
    guard
}
#[cfg(target_os = "android")]
fn release_multicast_lock(app: &tauri::AppHandle, lock: jni::objects::GlobalRef) {
    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => return,
    };
    let _ = window.with_webview(move |wv| {
        wv.jni_handle().exec(move |env, _activity, _wv| {
            // 对 acquire 时的同一把锁调用 release()
            let _ = env.call_method(&lock, "release", "()V", &[]);
        });
    });
}

/// 扫描局域网 DLNA 设备（AVTransport 服务）。timeout_ms 默认 8000。
/// v1.0.12 第7条：Android 上申请 WifiManager.MulticastLock——否则系统丢弃入站组播，
/// SSDP 应答收不到，一台设备都搜不到。扫描期间持锁，结束（含错误）自动释放。
#[tauri::command]
pub(crate) async fn dlnascan(
    app: tauri::AppHandle,
    timeout_ms: Option<u64>,
) -> Result<Vec<DlnaDevice>, String> {
    use tokio::net::UdpSocket;
    use tokio::time::Duration;

    // 申请多播锁（RAII guard 离开作用域自动 release），非 Android 是空实现
    let _mlock = acquire_multicast_lock(&app);

    // v1.0.12：默认 8s（原来 4s 偏短，弱网下电视应答来不及回）
    let to = Duration::from_millis(timeout_ms.unwrap_or(8000));
    let socket = UdpSocket::bind("0.0.0.0:0")
        .await
        .map_err(|e| e.to_string())?;
    socket.set_broadcast(true).map_err(|e| e.to_string())?;

    // v1.0.18 第8条：多网卡（WiFi+蜂窝）下 group interface 用 0.0.0.0 会被内核
    // 按默认路由选到蜂窝网卡 → SSDP 包发不进局域网 → 一台都搜不到（用户机型正是双卡+WiFi）。
    // 修法：UDP connect 到公网地址（只让内核选路由、不实际发包）取本地出口 IP，
    // 用该 IP 作为组播 interface，确保走 WiFi 网卡；取不到则退回 0.0.0.0（不比旧版差）。
    use std::net::Ipv4Addr;
    let group: Ipv4Addr = "239.255.255.250".parse().unwrap();
    let iface: Ipv4Addr = {
        // UDP connect 不改变 socket 的 bind，只设置默认目标，local_addr() 即出口 IP。
        let probe = std::net::UdpSocket::bind("0.0.0.0:0").ok();
        let ip = probe
            .and_then(|s| {
                s.connect("223.5.5.5:80").ok()?; // 公共 DNS，仅选路由用，不发包
                s.local_addr().ok()
            })
            .map(|a| a.ip())
            .and_then(|ip| match ip {
                std::net::IpAddr::V4(v) if !v.is_unspecified() && !v.is_loopback() => Some(v),
                _ => None,
            })
            .unwrap_or_else(|| Ipv4Addr::UNSPECIFIED);
        ip
    };
    // V1.0.21 第14条：多网卡下 iface 用 UDP connect 探测的出口 IP 在双卡机上可能取到蜂窝 IP，
    // 导致组播发不进 WiFi 局域网。这里对「探测出口 IP」和「0.0.0.0（内核按组播路由选）」两个
    // interface 都 join 一轮并各发一次探测，覆盖面更广，不再依赖单一 iface 判断。
    let _ = socket.join_multicast_v4(group, iface);
    if iface != Ipv4Addr::UNSPECIFIED {
        let _ = socket.join_multicast_v4(group, Ipv4Addr::UNSPECIFIED);
    }
    let _ = socket.set_multicast_ttl_v4(2);
    // 允许本机自发自收组播，避免某些 ROM 收不到自己发出的探测。
    let _ = socket.set_multicast_loop_v4(true);

    // 两类探测都发，提升不同设备的发现率（对端按 ST 决定是否应答）。
    for msg in [SSDP_MSG, SSDP_MSG_ALL] {
        let _ = socket.send_to(msg.as_bytes(), SSDP_ADDR).await;
        // 组播 + 广播双通道：部分电视只在广播通道应答。
        let _ = socket.send_to(msg.as_bytes(), SSDP_BCAST).await;
    }
    // V1.0.21：广播通道已并入上面那轮（组播/广播同发），不再单独重复一轮。
    // 弱网下电视应答慢，间隔 300ms 再补发一轮，减少漏检（组播+广播都补）。
    let _ = tokio::time::sleep(Duration::from_millis(300)).await;
    for msg in [SSDP_MSG, SSDP_MSG_ALL] {
        let _ = socket.send_to(msg.as_bytes(), SSDP_ADDR).await;
        let _ = socket.send_to(msg.as_bytes(), SSDP_BCAST).await;
    }

    let mut buf = [0u8; 4096];
    let mut locations: Vec<String> = Vec::new();
    let start = std::time::Instant::now();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;

    loop {
        if start.elapsed() >= to {
            break;
        }
        match tokio::time::timeout(Duration::from_millis(500), socket.recv_from(&mut buf)).await {
            Ok(Ok((n, _))) => {
                let text = String::from_utf8_lossy(&buf[..n]);
                if let Some(loc) = text.lines().find_map(|l| {
                    let l = l.trim();
                    if l.to_lowercase().starts_with("location:") {
                        Some(l[8..].trim().to_string())
                    } else {
                        None
                    }
                }) {
                    if !locations.contains(&loc) {
                        locations.push(loc);
                    }
                }
            }
            _ => continue,
        }
    }

    // 取设备描述 XML，解析 friendlyName + AVTransport 控制 URL
    let mut devices: Vec<DlnaDevice> = Vec::new();
    for loc in locations {
        if let Ok(resp) = client.get(&loc).send().await {
            if let Ok(xml) = resp.text().await {
                if let Some((name, ctrl)) = parse_dlna(xml, &loc) {
                    devices.push(DlnaDevice {
                        name,
                        location: loc,
                        control_url: ctrl,
                    });
                }
            }
        }
    }
    Ok(devices)
}

/// 解析设备描述 XML，提取 friendlyName 与 AVTransport 服务的 controlURL（绝对化）。
fn parse_dlna(xml: String, location: &str) -> Option<(String, String)> {
    use quick_xml::events::Event;
    use quick_xml::reader::Reader;

    let mut reader = Reader::from_str(&xml);
    let mut buf = Vec::new();
    let mut friendly = String::new();
    let mut in_avt = false;
    let mut ctrl_rel = String::new();
    let mut name = String::new();
    let mut ctrl = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                if tag == "friendlyname" {
                    name = "friendlyname".into();
                } else if tag == "avtransport" {
                    in_avt = true;
                } else if tag == "servicetype" && in_avt {
                    name = "servicetype".into();
                } else if tag == "controlurl" {
                    name = "controlurl".into();
                }
            }
            Ok(Event::Text(t)) => {
                let v = t.unescape().unwrap_or_default().to_string();
                match name.as_str() {
                    "friendlyname" => friendly = v,
                    "servicetype" => {
                        if v.to_lowercase().contains("avtransport") {
                            in_avt = true;
                        }
                    }
                    "controlurl" => {
                        if in_avt {
                            ctrl_rel = v;
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_lowercase();
                // 一个 <service> 结束就重置 avtransport 上下文，避免误捕获后续 service
                if tag == "service" {
                    in_avt = false;
                }
                name.clear();
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    if ctrl_rel.is_empty() {
        return None;
    }
    // 把相对 controlURL 绝对化（用 location 的 origin 拼接）
    let ctrl = if url::Url::parse(&ctrl_rel)
        .map(|u| u.has_host())
        .unwrap_or(false)
    {
        ctrl_rel.clone()
    } else if let Ok(base) = url::Url::parse(&location) {
        match base.join(&ctrl_rel) {
            Ok(joined) => joined.to_string(),
            Err(_) => ctrl_rel.clone(),
        }
    } else {
        ctrl_rel.clone()
    };
    Some((friendly, ctrl))
}

/// 把视频 URL 推送到指定 DLNA 设备的 AVTransport 服务（SOAP SetAVTransportURI）。
#[tauri::command]
pub(crate) async fn castvideo(location: String, video_url: String) -> Result<String, String> {
    use tokio::time::Duration;

    // 重新解析设备描述拿到 controlURL（location 为发现时返回的 XML 地址）
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;
    let xml = client
        .get(&location)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    let (_name, ctrl) = parse_dlna(xml, &location).ok_or("无法解析设备控制地址")?;

    // XML 转义：URL 里常带 & sign= token= 等，未转义会破坏 SOAP 体导致设备拒绝
    let uri_escaped = quick_xml::escape::escape(&video_url);
    let metadata = format!(
        r#"<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-upnp-org:rest:2006/05#" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="0" parentID="-1" restricted="0"><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:video/mp4:*">{url}</res><dc:title>MuHai</dc:title></item></DIDL-Lite>"#,
        url = uri_escaped
    );
    let soap = |body_inner: String| -> String {
        format!(
            r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
<s:Body>{inner}</s:Body>
</s:Envelope>"#,
            inner = body_inner,
        )
    };
    let post = |action: String, body: String| {
        let ctrl = ctrl.clone();
        let client = client.clone();
        async move {
            client
                .post(&ctrl)
                .header("Content-Type", "text/xml; charset=\"utf-8\"")
                .header(
                    "SOAPAction",
                    format!("\"urn:schemas-upnp-org:service:AVTransport:1#{}\"", action),
                )
                .body(body)
                .send()
                .await
        }
    };

    // ① SetAVTransportURI：把播放地址推给设备
    let set_uri = format!(
        r#"<u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><CurrentURI>{uri}</CurrentURI><CurrentURIMetaData>{meta}</CurrentURIMetaData></u:SetAVTransportURI>"#,
        uri = uri_escaped,
        meta = quick_xml::escape::escape(&metadata)
    );
    let resp = post("SetAVTransportURI".to_string(), soap(set_uri))
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("投屏设置地址失败：HTTP {}", resp.status()));
    }

    // ② Play：关键修复——只设置地址不发送 Play，设备不会真正开始播放（P85 真机"投屏没反应"）
    let play_body = soap(
        r#"<u:Play xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play>"#.to_string(),
    );
    match post("Play".to_string(), play_body).await {
        Ok(r) if r.status().is_success() => Ok("已投屏并开始播放".into()),
        Ok(r) => Err(format!(
            "投屏地址已设置，但播放指令失败：HTTP {}",
            r.status()
        )),
        Err(e) => Err(format!("投屏地址已设置，但播放指令失败：{}", e)),
    }
}
