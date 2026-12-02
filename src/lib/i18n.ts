// 界面语言切换（第4条 v1.0.8）
// 设计原则：
//  - 默认简体中文（zh-CN）时完全不激活，不启动 observer、不改任何 DOM —— 对绝大多数用户零风险零开销。
//  - 仅当用户切到繁体(zh-TW)/英文(en)时，才对界面的文本节点做转换；用 MutationObserver 持续工作，
//    以兼容 React 重渲染（React 把文本写回中文后，下一拍再译成目标语言）。
//  - 记录每个文本节点的「原文」与「上次应用的语言」，可正确在三种语言间来回切换并还原。
//  - 不触碰 input/textarea/可编辑区与脚本样式节点，避免污染用户输入。

import { getSettings } from '@/lib/settings';

type Lang = 'zh-CN' | 'zh-TW' | 'en';

/* ---------------- 简体 -> 繁体（覆盖界面高频字，逐字转换） ---------------- */
const S2T: Record<string, string> = {
  一:'一',三:'三',上:'上',下:'下',不:'不',与:'與',业:'業',丢:'丟',
  两:'两',严:'嚴',个:'個',中:'中',为:'爲',主:'主',么:'麼',也:'也',
  买:'買',乱:'亂',了:'了',二:'二',于:'於',亮:'亮',什:'什',仅:'僅',
  从:'從',们:'們',件:'件',份:'份',优:'優',会:'會',伸:'伸',但:'但',
  体:'體',余:'餘',使:'使',侵:'侵',保:'保',修:'修',候:'候',停:'停',
  储:'儲',先:'先',免:'免',入:'入',全:'全',共:'共',关:'關',内:'內',
  册:'冊',再:'再',冲:'沖',冷:'冷',出:'出',击:'擊',分:'分',列:'列',
  删:'删',别:'別',到:'到',前:'前',剧:'劇',剪:'剪',功:'功',加:'加',
  动:'動',助:'助',化:'化',协:'協',单:'單',卡:'卡',卫:'衛',历:'歷',
  原:'原',参:'參',及:'及',双:'雙',反:'反',发:'發',取:'取',变:'變',
  叠:'疊',可:'可',台:'台',右:'右',号:'號',后:'後',启:'啟',告:'告',
  员:'員',和:'和',哪:'哪',商:'商',回:'回',团:'團',图:'圖',在:'在',
  地:'地',场:'場',坏:'壞',型:'型',墙:'牆',壁:'壁',备:'備',复:'復',
  多:'多',太:'太',失:'失',头:'頭',好:'好',存:'存',完:'完',密:'密',
  对:'對',少:'少',就:'就',尾:'尾',局:'局',层:'層',屏:'屏',展:'展',
  左:'左',已:'已',帧:'幀',帮:'幫',常:'常',幕:'幕',应:'應',底:'底',
  度:'度',建:'建',开:'開',异:'異',弃:'棄',式:'式',弹:'彈',当:'當',
  录:'錄',影:'影',很:'很',忘:'忘',态:'態',怎:'怎',总:'總',恢:'恢',
  您:'您',情:'情',意:'意',感:'感',成:'成',我:'我',或:'或',所:'所',
  找:'找',报:'報',拉:'拉',持:'持',挂:'掛',按:'按',换:'換',据:'據',
  授:'授',提:'提',搜:'搜',摸:'摸',播:'播',支:'支',收:'收',改:'改',
  放:'放',效:'效',数:'數',整:'整',断:'斷',新:'新',方:'方',无:'無',
  旧:'舊',时:'時',明:'明',是:'是',显:'顯',晰:'晰',暂:'暫',暖:'暖',
  暗:'暗',更:'更',替:'替',最:'最',有:'有',未:'未',本:'本',权:'權',
  果:'果',标:'標',样:'樣',格:'格',检:'檢',楚:'楚',模:'模',横:'橫',
  次:'次',欢:'歡',止:'止',正:'正',每:'每',永:'永',没:'沒',注:'注',
  浅:'淺',测:'測',浏:'瀏',海:'海',消:'消',深:'深',添:'添',清:'清',
  源:'源',滑:'滑',灵:'靈',点:'點',照:'照',片:'片',版:'版',率:'率',
  现:'現',理:'理',生:'生',用:'用',电:'電',画:'畫',留:'留',痕:'痕',
  登:'登',的:'的',盘:'盤',看:'看',码:'碼',硬:'硬',确:'确',示:'示',
  种:'種',积:'積',稍:'稍',空:'空',竖:'豎',第:'第',签:'簽',简:'簡',
  管:'管',类:'類',索:'索',繁:'繁',级:'級',纸:'紙',线:'線',细:'細',
  结:'結',续:'續',维:'維',缓:'緩',编:'编',缩:'縮',网:'網',罩:'罩',
  置:'置',者:'者',而:'而',能:'能',舍:'捨',色:'色',节:'節',藏:'藏',
  裁:'裁',要:'要',见:'見',观:'觀',视:'視',览:'覽',解:'解',触:'觸',
  言:'言',警:'警',认:'認',议:'議',记:'記',许:'許',设:'設',试:'試',
  该:'該',详:'详',语:'語',误:'誤',说:'說',请:'請',谁:'誰',调:'調',
  谢:'謝',败:'敗',账:'帳',质:'質',购:'購',费:'費',赏:'賞',起:'起',
  路:'路',软:'軟',载:'載',辑:'輯',输:'輸',边:'邊',过:'過',迎:'迎',
  返:'返',还:'還',这:'這',进:'進',远:'遠',连:'連',退:'退',适:'適',
  逆:'逆',选:'選',透:'透',速:'速',道:'道',遮:'遮',那:'那',部:'部',
  都:'都',重:'重',针:'針',钮:'鈕',锁:'鎖',错:'錯',键:'鍵',长:'長',
  闭:'閉',闲:'闲',间:'間',队:'隊',除:'除',隐:'隱',隔:'隔',集:'集',
  需:'需',静:'靜',面:'面',页:'頁',顶:'頂',顺:'順',频:'頻',题:'題',
  风:'風',饰:'飾',馈:'饋',默:'默',齐:'齊',
};

