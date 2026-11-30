// TV 直播（大屏+调台抽屉）+ 免责：1:1 原型 §9。真频道来自 aggregateLives。
import { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateLivesExpanded, type LiveChannelSource, type SourceConfig } from '@/engine';
import { attachHlsWithBackend, detachHls } from '@/lib/hlsPlayer';

export function TVLive({ sources, toast }: { sources: SourceConfig[]; toast: (m: string) => void }) {
  const [groups, setGroups] = useState<{ sourceId: string; sourceName: string; channels: LiveChannelSource[] }[]>([]);
  const [groupIdx, setGroupIdx] = useState(0);
  const [chIdx, setChIdx] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let alive = true;
    aggregateLivesExpanded(sources)
      .then((r) => alive && setGroups(r.groups))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sources]);

  const channels = useMemo(() => groups[groupIdx]?.channels ?? [], [groups, groupIdx]);
  const current = channels[chIdx];

  useEffect(() => {
    const videoEl = videoRef.current;
    if (current?.url && videoEl) {
      attachHlsWithBackend(videoEl, current.url, {
        headers: current.headers,
        onError: () => toast('该频道无法播放'),
      });
      videoEl.play().catch(() => {});
    }
    return () => {
      if (videoEl) detachHls(videoEl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.url]);

  return (
    <div className="page show" id="p-live">
      <div className="live-stage" id="liveStage" data-f onClick={() => setDrawerOpen(true)}>
        <video
          ref={videoRef}
          playsInline
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
        />
        <div className="lv-title">{current?.name || '选择频道'}</div>
        <div className="lv-wm">
          <span className="lg">CCTV</span> {current?.name?.replace(/\D/g, '') || '1'} · 高清
        </div>
        <div
          className={`live-drawer${drawerOpen ? ' show' : ''}`}
          id="liveDrawer"
          data-f
          onClick={(e) => e.stopPropagation()}
        >
          <div className="drawer-cols">
            <div className="drawer-cat">
              <div className="hd">频道分类</div>
              <div id="dwGroups">
                {groups.map((g, i) => (
                  <div
                    key={g.sourceId}
                    className={`it${i === groupIdx ? ' on' : ''}`}
                    data-f
                    onClick={() => {
                      setGroupIdx(i);
                      setChIdx(0);
                    }}
                  >
                    {g.sourceName}
                  </div>
                ))}
                {!groups.length && <div className="hist-empty">暂无直播源</div>}
              </div>
            </div>
            <div className="drawer-ch">
              <div className="hd">频道列表</div>
              <div id="dwChannels">
                {channels.map((c, i) => (
                  <div
                    key={`${c.url}-${i}`}
                    className={`it${i === chIdx ? ' on' : ''}`}
                    data-f
                    onClick={() => {
                      setChIdx(i);
                      toast(`切换到 ${c.name}`);
                    }}
                  >
                    {c.name}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TVDisclaim({ onAccept, onExit }: { onAccept: () => void; onExit: () => void }) {
  return (
    <div className="page show" id="p-disclaim">
      <div className="ph">
        <h2>免责声明</h2>
      </div>
      <div className="disclaim">
        <h3>使用须知</h3>
        <p>1. 本软件为开源学习项目，仅供技术交流与个人学习使用。</p>
        <p>2. 播放内容来自用户自行导入的合法影视源，请确保你有权访问相关内容。</p>
        <p>3. 请遵守所在地区的法律法规，尊重影视作品版权，勿用于任何侵权用途。</p>
        <p>4. 软件本身不存储、不提供任何内容，开发者不承担因使用产生的任何责任。</p>
        <div className="disc-btns">
          <button data-f onClick={onExit}>
            退出
          </button>
          <button className="agree" data-f id="discAgree" onClick={onAccept}>
            同意
          </button>
        </div>
      </div>
    </div>
  );
}
