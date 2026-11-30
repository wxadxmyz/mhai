// 手机端「源管理」二级页：1:1 定版原型 §7 renderSourcePage / sourceDetail / openAddSource / delSource / bindSrcSwipe。
// 结构：影视源列表(左滑删除+点击详情) → 添加影视源 → 直播源区 → 仓库地址区；三个弹窗：详情/添加编辑/删除确认。
import { useRef, useState } from 'react';
import type { SourceConfig } from '@/engine';
import { PhoneIcon } from '../icons';

type EditTarget = { id?: string; name: string; url: string } | null;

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
  onAdd: (form: { name: string; type: 'tvbox' | 'normal'; baseUrl: string }) => void;
  onUpdate: (id: string, patch: Partial<SourceConfig>) => void;
  onRemove: (id: string) => void;
  onBack: () => void;
}) {
  const [detail, setDetail] = useState<SourceConfig | null>(null);
  const [edit, setEdit] = useState<EditTarget>(null);
  const [delTarget, setDelTarget] = useState<SourceConfig | null>(null);
  const [alert, setAlert] = useState<{ title: string; body: string } | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [swiped, setSwiped] = useState<string | null>(null);
  const touchX = useRef<number>(0);

  const videoSources = sources.filter((s) => s.type !== 'lives-direct');
  const liveSources = sources.filter((s) => s.type === 'lives-direct');

  const openEdit = (s?: SourceConfig) => {
    if (s) {
      setEdit({ id: s.id, name: s.name, url: s.baseUrl });
      setEditName(s.name);
      setEditUrl(s.baseUrl);
    } else {
      setEdit({ name: '', url: '' });
      setEditName('');
      setEditUrl('');
    }
    setDetail(null);
  };
  const saveEdit = () => {
    const name = editName.trim();
    const url = editUrl.trim();
    if (!name || !url) return toast('请填写名称和地址');
    if (edit?.id) {
      onUpdate(edit.id, { name, baseUrl: url });
      toast('已保存修改');
    } else {
      onAdd({ name, type: 'tvbox', baseUrl: url });
      toast('已添加影视源');
    }
    setEdit(null);
  };
  const confirmDel = () => {
    if (!delTarget) return;
    onRemove(delTarget.id);
    setDelTarget(null);
    setDetail(null);
    toast('已删除影视源');
  };

  // 左滑手势：touchstart 记录起点，touchend 判断位移（原型 bindSrcSwipe 阈值 -39px）
  const onTouchStart = (e: React.TouchEvent, id: string) => {
    touchX.current = e.touches[0].clientX;
  };
  const onTouchEnd = (e: React.TouchEvent, id: string) => {
    const dx = e.changedTouches[0].clientX - touchX.current;
    if (dx < -30) setSwiped(id);
    else if (dx > 20) setSwiped(null);
  };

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
        {videoSources.map((s) => (
          <div className="src-swipe" key={s.id}>
            <button className="del" onClick={() => setDelTarget(s)}>删除</button>
            <div
              className="src-item"
              style={{ transform: swiped === s.id ? 'translateX(-78px)' : 'translateX(0)' }}
              onTouchStart={(e) => onTouchStart(e, s.id)}
              onTouchEnd={(e) => onTouchEnd(e, s.id)}
              onClick={() => (swiped === s.id ? setSwiped(null) : setDetail(s))}
            >
              <div className="si"><PhoneIcon name="i-package" /></div>
              <div className="sb"><b>{s.name}</b><small>{s.baseUrl}</small></div>
              <span className="tag">正常</span>
            </div>
          </div>
        ))}
        <div className="btn-add" onClick={() => openEdit()}>＋ 添加影视源</div>

        <div className="sub2-t">直播源 · {liveSources.length} 个</div>
        {liveSources.length ? liveSources.map((s) => (
          <div className="src-item" key={s.id} onClick={() => setAlert({ title: '直播源详情', body: `接口地址：${s.baseUrl}<br>类型：直播源<br>状态：正常` })}>
            <div className="si"><PhoneIcon name="i-live" /></div>
            <div className="sb"><b>{s.name}</b><small>直播订阅 · m3u</small></div>
            <span className="tag">正常</span>
          </div>
        )) : (
          <div className="src-item" onClick={() => setAlert({ title: '直播源详情', body: '接口地址：暂无<br>类型：直播源<br>在「添加影视源」中粘贴 m3u 订阅即可观看' })}>
            <div className="si"><PhoneIcon name="i-live" /></div>
            <div className="sb"><b>综合直播</b><small>央视 / 卫视 · 添加 m3u 订阅</small></div>
            <span className="tag">正常</span>
          </div>
        )}

        <div className="sub2-t">仓库地址</div>
        <div className="src-item" onClick={() => setAlert({ title: '订阅仓库', body: '仓库地址：https://github.com/wxadxmyz/muhai<br>用于批量导入源地址' })}>
          <div className="si"><PhoneIcon name="i-link" /></div>
          <div className="sb"><b>订阅仓库</b><small>批量导入源地址</small></div>
          <PhoneIcon name="i-chev" />
        </div>
      </div>

      {/* 详情弹窗：返回 / 编辑 / 删除 */}
      {detail && (
        <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setDetail(null)}>
          <div className="cbox" onClick={(e) => e.stopPropagation()}>
            <h4>{detail.name}</h4>
            <p>接口地址：{detail.baseUrl}<br />状态：正常 · 响应 0.3s</p>
            <div className="btns">
              <button className="btn ghost" onClick={() => setDetail(null)}>返回</button>
              <button className="btn" onClick={() => openEdit(detail)}>编辑</button>
              <button className="btn danger" onClick={() => { setDelTarget(detail); setDetail(null); }}>删除</button>
            </div>
          </div>
        </div>
      )}

      {/* 添加/编辑弹窗 */}
      {edit && (
        <div className="ov ov-center show" onClick={(e) => e.target === e.currentTarget && setEdit(null)}>
          <div className="cbox" onClick={(e) => e.stopPropagation()}>
            <h4>{edit.id ? '编辑影视源' : '添加影视源'}</h4>
            <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="源名称，如：影视仓 · 多线" />
            <input value={editUrl} onChange={(e) => setEditUrl(e.target.value)} placeholder="接口地址 https://…" />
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
            <h4>删除影视源</h4>
            <p>确定删除「{delTarget.name}」？删除后需要时可重新添加。</p>
            <div className="btns">
              <button className="btn ghost" onClick={() => setDelTarget(null)}>取消</button>
              <button className="btn danger" onClick={confirmDel}>删除</button>
            </div>
          </div>
        </div>
      )}

      {/* 信息弹窗（直播源/仓库地址） */}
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