/* ---------------- 英文词典（整节点精确匹配；未命中保留原文） ---------------- */
const EN: Record<string, string> = {
  'English':'English','SD 卡':'SD Card','三列网格':'3-Column Grid','上集':'Previous',
  '下载':'Downloads','下载中':'Downloading','下载管理':'Download Manager','下集':'Next',
  '两列卡片':'2-Column Cards','个性设置':'Personalization','仅 Wi-Fi 下载':'Wi-Fi Only','使用本地流式代理':'Local Stream Proxy',
  '保存':'Save','倍速':'Speed','全部':'All','关于':'About',
  '关闭':'Off','内部存储':'Internal Storage','删除':'Delete','加载中':'Loading',
  '单一清晰度':'Single Quality','历史':'History','原始':'Original','取消':'Cancel',
  '完成':'Done','已完成':'Completed','已挂载列表':'Mounted List','已是最新':'Up to date',
  '并发下载数':'Concurrent Downloads','开发者调试':'Developer','开启':'On','弹幕':'Danmaku',
  '弹幕关':'Danmaku Off','当前清晰度':'Current Quality','影视':'Movies & TV','影视源':'Video Sources',
  '我的':'Mine','投屏':'Cast','拉伸':'Stretch','搜索':'Search',
  '搜索结果样式':'Search Result Style','播放设置':'Playback','收藏':'Favorites','无痕模式':'Incognito',
  '显示媒体链路诊断':'Show Media Diagnostics','暂无':'None','更多':'More','未登录':'Not logged in',
  '检查更新':'Check Update','正在搜索':'Searching','海报展示样式':'Poster Layout','添加源':'Add Source',
  '清晰度':'Quality','片头':'Intro','片尾':'Outro','版本':'Version',
  '直播':'Live','硬件解码':'Hardware Decode','确定':'OK','确认':'OK',
  '简体中文':'简体中文','繁體中文':'繁體中文','线路':'Lines','缓冲时间':'Buffer Time',
  '缓存后续集数':'Cache Next Episodes','缓存存放位置':'Cache Location','缓存清晰度':'Cache Quality','缓存设置':'Cache',
  '网盘':'Cloud Drive','网盘 Token':'Cloud Token','网盘浏览（alist）':'Cloud Browse (alist)','网盘登录':'Cloud Login',
  '裁剪':'Crop','设置':'Settings','语言':'Language','返回':'Back',
  '适应':'Fit','选集':'Episodes','重播':'Replay','重试':'Retry',
  '首页':'Home','首页壁纸':'Home Wallpaper','默认':'Default',
};

