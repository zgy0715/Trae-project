export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function LibrarySkeleton() {
  return (
    <div className="vlist" aria-busy="true">
      {[0, 1, 2, 3].map((index) => (
        <div className="vrow" key={index}>
          <div className="vrow-main">
            <SkeletonBlock className="sk-line is-lg" />
            <SkeletonBlock className="sk-line" />
            <SkeletonBlock className="sk-line is-short" />
          </div>
          <SkeletonBlock className="sk-line is-sm" />
        </div>
      ))}
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div aria-busy="true">
      <div className="page-head">
        <SkeletonBlock className="sk-line is-sm" />
        <SkeletonBlock className="sk-line is-lg" />
        <SkeletonBlock className="sk-line is-short" />
      </div>
      <div className="notes">
        {[0, 1, 2].map((index) => (
          <div className="note" key={index}>
            <SkeletonBlock className="sk-line is-sm" />
            <div>
              <SkeletonBlock className="sk-line is-lg" />
              <SkeletonBlock className="sk-line" />
              <SkeletonBlock className="sk-line is-short" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
