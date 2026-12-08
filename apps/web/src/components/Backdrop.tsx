interface BackdropProps {
  /** warm 用于需要更强暖光的段落；全站都不使用黑色底。 */
  tone?: "light" | "warm";
  /** 段落内局部背景（absolute）还是整页背景（fixed）。 */
  local?: boolean;
}

/**
 * 会呼吸的背景：三束暖光缓慢漂移 + 细网格 + 颗粒。
 * 纯 CSS 动画，只动 transform，主线程零成本；减少动态效果时自动静止。
 */
export function Backdrop({ tone = "light", local = false }: BackdropProps) {
  const className = [
    "backdrop",
    tone === "warm" ? "is-warm" : "",
    local ? "is-local" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className} aria-hidden="true">
      <span className="backdrop-glow is-a" />
      <span className="backdrop-glow is-b" />
      <span className="backdrop-glow is-c" />
      <span className="backdrop-grain" />
    </div>
  );
}
