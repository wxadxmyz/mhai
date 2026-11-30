// 无源空态：1:1 按第8条定版原型《8-幕海首页-无源与有源对比.html》实现。
// full   —— 首页整页引导（图标+标题+说明+主按钮+次按钮+底部说明），照原型 .empty
// compact —— 直播/历史无源空态（纯背景色，无实心方块，仅图标+文字+可选行动），照原型精神
import { PhoneIcon } from './icons';

export function PhoneEmptyFull({
  onAdd,
  onImport,
}: {
  onAdd: () => void;
  onImport: () => void;
}) {
  return (
    <div className="empty">
      <div className="eart">
        <PhoneIcon name="i-box" size={56} />
        <span className="plus">
          <PhoneIcon name="i-plus" size={17} />
        </span>
      </div>
      <h2>还没有影视源</h2>
      <p>
        添加 JSON 源后，首页会自动从你添加的源
        <br />
        聚合出剧集、电影、综艺、动漫内容。
      </p>
      <button className="primary" onClick={onAdd}>
        <PhoneIcon name="i-plus" size={18} />
        添加 JSON 源
      </button>
      <button className="ghost" onClick={onImport}>
        从剪贴板 / 文件导入
      </button>
      <div className="tip">
        App 不预置任何片源与数据
        <br />
        内容全部来自你自行添加的第三方源
      </div>
    </div>
  );
}

export function PhoneEmptyCompact({
  icon,
  title,
  desc,
  action,
  onAction,
}: {
  icon: string;
  title: string;
  desc?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="empty-compact">
      <div className="eart-sm">
        <PhoneIcon name={icon} size={30} />
      </div>
      <div className="ec-title">{title}</div>
      {desc && <div className="ec-desc">{desc}</div>}
      {action && onAction && (
        <button className="primary" onClick={onAction}>
          <PhoneIcon name="i-plus" size={18} />
          {action}
        </button>
      )}
    </div>
  );
}
