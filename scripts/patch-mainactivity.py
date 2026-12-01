import sys
path = sys.argv[1]
src = open(path, encoding="utf-8").read()
if "class MainActivity" not in src:
    print("::warning::class MainActivity not found, skip patch")
    sys.exit(0)
if "onBackPressed" in src or "findBackWebView" in src:
    print("::warning::already patched, skip")
    sys.exit(0)
idx = src.index("class MainActivity")
brace = src.index("{", idx)
# 公共返回分发逻辑 + 旧版 onBackPressed + WebView 查找
inject = '''
    private var _backWebView: android.webkit.WebView? = null
    private var _backDispatching = false
    // V3.3.4：兜底复位 Runnable——evaluateJavascript 的回调若因 WebView 销毁/
    // 页面重建等异常不触发，_backDispatching 会永久卡 true，之后所有返回键
    // 都无响应（返回键失灵）。2s 后无条件复位，保证返回键永远可按。
    private val _backReset = Runnable { _backDispatching = false }

    // 统一的返回分发：调用 WebView 里的 window.__onAndroidBack()。
    // 前端约定（见 VideoApp.tsx 的 __onAndroidBack / lib/backStack.ts）：
    //   返回 false = App 已消费本次返回（关了浮层/退横屏等）→ 拦截，不调 super；
    //   返回 true  = 栈空不拦截 → 放行 super.onBackPressed()（退出或 wry 的 goBack）。
    // 注意与注释字面相反：false 才是"已消费"。 evaluateJavascript 的 result 是
    // JSON 串（"true"/"false"），下面按字符串比对。
    private fun dispatchBack(): Boolean {
        if (_backDispatching) return false
        _backDispatching = true
        window.decorView.removeCallbacks(_backReset) // 清掉上一次的兜底定时，避免误伤本次分发
        window.decorView.postDelayed(_backReset, 2000)
        val wv = _backWebView ?: findBackWebView(window?.decorView as? android.view.ViewGroup)
        _backWebView = wv
        if (wv == null) { _backDispatching = false; return false }
        // V4.1.1 ⑧：远程页直通，不再问 JS。主窗口 navigate 到网盘登录页
        // （aliyundrive / quark / uc）后，页面里没有 __onAndroidBack（App 的 JS
        // 不在远程 document 上），IIFE 恒返回 "false"，被下面的 consumed 逻辑
        // 当成"已消费"→ 系统返回/手势返回全部被吞，用户困在登录页出不来。
        // 识别：URL 是 http(s) 且不是本地源（tauri.localhost / dev 的 localhost）。
        // 处置：有历史就 goBack 回本地 App 页（wry 默认回调的同款行为），
        //      无历史才放行 super（退出）。
        val url = wv.url ?: ""
        val isRemote = (url.startsWith("http://") || url.startsWith("https://")) &&
            !url.contains("tauri.localhost") && !url.contains("127.0.0.1") && !url.contains("localhost")
        if (isRemote) {
            try {
                if (wv.canGoBack()) wv.goBack() else runOnUiThread { super.onBackPressed() }
            } catch (e: Exception) { runOnUiThread { super.onBackPressed() } }
            window.decorView.removeCallbacks(_backReset)
            _backDispatching = false
            return true
        }
        wv.evaluateJavascript(
  "(function(){ try { return window.__onAndroidBack ? !!window.__onAndroidBack() : false; } catch(e) { return false; } })()"
        ) { result ->
  val consumed = (result == "false")  // JS 约定："false"=已逐级拦截(不退出)，"true"=放行系统退出
  if (!consumed) runOnUiThread { super.onBackPressed() }
  window.decorView.removeCallbacks(_backReset) // V3.3.4：正常回调到达，取消兜底复位
  _backDispatching = false
        }
        // evaluateJavascript 是异步的，这里先返回 true 表示我们已经接管，
        // 真正的放行在回调里通过 super.onBackPressed() 完成。
        return true
    }

    // Android < 13 兼容路径
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (!dispatchBack()) super.onBackPressed()
    }

    private fun findBackWebView(group: android.view.ViewGroup?): android.webkit.WebView? {
        if (group == null) return null
        for (i in 0 until group.childCount) {
  val child = group.getChildAt(i)
  if (child is android.webkit.WebView) return child
  if (child is android.view.ViewGroup) {
      val found = findBackWebView(child)
      if (found != null) return found
  }
        }
        return null
    }
'''
src = src[:brace + 1] + inject + src[brace + 1:]
# 横屏真旋转 + 系统亮度/音量桥：暴露 JS 可调用的 MuHaiAndroid 对象。
# 不 override 任何 TauriActivity 基类方法（Tauri v2 默认不暴露 onWebViewCreated，override 会编译失败）。
# 改为在 onStart 里 postDelayed 重试找 WebView 绑定（留足挂载时间），onResume 兜底，保证 window.MuHaiAndroid 一定存在。
if "MuHaiAndroid" not in src:
    bridge = '''
    // 播放器原生桥：JS 通过 window.MuHaiAndroid 调用，实现真横屏旋转与系统亮度/音量调节。

    // V3.3.5 A2：删除自写的 OrientationEventListener（原 _startLandscapeSensor/_stopLandscapeSensor）。
    // 实测它反而是病根：自写监听把方向锁成固定 LANDSCAPE/REVERSE_LANDSCAPE，
    // 而 v3.1.0/v3.3.2 用户验证有效的做法是直接交给系统常量 SENSOR_LANDSCAPE——
    // 它自带左右传感器切换，不需要（也不该有）自写监听去抢方向盘。

    // V3.3.7 十一：桥丢失的根因修复。
    // 旧实现里 _muhaiBound 是「一次性开关」——一旦绑过就永久 return，
    // 于是 WebView 被系统回收重建后，新 WebView 上根本没有 MuHaiAndroid，
    // 而前端还在傻等（表现就是「横屏按钮刚开始能用，后来变成竖屏放大」）。
    // 现在记住绑的是哪一个 WebView 实例，实例变了就重新绑一次。
    private var _muhaiBound = false
    private var _muhaiBoundView: java.lang.ref.WeakReference<android.webkit.WebView>? = null
    private val _muhaiHealHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private fun _muhaiBindTo(wv: android.webkit.WebView?) {
        try {
            if (wv == null) return
            val prev = _muhaiBoundView?.get()
            // 未绑过 / 绑过的实例已被回收 / 换了新的 WebView —— 都要重新绑定
            if (!_muhaiBound || prev !== wv) {
                wv.addJavascriptInterface(MuHaiAndroid, "MuHaiAndroid")
                _muhaiBoundView = java.lang.ref.WeakReference(wv)
                _muhaiBound = true
            }
        } catch (e: Exception) { /* ignore */ }
    }
    private fun _muhaiBind() {
        _muhaiBindTo(findBackWebView(window?.decorView as? android.view.ViewGroup))
    }

    // ===== V3.3.10 终极修复：用 wry 官方钩子 onWebViewCreate 绑定桥 =====
    // 真机定位（用户视频 + 「旋转服务未就绪」提示）证明：靠「轮询 decorView 找 WebView」
    // 在部分机型/时序下始终找不到（onStart/onResume 时 WebView 可能尚未挂进视图树，
    // 或 Tauri 的 WebView 挂载路径与递归预期不符）→ 桥永远绑不上 → 横屏点了没反应。
    // 正确做法：wry 的 WryActivity 提供了 `open fun onWebViewCreate(webView: WebView)`，
    //   在 WebView 创建完成的瞬间回调（源码：WryActivity.setWebView() 内调用），
    //   此刻 WebView 100% 存在 —— 直接在这里 addJavascriptInterface 最可靠。
    // 注：方法名是 onWebViewCreate（无 d）；旧代码误写成 onWebViewCreated，override 失败，
    //     才被误判为「Tauri v2 不暴露该钩子」。
    override fun onWebViewCreate(webView: android.webkit.WebView) {
        super.onWebViewCreate(webView)
        _muhaiBindTo(webView)
        // V4.5.2 #7：首帧兜底深色底——JS 起来后 setNavBarColor 会刷成皮肤主色。
        // 覆盖「React 挂载前」那一帧，消除启动白屏。
        try {
            window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.parseColor("#0d0f14")))
            webView.setBackgroundColor(android.graphics.Color.parseColor("#0d0f14"))
        } catch (e: Exception) { /* ignore */ }
        // 兜底：再排一枪，防止个别 ROM 在 onWebViewCreate 之后重建页面导致注入丢失
        _muhaiHealHandler.postDelayed({ _muhaiBind() }, 800)
    }

    // V3.3.9：自愈绑桥——作为 onWebViewCreate 之外的兜底（保留）。
    // V3.3.10 修正：旧版 `_muhaiHealStart()` 里用「同步 run()」启动循环，
    //   且 `removeCallbacks` 会被生命周期方法连续调用互相打断 → 循环刚排上就被取消。
    //   现改为：用 `postDelayed` 排首枪，并用 `_muhaiHealRunning` 幂等标志防重复排循环。
    private var _muhaiHealRunning = false
    private val _muhaiHeal = object : Runnable {
        override fun run() {
            var keep = true
            try {
                val wv = findBackWebView(window?.decorView as? android.view.ViewGroup)
                val prev = _muhaiBoundView?.get()
                if (wv == null) {
                    keep = true // WebView 还没挂上 → 继续等
                } else if (prev == null || prev !== wv || !_muhaiBound) {
                    _muhaiBind() // 未绑 / 换了实例 / 实例被回收 → 重绑
                    keep = true  // 重绑后再验一轮，确认真的绑在当前存活实例上
                } else {
                    keep = false // 已绑在当前存活 WebView 上 → 本循环收工
                }
            } catch (e: Exception) {
                keep = true
            }
            if (keep) {
                _muhaiHealHandler.postDelayed(this, 1000)
            } else {
                _muhaiHealRunning = false
            }
        }
    }
    private fun _muhaiHealStart() {
        // 幂等：已在跑就不重复排；首枪走 postDelayed（不占用 onStart 同步栈，避免过早取不到 window）
        if (_muhaiHealRunning) return
        _muhaiHealRunning = true
        _muhaiHealHandler.postDelayed(_muhaiHeal, 0)
    }

    // ===== V3.4.4 #5：系统导航栏染色（消除用户口中的「底部灰条」）=====
    // App 走 edge-to-edge 后，系统会在导航栏区域叠一层半透明灰罩；把导航栏底色设成
    // 主题 --bg 后，灰罩与页面背景同色，视觉上消失。
    // 诚实说明：Android 15 起系统强制 edge-to-edge 并废弃 navigationBarColor，
    // 在部分机型/版本上可能不生效 —— 此时退化为「灰罩仍在但只压住纯背景区」，不影响可读性。
    var _muhaiNavColor: Int? = null
    var _muhaiNavLight: Boolean = false
    fun _muhaiApplyNavBar() {
        val c = _muhaiNavColor ?: return
        try {
            window.navigationBarColor = c
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                val decor = window.decorView
                val flag = android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                decor.systemUiVisibility =
                    if (_muhaiNavLight) decor.systemUiVisibility or flag
                    else decor.systemUiVisibility and flag.inv()
            }
        } catch (e: Exception) { /* ignore */ }
    }

    // V3.3.7 十一：给前端一个「桥是否真的活着」的自检入口。
    // 前端据此区分「还没绑上」和「绑上了但系统没转」，提示语不再一刀切。
    val MuHaiAndroid = object {
        @android.webkit.JavascriptInterface
        fun isBound(): Boolean = _muhaiBound && _muhaiBoundView?.get() != null
        // V4.5.1：真正退出应用（免责「退出」按钮 / 首页双击返回）。
        // window.close() 与 Tauri 的 getCurrentWindow().close() 在 Android WebView 上都不杀进程，
        // finishAffinity() 结束整个 task，是遥控器「退出」唯一可靠通道。
        @android.webkit.JavascriptInterface
        fun exit() {
            runOnUiThread {
                try { finishAffinity() } catch (e: Exception) { try { finish() } catch (e2: Exception) {} }
            }
        }
        @android.webkit.JavascriptInterface
        fun setOrientation(orientation: String) {
            runOnUiThread {
                _muhaiBind()
                try {
                    // ===== V3.4.3 #4：横屏 180° 翻转（推翻 V3.3.10 的误判）=====
                    // V3.3.10 误以为「SENSOR_LANDSCAPE 同样被系统自动旋转开关按住」，于是开关关闭时
                    // 退化成固定 LANDSCAPE —— 这正是「横屏翻 180° 不跟手」的病根。
                    // 官方定义：SCREEN_ORIENTATION_SENSOR_LANDSCAPE 强制横屏族 + 传感器决定左右，
                    // 且「忽略用户的旋转锁」，故无条件使用：既保「点横屏必转」、又让 180° 翻转跟手，不加任何按钮。
                    when (orientation) {
                        "landscape" -> {
                            // V3.4.3 #4：横屏族 + 传感器决定左右（正横 / 反向横 180° 均自动跟手）。
                            // SCREEN_ORIENTATION_SENSOR_LANDSCAPE 规范上不受系统「自动旋转」开关限制，
                            // 无条件使用：既保「点横屏必转」，又让 180° 翻转跟手，不加任何按钮。
                            requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        }
                        "sensor" -> {
                            // 竖屏态/进播放页：跟随重力（仅系统开关打开时才有意义）
                            requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR
                        }
                        else -> {
                            // 退出横屏/退出点播页：固定竖屏（不受系统开关影响，主页永不乱转）
                            requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                        }
                    }
                } catch (e: Exception) { /* ignore */ }
            }
        }
        // V3.4.4 #5：把主题背景色刷进系统导航栏（light 主题顺便把导航图标转深色）
        // V4.5.2 #7：同时把 window / WebView 背景设成皮肤主色——启动时 React 挂载前、
        // 退出时 WebView 销毁后露出的都是这个色，消除「先白屏再进画面 / 退出白屏」。
        @android.webkit.JavascriptInterface
        fun setNavBarColor(color: String, lightBars: Boolean) {
            runOnUiThread {
                try {
                    val c = android.graphics.Color.parseColor(color)
                    _muhaiNavColor = c
                    _muhaiNavLight = lightBars
                    _muhaiApplyNavBar()
                    window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(c))
                    val wv = _backWebView ?: findBackWebView(window.decorView as? android.view.ViewGroup)
                    wv?.setBackgroundColor(c)
                    // P84：状态栏同步皮肤色 + 图标浅色（深色皮肤配白字，避免看不清）
                    if (android.os.Build.VERSION.SDK_INT >= 21) {
                        window.statusBarColor = c
                        val decor = window.decorView
                        var flags = decor.systemUiVisibility
                        if (android.os.Build.VERSION.SDK_INT >= 23) {
                            // LIGHT_STATUS_BAR 让状态栏图标变深色；仅浅色皮肤才需要。
                            flags = if (lightBars) flags or android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                                    else flags and android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
                        }
                        decor.systemUiVisibility = flags
                    }
                } catch (e: Exception) { /* ignore */ }
            }
        }
        @android.webkit.JavascriptInterface
        fun setBrightness(b: Double) {
            runOnUiThread {
                try {
                    val lp = window.attributes
                    lp.screenBrightness = b.toFloat().coerceIn(0.05f, 1f)
                    window.attributes = lp
                } catch (e: Exception) { /* ignore */ }
            }
        }
        @android.webkit.JavascriptInterface
        fun setVolume(v: Double) {
            runOnUiThread {
                try {
                    val am = getSystemService(android.content.Context.AUDIO_SERVICE) as android.media.AudioManager
                    val max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC)
                    // v3.2.2②：去掉 FLAG_SHOW_UI，避免系统音量面板抢占触摸导致「滑一下灵、接着滑没反应」；
                    // 音量值仍写系统媒体音量，听感照常联动，显示交给播放器自建 HUD。
                    am.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, (v * max).toInt().coerceIn(0, max), 0)
                } catch (e: Exception) { /* ignore */ }
            }
        }
        @android.webkit.JavascriptInterface
        fun getBrightness(): Double {
            return try { (window.attributes.screenBrightness ?: 1f).toDouble() } catch (e: Exception) { 1.0 }
        }
        @android.webkit.JavascriptInterface
        fun getVolume(): Double {
            return try {
                val am = getSystemService(android.content.Context.AUDIO_SERVICE) as android.media.AudioManager
                val max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC)
                val cur = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC)
                if (max <= 0) 0.9 else (cur.toDouble() / max)
            } catch (e: Exception) { 0.9 }
        }
        // ② 原生系统级画中画：点按钮即退出 App、桌面浮 16:9 小窗（A 方案）。
        // 16:9 比例 + 权限检测（国产 ROM 默认关画中画权限，没开则静默放弃由前端提示）。
        @android.webkit.JavascriptInterface
        fun enterPip(): Boolean {
            return try {
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    if (!packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
                        android.util.Log.e("MuHai", "PiP unsupported: FEATURE_PICTURE_IN_PICTURE not present")
                        return false
                    }
                    val builder = android.app.PictureInPictureParams.Builder()
                        .setAspectRatio(android.util.Rational(16, 9))
                    // ④ 尝试清空默认 action，去掉系统画中画的齿轮/关闭等默认按钮
                    // （多数国产 ROM 仍强制保留自身设置钮，去不掉属系统约束，不保证生效）
                    builder.setActions(java.util.ArrayList<android.app.RemoteAction>())
                    val params = builder.build()
                    // Android 12+ 进 PiP 前需先 setPictureInPictureParams，否则部分 ROM 抛异常
                    this@MainActivity.setPictureInPictureParams(params)
                    this@MainActivity.enterPictureInPictureMode(params)
                } else {
                    false
                }
            } catch (e: Exception) {
                android.util.Log.e("MuHai", "enterPip failed: " + (e.message ?: e.toString()))
                false
            }
        }
        // ③ 横屏沉浸模式：隐藏系统导航条/状态栏（粘性沉浸，从边缘内滑临时出现）。
        // 用 legacy systemUiVisibility 标志，全 API 等级可用、不依赖 AndroidX core view。
        @android.webkit.JavascriptInterface
        fun immersive(on: Boolean) {
            runOnUiThread {
                try {
                    val decor = window.decorView
                    if (on) {
                        decor.systemUiVisibility = (android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            or android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            or android.view.View.SYSTEM_UI_FLAG_FULLSCREEN)
                    } else {
                        decor.systemUiVisibility = android.view.View.SYSTEM_UI_FLAG_VISIBLE
                        // V3.4.4 #5：上面这句会清掉导航栏图标明暗标志，退出沉浸后按当前主题恢复一次
                        _muhaiApplyNavBar()
                    }
                } catch (e: Exception) { /* ignore */ }
            }
        }
    }

    // ② 进入/退出画中画时回调前端（小窗全屏钮 → 回到横屏；进入时隐藏控件）
    override fun onPictureInPictureModeChanged(isIn: Boolean, newConfig: android.content.res.Configuration) {
        super.onPictureInPictureModeChanged(isIn, newConfig)
        val wv = _backWebView ?: findBackWebView(window?.decorView as? android.view.ViewGroup)
        wv?.evaluateJavascript("(function(){ if(window.__onPipChanged) window.__onPipChanged(" + (if (isIn) "true" else "false") + "); })()", null)
    }

    '''
    src = src[:brace + 1] + bridge + src[brace + 1:]
