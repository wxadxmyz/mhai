// 手机端投屏浮窗：真实 DLNA 扫描（dlnascan）+ 推送（castvideo），竖屏/横屏/直播共用。
// 纯 Web 原型下后端命令不可用，优雅降级给出可操作提示，不假装有设备。
// v1.0.12 第7条：扫描超时 8s（原 4s 太短）+ 手动输入设备地址兜底（SSDP 收不到时也能投）。
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { PhoneIcon } from './icons';

interface DlnaDevice {
  name: string;
  location: string;
  controlUrl: string;
}

export function PhoneCastSheet({
  videoUrl,
  toast,
}: {
  videoUrl?: string;
  toast: (m: string) => void;
}) {
  const [devices, setDevices] = useState<DlnaDevice[]>([]);
  const [scanning, setScanning] = useState(true);
  const [msg, setMsg] = useState('');
  const [manual, setManual] = useState(false);
  const [manualUrl, setManualUrl] = useState('');

  const scan = async (silent = false) => {
    if (!silent) {
      setScanning(true);
      setMsg('');
    }
    try {
      const list = await invoke<DlnaDevice[]>('dlnascan', { timeoutMs: 8000 });
      setDevices(list);
      setMsg(list.length ? '' : '未搜到设备，请确认电视/盒子已开机并连同一 Wi-Fi，或手动输入设备地址');
    } catch {
      setMsg('投屏需在已打包的 App 内使用（需局域网 DLNA 设备），或手动输入设备地址');
    } finally {
      if (!silent) setScanning(false);
    }
  };

  useEffect(() => {
    scan();
    const t = window.setInterval(() => scan(true), 8000);
    return () => window.clearInterval(t);
  }, []);

  const cast = async (d: DlnaDevice) => {
    if (!videoUrl) return toast('当前没有可投屏的播放地址');
    try {
      const res = await invoke<string>('castvideo', { location: d.location, videoUrl });
      toast(res || `已投屏到 ${d.name}`);
    } catch (e: any) {
      toast('投屏失败：' + String(e?.message || e));
    }
  };

  // 手动地址兜底：用户填设备描述 XML 地址（如 http://192.168.1.50:80/desc.xml）
  const castManual = async () => {
    const loc = manualUrl.trim();
    if (!loc) return toast('请先填写设备地址');
    if (!/^https?:\/\//i.test(loc)) return toast('设备地址需以 http:// 或 https:// 开头');
    if (!videoUrl) return toast('当前没有可投屏的播放地址');
    try {
      const res = await invoke<string>('castvideo', { location: loc, videoUrl });
      toast(res || '已投屏到手动设备');
    } catch (e: any) {
      toast('投屏失败：' + String(e?.message || e));
    }
  };

  return (
    <div className="cast-sheet">
      <div className="cs-head">
        <span className="ib">
          <PhoneIcon name="i-cast" />
        </span>
        <div>
          <b>投屏设备</b>
          <small>{scanning ? '正在搜索局域网设备…' : devices.length ? `发现 ${devices.length} 个设备` : '同一 Wi-Fi 下的电视 / 盒子'}</small>
        </div>
        <button className="cs-rescan" onClick={() => scan()}>
          <PhoneIcon name="i-refresh" />
        </button>
      </div>
      {scanning && devices.length === 0 && (
        <div className="cs-state">
          <span className="spin" /> 正在搜索…
        </div>
      )}
      {!scanning && devices.length === 0 && <div className="cs-state muted">{msg}</div>}
      {devices.length > 0 && (
        <div className="cs-list">
          {devices.map((d, i) => (
            <button key={i} className="cs-dev" onClick={() => cast(d)}>
              <span className="ib">
                <PhoneIcon name="i-tv" />
              </span>
              <span className="nm">{d.name}</span>
              <span className="tag">DLNA</span>
            </button>
          ))}
        </div>
      )}
      {/* 第7条：手动设备地址兜底——SSDP 搜不到时仍可投 */}
      <div className="cs-manual">
        <button className="cs-manual-toggle" onClick={() => setManual((v) => !v)}>
          {manual ? '收起手动输入' : '手动输入设备地址'}
        </button>
        {manual && (
          <div className="cs-manual-box">
            <input
              className="cs-manual-input"
              placeholder="http://192.168.1.50:80/desc.xml"
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
            />
            <button className="cs-manual-go" onClick={castManual}>投屏</button>
          </div>
        )}
      </div>
      <p className="cs-tip">手机与设备需在同一 Wi-Fi，且设备支持 DLNA 接收。手动地址为设备的描述 XML 地址。</p>
    </div>
  );
}
