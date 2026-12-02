//! 4kvm.tv 播放签名桥（Rust 侧）
//!
//! 为什么需要它：
//!   4kvm 的播放地址是 /video/play?p=..&v=..&q=..&s=..&t=..&k=..
//!   s 是站点 WASM 里的自定义哈希（非标准 md5/hmac，已穷举验证 JS 无法复现），
//!   t 是当前时间戳 —— 签名必须实时算，写死会过期。
//!   drpy 规则跑在 QuickJS 沙箱，不支持 WebAssembly，所以把签名能力放 Rust 侧，
//!   以全局函数 __mhVm4kSign 注入沙箱，规则直接调用。
//!
//! 实测（本机 wasmi 0.31.2 + 真 WASM）：
//!   WASM 实际 import 有 14 个（不是文档说的 6 个）。wasmi 实例化会校验全部 import，
//!   缺一个就报 "cannot find definition for import"。本模块把 14 个全部 define：
//!   - 7 个文档列出的（含 is_undefined / SELF / instanceof_Window / clone_ref /
//!     drop_ref / now / throw）按真实语义实现；
//!   - 另 7 个（GLOBAL / GLOBAL_THIS / WINDOW / document / getElementById /
//!     instanceof_HtmlMetaElement / content）是 wasm-bindgen 取 meta 节点的胶水，
//!     签名路径用不到，给最小 stub 只为通过链接校验。
//!   now() 需返回 wasmi::core::F64（原生 f64 不实现 WasmType）。
//!   实测成功算出签名：/video/play?p=..&s=<32位哈希>&t=<ms>&k=..

use rquickjs::{Ctx, Function};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use wasmi::core::F64;
use wasmi::*;

/// 站点前端 WASM（57KB），随 app 打包，不依赖网络
const WASM_BYTES: &[u8] = include_bytes!("../vendor/nbmovie_wasm_bg.wasm");
/// wasm-bindgen 生成的 import 模块名，必须与 WASM 内一致
const WASM_MOD: &str = "./nbmovie_wasm_bg.js";

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

