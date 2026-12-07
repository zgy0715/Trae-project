export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function LibrarySkeleton() {
  return (
    <div className="video-grid" aria-busy="true">
      {[0, 1, 2].map((index) => (
        <div className="video-card skeleton-card" key={index}>
          <SkeletonBlock className="skeleton-line skeleton-line-lg" />
          <SkeletonBlock className="skeleton-line skeleton-line-sm" />
          <SkeletonBlock className="skeleton-line" />
          <SkeletonBlock className="skeleton-line skeleton-line-short" />
          <SkeletonBlock className="skeleton-line skeleton-line-button" />
        </div>
      ))}
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div aria-busy="true">
      <SkeletonBlock className="skeleton-line skeleton-line-kicker" />
      <SkeletonBlock className="skeleton-line skeleton-line-title" />
      <SkeletonBlock className="skeleton-line skeleton-line-sm" />
      <div className="summary-card skeleton-card">
        <SkeletonBlock className="skeleton-line skeleton-line-sm" />
        <SkeletonBlock className="skeleton-line skeleton-line-title" />
        <SkeletonBlock className="skeleton-line" />
        <SkeletonBlock className="skeleton-line skeleton-line-short" />
      </div>
      <div className="cards-grid">
        {[0, 1].map((index) => (
          <div className="knowledge-card skeleton-card" key={index}>
            <SkeletonBlock className="skeleton-line skeleton-line-sm" />
            <SkeletonBlock className="skeleton-line skeleton-line-lg" />
            <SkeletonBlock className="skeleton-line" />
            <SkeletonBlock className="skeleton-line skeleton-line-short" />
          </div>
        ))}
      </div>
    </div>
  );
}
