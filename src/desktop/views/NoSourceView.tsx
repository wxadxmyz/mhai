// 桌面端无源引导页（定版 §11）：真实扫码推送二维码 + 三步引导 + 手动添加源入口。
// 二维码内容 = 局域网接收端点（复用与 TV 相同的 start_push_listener 后端契约）。
import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { invoke } from '@tauri-apps/api/core';

interface ListenerInfo {
  ip: string;
  port: number;
  token: string;
}

export function NoSourceView({
  onManualAdd,
  onPushPayload,
}: {
  onManualAdd: () => void;
  onPushPayload: (payload: string) => void;
}) {
  const [qr, setQr] = useState('');
  const [endpoint, setEndpoint] = useState('等待接收服务…');
  const [polled, setPolled] = useState(false);
  const pushRef = useRef(onPushPayload);
  pushRef.current = onPushPayload;

  useEffect(() => {
    let alive = true;
    let timer = 0;
    (async () => {
      try {
        const r = await invoke<ListenerInfo>('start_push_listener');
        if (!alive) return;
        const url = `http://${r.ip}:${r.port}/?token=${encodeURIComponent(r.token)}&type=source`;
        setEndpoint(`${r.ip}:${r.port}`);
        try {
          setQr(await QRCode.toDataURL(url, { width: 260, margin: 1 }));
        } catch {
          /* 二维码生成失败不影响手动添加 */
        }
        // 轮询：收到推送后由上层触发刷新（这里仅标记状态，添加动作交给 store 单例）
        timer = window.setInterval(async () => {
          try {
            const payload = await invoke<string | null>('poll_push_result', { token: r.token });
            if (payload && alive) {
              pushRef.current(payload);
              setPolled(true);
              window.clearInterval(timer);
              invoke('stop_push_listener', { token: r.token }).catch(() => {});
            }
          } catch {
            /* 静默重试 */
          }
        }, 1500);
      } catch {
        if (alive) setEndpoint('接收服务不可用，请用手动添加');
      }
    })();
    return () => {
      alive = false;
      if (timer) window.clearInterval(timer);
    };
  }, []);

  return (
    <div className="d-nosrc">
      <svg className="d-bigicon" viewBox="0 0 512 512">
        <use href="#muhai-logo" />
      </svg>
      <h2>{polled ? '已收到推送，正在加载…' : '还没有影视源'}</h2>
      <p>幕海本身不提供任何内容。添加影视源后，即可浏览、搜索与播放海量影片。</p>
      <div className="d-qr-panel">
        <div className="d-qr-code" style={{ display: 'grid', placeItems: 'center' }}>
          {qr ? (
            <img src={qr} alt="扫码推送" style={{ width: '100%', height: '100%' }} />
          ) : (
            <span style={{ color: '#0a0c15', fontSize: 11 }}>二维码</span>
          )}
        </div>
        <div className="d-qr-info">
          <b>扫码推送影视源</b>
          <p>用手机幕海 App 扫描二维码，即可把影视源一键推送到这台电脑，添加后自动回到首页加载内容。</p>
          <span className="d-addr">{endpoint}</span>
        </div>
      </div>
      <div className="d-steps">
        <div className="d-step">
          <b>01</b>
          <span>
            扫码推送
            <br />
            手机扫码一键添加
          </span>
        </div>
        <div className="d-step">
          <b>02</b>
          <span>
            导入链接
            <br />
            粘贴订阅地址
          </span>
        </div>
        <div className="d-step">
          <b>03</b>
          <span>
            手动填写
            <br />
            名称 + 接口地址
          </span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '.7rem', justifyContent: 'center', flexWrap: 'wrap' }}>
        <button className="d-btn-primary" onClick={onManualAdd}>
          <svg className="d-i">
            <use href="#i-plus" />
          </svg>
          手动添加源
        </button>
      </div>
    </div>
  );
}
