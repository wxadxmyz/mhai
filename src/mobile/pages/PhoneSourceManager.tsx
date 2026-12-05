// 手机端「源管理」二级页：影视源 / 直播源分区，各自只填地址即可添加（名字自动生成）。
// 左滑删除、点击看详情；仓库地址给出真实资源入口说明。弹窗统一居中偏上，避免输入法遮挡。
import { useEffect, useRef, useState } from 'react';
import type { SourceConfig } from '@/engine';
import { pushBackHandler } from '@/lib/backStack';
import { PhoneIcon } from '../icons';

type EditTarget = { id?: string; name: string; url: string; kind: 'vod' | 'live' } | null;

// 从 URL 自动生成名字（去 www / 端口 / 路径 / m3u 后缀）
function nameFromUrl(url: string, kind: 'vod' | 'live'): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const parts = host.split('.');
    const main = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    const base = decodeURIComponent(main || '');
    if (!base) return kind === 'live' ? '直播源' : '影视源';
    return kind === 'live' ? `${base}直播` : base;
  } catch {
    return kind === 'live' ? '直播源' : '影视源';
  }
}

export function PhoneSourceManager({
  sources,
  toast,
  onAdd,
  onUpdate,
  onRemove,
  onBack,
}: {
  sources: SourceConfig[];
  toast: (m: string) => void;
  onAdd: (form: { name: string; type: 'tvbox' | 'normal' | 'lives-direct'; baseUrl: string; usage?: 'vod' | 'live' }) => void;
  onUpdate: (id: string, patch: Partial<SourceConfig>) => void;
  onRemove: (id: string) => void;
  onBack: () => void;
}) {
  const [detail, setDetail] = useState<SourceConfig | null>(null);
  const [edit, setEdit] = useState<EditTarget>(null);
  const [delTarget, setDelTarget] = useState<SourceConfig | null>(null);
  const [alert, setAlert] = useState<{ title: string; body: string } | null>(null);
  const [editUrl, setEditUrl] = useState('');
  // 第11条：名字 + 地址两个输入框
  const [editName, setEditName] = useState('');
  const [swiped, setSwiped] = useState<string | null>(null);
  const touchX = useRef<number>(0);

  // 三级弹窗（详情/添加编辑/删除确认/信息）打开时压入返回栈：返回键/手势优先关最上层弹窗，
  // 而不是直接退掉源管理二级页。有弹窗时消费返回，无弹窗时放行交页面级退二级页。
  useEffect(() => {
    const hasPopup = detail || edit || delTarget || alert;
    if (!hasPopup) return;
    return pushBackHandler(() => {
      if (alert) { setAlert(null); return true; }
      if (delTarget) { setDelTarget(null); return true; }
      if (edit) { setEdit(null); return true; }
      if (detail) { setDetail(null); return true; }
      return false;
    });
  }, [detail, edit, delTarget, alert]);

  // 第12条(v1.0.9)：按用途 usage 分类（新源），兼容旧数据——旧直播源靠 type==='lives-direct' 识别。
  // 这样直播 .json 配置即使 type='tvbox'（为展开 lives[]），也会归到直播源而非影视源。
  const isLive = (s: SourceConfig) => s.usage === 'live' || (!s.usage && s.type === 'lives-direct');
  const videoSources = sources.filter((s) => !isLive(s));
  const liveSources = sources.filter(isLive);

  const openEdit = (kind: 'vod' | 'live', s?: SourceConfig) => {
    if (s) {
      setEdit({ id: s.id, name: s.name, url: s.baseUrl, kind });
      setEditUrl(s.baseUrl);
      setEditName(s.name);
    } else {
      setEdit({ name: '', url: '', kind });
      setEditUrl('');
      setEditName('');
    }
    setDetail(null);
  };
  const saveEdit = () => {
    const url = editUrl.trim();
    if (!url) return toast('请填写接口地址');
    if (!/^https?:\/\//i.test(url)) return toast('地址需以 http(s):// 开头');
    const kind = edit?.kind ?? 'vod';
    const name = editName.trim() || nameFromUrl(url, kind);
    // v1.0.14 第3/6条：先关弹窗再做数据操作 + try/finally 兜底，
    // 避免 onAdd/onUpdate 触发的 useSyncExternalStore 同步重渲染穿插导致 setEdit(null) 丢失。
    setEdit(null);
    try {
      if (edit?.id) {
        onUpdate(edit.id, { name, baseUrl: url });
        toast('已保存修改');
      } else {
        // 第9条(v1.0.8)：直播类按内容判断——.json 配置存 tvbox，纯 .m3u 直链才存 lives-direct，
        // 否则 all-live.json 这类 tvbox 直播配置被当单条 m3u 解析 → 直播页聚合不到频道。
        const type = kind === 'live'
          ? (/\.m3u8?(?:[?#]|$)/i.test(url) ? 'lives-direct' : 'tvbox')
          : 'tvbox';
        onAdd({ name, type, baseUrl: url, usage: kind });
        toast(kind === 'live' ? '已添加直播源' : '已添加影视源');
      }
    } finally {
      setEdit(null);
    }
  };
  const confirmDel = () => {
    if (!delTarget) return;
    // v1.0.14 第3/6条：先关弹窗再做数据操作 + try/finally 兜底。
    setDelTarget(null);
    setDetail(null);
    try {
      onRemove(delTarget.id);
      toast('已删除');
    } finally {
      setDelTarget(null);
      setDetail(null);
    }
  };

  const onTouchStart = (e: React.TouchEvent) => {
    touchX.current = e.touches[0].clientX;
  };
  const onTouchEnd = (e: React.TouchEvent, id: string) => {
    const dx = e.changedTouches[0].clientX - touchX.current;
    if (dx < -30) setSwiped(id);
    else if (dx > 20) setSwiped(null);
  };

  const srcRow = (s: SourceConfig, kind: 'vod' | 'live') => (
    <div className="src-swipe" key={s.id}>
      <button className="del" onClick={() => setDelTarget(s)}>删除</button>
      <div
        className="src-item"
        style={{ transform: swiped === s.id ? 'translateX(-78px)' : 'translateX(0)' }}
        onTouchStart={onTouchStart}
        onTouchEnd={(e) => onTouchEnd(e, s.id)}
        onClick={() => (swiped === s.id ? setSwiped(null) : setDetail(s))}
      >
        <div className="si"><PhoneIcon name={kind === 'live' ? 'i-live' : 'i-package'} /></div>
        <div className="sb"><b>{s.name}</b><small>{s.baseUrl}</small></div>
        {/* v1.0.12 第11条：显示添加时检测的真实结果；老数据无 health 时按"正常"兼容 */}
        <span className={`tag${s.extra?.health === 'fail' ? ' tag-bad' : s.extra?.health === 'checking' ? ' tag-wait' : ''}`}>
          {s.extra?.health === 'checking' ? '检测中' : s.extra?.health === 'fail' ? '异常' : '正常'}
        </span>
      </div>
    </div>
  );

  return (
    <div className="page show" id="p-sub">
      <div className="sub-hd">
        <div className="back" onClick={onBack}>
          <PhoneIcon name="i-back" />
        </div>
        <span>源管理</span>
      </div>
      <div className="line-card" id="subBody">
        <div className="sub2-t">影视源 · {videoSources.length} 个</div>
        {videoSources.map((s) => srcRow(s, 'vod'))}
        <div className="btn-add" onClick={() => openEdit('vod')}>＋ 添加影视源</div>

        <div className="sub2-t">直播源 · {liveSources.length} 个</div>
        {liveSources.map((s) => srcRow(s, 'live'))}
        <div className="btn-add" onClick={() => openEdit('live')}>＋ 添加直播源</div>

        <div className="sub2-t">仓库地址</div>
        <div className="src-item" onClick={() => setAlert({ title: '订阅仓库', body: '批量导入影视源：把影视仓 / 苹果 CMS 配置地址填入「添加影视源」即可。<br><br>直播源：把 m3u 订阅地址填入「添加直播源」即可。<br><br>源链接需自行添加，App 不内置任何片源。' })}>
          <div className="si"><PhoneIcon name="i-link" /></div>
          <div className="sb"><b>订阅说明</b><small>查看如何添加影视源与直播源</small></div>
          <PhoneIcon name="i-chev" />
        </div>
      </div>

      {/* 详情弹窗 */}
      {detail && (
        <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setDetail(null)}>
          <div className="cbox" onClick={(e) => e.stopPropagation()}>
            <h4>{detail.name}</h4>
            <p>接口地址：{detail.baseUrl}<br />类型：{detail.type === 'lives-direct' ? '直播源' : '影视源'}</p>
            <div className="btns">
              <button className="btn ghost" onClick={() => setDetail(null)}>返回</button>
              <button className="btn" onClick={() => openEdit(detail.type === 'lives-direct' ? 'live' : 'vod', detail)}>编辑</button>
              <button className="btn danger" onClick={() => { setDelTarget(detail); setDetail(null); }}>删除</button>
            </div>
          </div>
        </div>
      )}

      {/* 添加/编辑弹窗：名字 + 地址两个输入框（第11条） */}
      {edit && (
        <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setEdit(null)}>
          <div className="cbox" onClick={(e) => e.stopPropagation()}>
            <h4>{edit.id ? '编辑' : '添加'}{edit.kind === 'live' ? '直播源' : '影视源'}</h4>
            <p>填写名称与地址，名称留空则自动生成。</p>
            <input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="源名称"
            />
            <input
              value={editUrl}
              onChange={(e) => setEditUrl(e.target.value)}
              placeholder={edit.kind === 'live' ? 'm3u 订阅地址 https://…' : '接口地址 https://…'}
            />
            <div className="btns">
              <button className="btn ghost" onClick={() => setEdit(null)}>取消</button>
              <button className="btn" onClick={saveEdit}>保存</button>
            </div>
          </div>
        </div>
      )}

      {/* 删除确认弹窗 */}
      {delTarget && (
        <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setDelTarget(null)}>
          <div className="cbox" onClick={(e) => e.stopPropagation()}>
            <h4>删除源</h4>
            <p>确定删除「{delTarget.name}」？删除后需要时可重新添加。</p>
            <div className="btns">
              <button className="btn ghost" onClick={() => setDelTarget(null)}>取消</button>
              <button className="btn danger" onClick={confirmDel}>删除</button>
            </div>
          </div>
        </div>
      )}

      {/* 信息弹窗（仓库地址说明） */}
      {alert && (
        <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setAlert(null)}>
          <div className="cbox" onClick={(e) => e.stopPropagation()}>
            <h4>{alert.title}</h4>
            <p dangerouslySetInnerHTML={{ __html: alert.body }} />
            <div className="btns">
              <button className="btn" onClick={() => setAlert(null)}>知道了</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