/* ---------------- 运行时 ---------------- */
let currentLang: Lang = 'zh-CN';
let observer: MutationObserver | null = null;
const source = new WeakMap<Text, string>();       // 文本节点原文
const appliedLang = new WeakMap<Text, Lang>();     // 该节点上次应用的语言
const pending = new Set<Text>();
let scheduled = false;

function translate(src: string, lang: Lang): string {
  if (lang === 'zh-CN' || !src.trim()) return src;
  if (lang === 'en') return EN[src] ?? src;
  // zh-TW：逐字转换（英文/数字/标点原样保留）
  return src.replace(/./gu, (ch) => S2T[ch] ?? ch);
}

function shouldSkip(t: Text): boolean {
  const p = t.parentElement;
  if (!p) return true;
  const tag = p.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'OPTION') return true;
  if (p.isContentEditable) return true;
  return false;
}

function applyNode(t: Text, lang: Lang): void {
  if (shouldSkip(t)) return;
  const cur = t.nodeValue ?? '';
  if (!cur.trim()) return;
  const src = source.get(t);
  const aLang = appliedLang.get(t);
  // 当前值是否就是「上次用 aLang 翻译原文」的结果？
  if (src !== undefined && aLang !== undefined && cur === translate(src, aLang)) {
    if (aLang === lang) return; // 未变化：是我们自己写入的，跳过，避免死循环
    // 语言变了：下面用原文按新语言重译
  } else {
    // 当前值不是译文（首次出现，或被 React 写回原文）：记为新原文
    source.set(t, cur);
  }
  const target = translate(source.get(t)!, lang);
  appliedLang.set(t, lang);
  if (t.nodeValue !== target) t.nodeValue = target;
}

function collect(node: Node): void {
  if (node.nodeType === Node.TEXT_NODE) {
    pending.add(node as Text);
    return;
  }
  const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = tw.nextNode())) pending.add(n as Text);
}

function flush(): void {
  scheduled = false;
  const nodes = [...pending];
  pending.clear();
  for (const t of nodes) applyNode(t, currentLang);
}

function schedule(nodes: Node[]): void {
  for (const n of nodes) collect(n);
  if (scheduled) return;
  scheduled = true;
  (window.requestAnimationFrame || ((cb: FrameRequestCallback) => setTimeout(cb, 16) as unknown as number))(flush);
}

function ensureObserver(): void {
  if (observer) return;
  observer = new MutationObserver((records) => {
    const nodes: Node[] = [];
    for (const r of records) {
      if (r.type === 'characterData') nodes.push(r.target);
      else if (r.type === 'childList') {
        r.addedNodes.forEach((n) => nodes.push(n));
      }
    }
    if (nodes.length) schedule(nodes);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

function rescanAll(): void {
  collect(document.body);
  flush();
}

/** 应用语言。由设置切换处与启动时调用。 */
export function applyLanguage(lang: string | undefined): void {
  const next: Lang = lang === 'zh-TW' || lang === 'en' ? lang : 'zh-CN';
  currentLang = next;
  if (next === 'zh-CN') {
    // 简体：还原所有已翻译节点，然后停止 observer（零开销）
    for (const t of [...pending]) applyNode(t, next);
    pending.clear();
    rescanAll();
    if (observer) { observer.disconnect(); observer = null; }
    return;
  }
  ensureObserver();
  rescanAll();
}

/** 启动时调用，按已保存设置恢复语言。 */
export function initLanguage(): void {
  try { applyLanguage(getSettings().uiLanguage); } catch { /* 忽略：默认简体 */ }
}
