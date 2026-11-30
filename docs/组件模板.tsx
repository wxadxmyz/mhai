// 组件模板 —— 新写组件请复制此结构（规范见 docs/开发规范.md 第 4 节）。
// 放对目录：业务功能组件 → src/features/<域>/；纯 UI → src/shared/components/。
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '@/shared/components/Icon';

/** Props 一律显式 interface，用 type import 引入类型 */
interface ExampleCardProps {
  title: string;
  subtitle?: string;
  selected?: boolean;
  onSelect: (id: string) => void;
  children?: ReactNode;
}

/** 具名函数导出，PascalCase，与文件名一致 */
export function ExampleCard({ title, subtitle, selected = false, onSelect, children }: ExampleCardProps) {
  // 状态就近持有；跨组件才上提
  const [mounted, setMounted] = useState(false);

  // useEffect 依赖写全，有副作用就写清理
  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // 事件处理：handle + 动作
  const handleClick = () => onSelect(title);

  return (
    <button className="example-card" data-selected={selected} onClick={handleClick} type="button">
      {/* 图标统一走 Icon，不内联 emoji */}
      <Icon name="play" size={18} />
      <span className="example-card__title">{title}</span>
      {subtitle && <span className="example-card__sub">{subtitle}</span>}
      {children}
      {mounted ? null : null}
    </button>
  );
}

export default ExampleCard;