/// 返回播放请求路径：/video/play?p=&v=&q=&s=&t=&k=
///   dataid   - 剧集上的 dataid，如 13772
///   play_id  - 播放页 ID，如 ch16yiwpe（WASM 内部当作 secretKey）
///   quality  - 1080 / 720
///   userlink - 页面 x-data 里的 userlink，游客也有固定值
pub fn build_play_url(dataid: &str, play_id: &str, quality: &str, userlink: &str) -> Result<String, String> {
    let engine = Engine::default();
    let module = Module::new(&engine, WASM_BYTES).map_err(|e| format!("WASM 解析失败: {e}"))?;
    let mut store = Store::new(&engine, ());
    let mut linker = Linker::new(&engine);

    // wasm-bindgen 对象句柄表：0..=15 是保留常量，对象从 16 起
    // 用 Arc<Mutex> 满足 func_wrap 闭包的 'static + Send + Sync 要求
    let heap: Arc<Mutex<Vec<Option<u8>>>> = Arc::new(Mutex::new(vec![None; 16]));
    let fake_window: i32 = 16;
    heap.lock().unwrap().push(Some(1)); // 假 window 对象

    let h_is_undef = heap.clone();
    linker
        .func_wrap(WASM_MOD, "__wbg___wbindgen_is_undefined_52709e72fb9f179c", move |h: i32| -> i32 {
            let g = h_is_undef.lock().unwrap();
            let idx = h as usize;
            i32::from(idx >= g.len() || g[idx].is_none())
        })
        .map_err(|e| e.to_string())?;

    linker
        .func_wrap(WASM_MOD, "__wbg_static_accessor_SELF_f207c857566db248", move || -> i32 { fake_window })
        .map_err(|e| e.to_string())?;

    linker
        .func_wrap(WASM_MOD, "__wbg_instanceof_Window_23e677d2c6843922", move |h: i32| -> i32 {
            i32::from(h == fake_window)
        })
        .map_err(|e| e.to_string())?;

    let h_clone = heap.clone();
    let next = Arc::new(Mutex::new(17usize));
    let n_clone = next.clone();
    linker
        .func_wrap(WASM_MOD, "__wbindgen_object_clone_ref", move |h: i32| -> i32 {
            let val = heap_get(&h_clone, h);
            let mut nx = n_clone.lock().unwrap();
            let idx = *nx;
            *nx += 1;
            drop(nx);
            h_clone.lock().unwrap().push(val);
            idx as i32
        })
        .map_err(|e| e.to_string())?;

    let h_drop = heap.clone();
    linker
        .func_wrap(WASM_MOD, "__wbindgen_object_drop_ref", move |h: i32| {
            if let Some(slot) = h_drop.lock().unwrap().get_mut(h as usize) {
                *slot = None;
            }
        })
        .map_err(|e| e.to_string())?;

    // now()：签名时间戳 t 的来源。wasmi 0.31 原生 f64 不实现 WasmType，必须包 F64。
    linker
        .func_wrap(WASM_MOD, "__wbg_now_16f0c993d5dd6c27", move |_c: Caller<'_, ()>| -> F64 {
            F64::from(now_ms())
        })
        .map_err(|e| e.to_string())?;

    linker
        .func_wrap(WASM_MOD, "__wbg___wbindgen_throw_6ddd609b62940d55", |_p: i32, _l: i32| {})
        .map_err(|e| e.to_string())?;

    // ---- 以下 7 个是文档遗漏、但 wasmi 链接必须定义的 import ----
    // 都是 wasm-bindgen 访问 document.querySelector('meta') 的胶水；签名路径不触发，
    // 给最小 stub 让实例化通过即可（返回 fake_window / 0）。
    linker
        .func_wrap(WASM_MOD, "__wbg_static_accessor_GLOBAL_8adb955bd33fac2f", move || -> i32 { fake_window })
        .map_err(|e| e.to_string())?;
    linker
        .func_wrap(WASM_MOD, "__wbg_static_accessor_GLOBAL_THIS_ad356e0db91c7913", move || -> i32 { fake_window })
        .map_err(|e| e.to_string())?;
    linker
        .func_wrap(WASM_MOD, "__wbg_static_accessor_WINDOW_bb9f1ba69d61b386", move || -> i32 { fake_window })
        .map_err(|e| e.to_string())?;
    linker
        .func_wrap(WASM_MOD, "__wbg_document_c0320cd4183c6d9b", move |_h: i32| -> i32 { 0 })
        .map_err(|e| e.to_string())?;
    linker
        .func_wrap(WASM_MOD, "__wbg_getElementById_d1f25d287b19a833", move |_a: i32, _b: i32, _c: i32| -> i32 { 0 })
        .map_err(|e| e.to_string())?;
    linker
        .func_wrap(WASM_MOD, "__wbg_instanceof_HtmlMetaElement_07f78901e9785572", move |_h: i32| -> i32 { 0 })
        .map_err(|e| e.to_string())?;
    linker
        .func_wrap(WASM_MOD, "__wbg_content_4373268a6f34e443", move |_a: i32, _b: i32| {})
        .map_err(|e| e.to_string())?;

    let instance = linker
        .instantiate(&mut store, &module)
        .and_then(|pre| pre.start(&mut store))
        .map_err(|e| format!("WASM 实例化失败: {e}"))?;

    let memory = instance
        .get_memory(&mut store, "memory")
        .ok_or("WASM 缺少 memory 导出")?;
    let malloc = instance
        .get_typed_func::<(i32, i32), i32>(&store, "__wbindgen_export")
        .map_err(|e| format!("缺少分配函数: {e}"))?;
    let sp = instance
        .get_typed_func::<(i32,), i32>(&store, "__wbindgen_add_to_stack_pointer")
        .map_err(|e| e.to_string())?;
    let build = instance
        .get_typed_func::<(i32, i32, i32, i32, i32, i32, i32, i32, i32), ()>(&store, "build_play_url")
        .map_err(|e| format!("缺少 build_play_url: {e}"))?;

    // 4 个字符串参数写进线性内存
    let mut ptrs = Vec::new();
    for s in [dataid, play_id, quality, userlink] {
        let bytes = s.as_bytes();
        let p = malloc.call(&mut store, (bytes.len() as i32, 1)).map_err(|e| e.to_string())?;
        memory.write(&mut store, p as usize, bytes).map_err(|e| e.to_string())?;
        ptrs.push((p, bytes.len() as i32));
    }

    let ret = sp.call(&mut store, (-16i32,)).map_err(|e| e.to_string())?;
    build
        .call(
            &mut store,
            (ret, ptrs[0].0, ptrs[0].1, ptrs[1].0, ptrs[1].1,
                   ptrs[2].0, ptrs[2].1, ptrs[3].0, ptrs[3].1),
        )
        .map_err(|e| format!("签名计算失败: {e}"))?;

    let mut buf = [0u8; 8];
    memory.read(&mut store, ret as usize, &mut buf).map_err(|e| e.to_string())?;
    let r_ptr = i32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    let r_len = i32::from_le_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
    let mut out = vec![0u8; r_len];
    memory.read(&mut store, r_ptr, &mut out).map_err(|e| e.to_string())?;
    String::from_utf8(out).map_err(|e| e.to_string())
}

fn heap_get(heap: &Arc<Mutex<Vec<Option<u8>>>>, h: i32) -> Option<u8> {
    heap.lock().unwrap().get(h as usize).copied().flatten()
}

/// 注入 __mhVm4kSign 到 drpy3 QuickJS 沙箱
pub fn inject(ctx: &Ctx<'_>) -> Result<(), String> {
    let f = Function::new(
        ctx.clone(),
        |a: String, b: String, c: String, d: String| -> String {
            let r = build_play_url(&a, &b, &c, &d);
            match r {
                Ok(s) => s,
                Err(e) => {
                    println!("[vm4k] 签名失败: {e}");
                    String::new()
                }
            }
        },
    )
    .map_err(|e| e.to_string())?;
    ctx.globals().set("__mhVm4kSign", f).map_err(|e| e.to_string())?;
    Ok(())
}
