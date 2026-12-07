// 手机端搜索页：1:1 原型 §7 p-search。搜索历史来自 library，联想词来自云端词库
// （hot.json?suggest=1，每日更新，12h 缓存），失败降级到本地内置词，不阻塞输入。
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchCloudSuggestNames } from '@/lib/suggestIndex';
import { PhoneIcon } from '../icons';
import { PhoneEmptyCompact } from '../PhoneEmpty';

// 降级兜底词：云端未就绪时至少给出常见词，避免"建议"区空白。
const FALLBACK_WORDS = [
  '庆余年',
  '甄嬛传',
  '西游记',
  '红楼梦',
  '琅琊榜',
  '狂飙',
  '漫长的季节',
  '非诚勿扰',
  '奔跑吧',
  '极限挑战',
  '你好星期六',
  '王牌对王牌',
  '舌尖上的中国',
  '航拍中国',
  '斗破苍穹',
  '凡人修仙传',
  '庆余年第二季',
  '人民的名义',
  '亮剑',
  '士兵突击',
];

export function PhoneSearch({
  history,
  onSearch,
  onClearHistory,
  onClose,
  initialQuery = '',
  hasSources = true,
  onAddSource,
}: {
  history: string[];
  onSearch: (kw: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
  initialQuery?: string;
  hasSources?: boolean;
  onAddSource?: () => void;
}) {
  const [value, setValue] = useState(initialQuery);
  const [words, setWords] = useState<string[]>([]);
  // v1.0.17 C4：无影视源时搜索拦截提示。
  const [noSourceHint, setNoSourceHint] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);
  // 云端词库（12h 缓存）异步加载，失败用内置词兜底，不阻塞输入。
  useEffect(() => {
    let alive = true;
    fetchCloudSuggestNames()
      .then((names) => {
        if (alive && names.length) setWords(names);
        else if (alive) setWords(FALLBACK_WORDS);
      })
      .catch(() => alive && setWords(FALLBACK_WORDS));
    return () => {
      alive = false;
    };
  }, []);
  const v = value.trim();
  // 真实联想：优先前缀命中，其次包含，最多 6 条；词库未加载时用兜底词。
  const suggest = useMemo(() => {
    if (!v) return [];
    const pool = words.length ? words : FALLBACK_WORDS;
    const lower = v.toLowerCase();
    const starts: string[] = [];
    const includes: string[] = [];
    for (const w of pool) {
      if (starts.length >= 6) break;
      const lw = w.toLowerCase();
      if (lw.startsWith(lower)) starts.push(w);
      else if (lw.includes(lower)) includes.push(w);
    }
    return [...starts, ...includes].slice(0, 6);
  }, [v, words]);
  const submit = (kw?: string) => {
    const q = (kw ?? value).trim();
    if (!q) return; // 空搜索不跳转（定版）
    // v1.0.17 C4：无影视源时提示「未添加影视源」，不进搜索结果页。
    if (!hasSources) {
      setNoSourceHint(true);
      window.setTimeout(() => setNoSourceHint(false), 2200);
      return;
    }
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
      {noSourceHint && (
        <div className="search-nosrc-hint">未添加影视源，请先添加影视源后再搜索</div>
      )}

      {/* P70：无源时整页空状态（对齐第 3 张图直播页样式），不再用顶部横条。
          v1.0.12 第10条：无源时空态优先显示，不再看搜索框是否有字（v）——
          从首页卡片带片名进搜索时 v 非空，旧条件 !hasSources && !v 会跳过空态、
          走进"建议"区，导致无源 + 框里有字时既搜不了又没有"添加源"按钮。 */}
      {!hasSources ? (
        <PhoneEmptyCompact
          icon="i-search"
          title="还没有影视源"
          desc="添加源链接后才能搜索影片"
          action="添加影视源"
          onAction={onAddSource}
        />
      ) : v ? (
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