# ===== V4.0.10 #4/7/8/10：系统导航栏高度 → 前端 CSS 变量 --navbar =====
# 根因：部分机型/ROM 的 WebView 在 edge-to-edge 下不派发 env(safe-area-inset-bottom)（恒 0），
# 前端 --sab 只能吃 12px 兜底 → Tab 栏 / 离线缓存抽屉 / 启动页跳过按钮被三大金刚导航键盖住。
# 原生 WindowInsets.navigationBars 是权威高度：读出来写进 documentElement 的 --navbar，
# CSS 侧 --sab 升级为 max(env(), 12px, var(--navbar, 0px))，手势机与三键机全覆盖。
if "_injectNavBarInset" not in src:
    navbar = '''
    private var _navbarInjected = false
    @Suppress("DEPRECATION")
    private fun _navBarBottomFrom(insets: android.view.WindowInsets): Int {
        return try {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                insets.getInsets(android.view.WindowInsets.Type.navigationBars()).bottom
            } else {
                insets.systemWindowInsets.bottom
            }
        } catch (e: Exception) { 0 }
    }
    private fun _pushNavBarToWebView() {
        try {
            val decor = window.decorView ?: return
            // V4.1.1 ④：WindowInsets 返回的是物理 px，前端 CSS 要的是 CSS px（dp）。
            // 不除密度的话，3x 屏上 48dp 导航栏会被当成 144px 注入，底部 Tab 直接顶飞。
            val bottom = Math.round(_navBarBottomFrom(decor.rootWindowInsets ?: return) / resources.displayMetrics.density)
            val wv = _backWebView ?: findBackWebView(decor as? android.view.ViewGroup)
            _backWebView = wv
            wv?.evaluateJavascript(
                "(function(){ try { document.documentElement.style.setProperty('--navbar', '" + bottom + "px'); } catch(e) {} })()",
                null
            )
        } catch (e: Exception) { /* ignore */ }
    }
    private fun _injectNavBarInset() {
        if (_navbarInjected) return
        val decor = window.decorView ?: return
        _navbarInjected = true
        // 首屏 + WebView 晚挂载兜底：多排几枪，保证前端一定拿到首值
        decor.post { _pushNavBarToWebView() }
        decor.postDelayed({ _pushNavBarToWebView() }, 300)
        decor.postDelayed({ _pushNavBarToWebView() }, 1500)
        // 后续变化（旋转 / 导航栏显隐）实时跟推；不消费 insets，原样返回给系统
        decor.setOnApplyWindowInsetsListener(object : android.view.View.OnApplyWindowInsetsListener {
            override fun onApplyWindowInsets(v: android.view.View, insets: android.view.WindowInsets): android.view.WindowInsets {
                try {
                    // V4.1.1 ④：同上——物理 px 换算成 CSS px 再注入
                    val bottom = Math.round(_navBarBottomFrom(insets) / resources.displayMetrics.density)
                    val wv = _backWebView ?: findBackWebView(window?.decorView as? android.view.ViewGroup)
                    _backWebView = wv
                    wv?.evaluateJavascript(
                        "(function(){ try { document.documentElement.style.setProperty('--navbar', '" + bottom + "px'); } catch(e) {} })()",
                        null
                    )
                } catch (e: Exception) { /* ignore */ }
                return insets
            }
        })
        decor.requestApplyInsets()
    }

    '''
    src = src[:brace + 1] + navbar + src[brace + 1:]
