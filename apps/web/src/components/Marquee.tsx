interface MarqueeProps {
  items: string[];
  ariaLabel?: string;
}

/**
 * 跑马灯：内容复制两份首尾相接，轨道位移 -50% 即可无缝循环。
 * hover / focus 暂停，键盘用户能停下来读。
 */
export function Marquee({ items, ariaLabel }: MarqueeProps) {
  const row = (suffix: string) => (
    <div className="marquee-row" aria-hidden={suffix === "b" ? "true" : undefined}>
      {items.map((item, index) => (
        <span className="marquee-item" key={`${suffix}-${item}-${index}`}>
          {item}
          <i className="marquee-sep" aria-hidden="true" />
        </span>
      ))}
    </div>
  );

  return (
    <div className="marquee" role="marquee" aria-label={ariaLabel ?? "滚动展示"}>
      <div className="marquee-track">
        {row("a")}
        {row("b")}
      </div>
    </div>
  );
}
