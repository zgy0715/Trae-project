interface FlowMarkProps {
  size?: number;
  /** 图形放在已有文字标签的链接里时置 true，避免读屏重复念品牌名。 */
  decorative?: boolean;
  className?: string;
}

/**
 * Flow 标：圆角方块内左侧播放三角、右侧三根等距横条，表达「视频 → 章节/知识流」。
 * 不含任何字母；20px 及以下只保留三角与一根横条。
 */
export function FlowMark({ size = 24, decorative = false, className }: FlowMarkProps) {
  const compact = size <= 20;
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className ? `flow-mark ${className}` : "flow-mark"}
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : "KnowFlow"}
    >
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path
        d="M10 11.4v9.2c0 .9 1 1.4 1.7.9l6.2-4.6a1.1 1.1 0 0 0 0-1.8l-6.2-4.6a1.1 1.1 0 0 0-1.7.9Z"
        fill="#fff"
      />
      <rect x="21" y="11" width="4" height="2.2" rx="1.1" fill="#fff" />
      {!compact && (
        <>
          <rect x="21" y="14.9" width="3" height="2.2" rx="1.1" fill="#fff" opacity=".8" />
          <rect x="21" y="18.8" width="4.5" height="2.2" rx="1.1" fill="#fff" opacity=".6" />
        </>
      )}
    </svg>
  );
}