# 绑桥时机：onStart 内 postDelayed 重试（WebView 在 onCreate 后才挂进 decorView），
# onResume 再兜底一次，确保 window.MuHaiAndroid 一定存在。不新增 onCreate，避免与 Tauri 自带 onCreate 冲突。
# Q20：更长的重试序列；V3.3.0 #7：加长到 600/1500/3000/6000/10000ms——
#      慢机型 WebView 挂载可晚于 3s，之前 3s 内绑不上，点横屏就只剩 CSS 放大。
bind_code = '''
        _muhaiHealStart()
        _injectNavBarInset()

'''
if "fun onStart(" not in src:
    onstart = '''
    override fun onStart() {
        super.onStart()
        // V4.5.4 #12：尽早设深色窗口底（早于 onWebViewCreate），消除启动白屏
        try {
            window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.parseColor("#0d0f14")))
        } catch (e: Exception) { /* ignore */ }
        _muhaiHealStart()
        _injectNavBarInset()
    }

    '''
    src = src[:brace + 1] + onstart + src[brace + 1:]
else:
    import re
    src = re.sub(r'(super\.onStart\(\)\s*\n)', r'\1' + bind_code, src, count=1)
if "fun onResume(" not in src:
    onresume = '''
    override fun onResume() {
        super.onResume()
        _muhaiHealStart()
        _injectNavBarInset()
    }

    '''
    src = src[:brace + 1] + onresume + src[brace + 1:]
else:
    import re
    src = re.sub(r'(super\.onResume\(\)\s*\n)', r'\1' + bind_code, src, count=1)
# Q20：onWindowFocusChanged 兜底——App 从后台回前台（清后台重开/切回）时再绑一次，
# 解决"清后台重开不能横"的桥丢失问题
if "fun onWindowFocusChanged(" not in src:
    onfocus = '''
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) _muhaiHealStart()
    }

    '''
    src = src[:brace + 1] + onfocus + src[brace + 1:]
open(path, "w", encoding="utf-8").write(src)
print(f"Patched {path} with Android back-button + MuHaiAndroid bridge")