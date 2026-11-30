// 手机端搜索页：1:1 原型 §7 p-search。真实搜索历史来自 library，联想为本地词表。
import { useEffect, useRef, useState } from 'react';
import { PhoneIcon } from '../icons';

export function PhoneSearch({
  history,
  onSearch,
  onClearHistory,
  onClose,
  initialQuery = '',
}: {
  history: string[];
  onSearch: (kw: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
  initialQuery?: string;
}) {
  const [value, setValue] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);
  const v = value.trim();
  const suggest = v ? [`${v} 电视剧`, `${v} 全集`, `${v} 电影`, `${v} 解说`, `${v} 2026`].slice(0, 6) : [];
  const submit = (kw?: string) => {
    const q = (kw ?? value).trim();
    if (!q) return; // 空搜索不跳转（定版）
    onSearch(q);
  };

  return (
    <div className="page show" id="p-search">
      <div className="glow" />
      <div className="searchtop">
        <div className="iconbtn" onClick={onClose}>
          <PhoneIcon name="i-back" />
        </div>
        <div className="sinput">
          <PhoneIcon name="i-search" />
          <input
            id="searchInput"
            ref={inputRef}
            value={value}
            placeholder="输入片名搜索"
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          {v && (
            <span className="x" onClick={() => setValue('')}>
              ×
            </span>
          )}
        </div>
        <span className="sbtn" onClick={() => submit()}>
          搜索
        </span>
      </div>

      {v ? (
        <div id="searchSuggest">
          <div className="sect-t">建议</div>
          <div className="bubs">
            {suggest.map((w, i) => (
              <div key={w} className={`bub${i === 0 ? ' hot' : ''}`} onClick={() => submit(w)}>
                {w}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div id="searchHistory">
          <div className="sect-t">
            搜索历史{' '}
            <span className="link" onClick={onClearHistory}>
              清空
            </span>
          </div>
          <div className="bubs">
            {history.map((w) => (
              <div key={w} className="bub" onClick={() => submit(w)}>
                {w}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
