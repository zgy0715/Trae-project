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
      <div className="lead">
        <SkeletonBlock className="sk-line is-sm" />
        <SkeletonBlock className="sk-line is-lg" />
        <SkeletonBlock className="sk-line" />
      </div>
      <div className="cards" style={{ marginTop: "1.5rem" }}>
        {[0, 1].map((index) => (
          <div className="card" key={index}>
            <SkeletonBlock className="sk-line is-sm" />
            <SkeletonBlock className="sk-line is-lg" />
            <SkeletonBlock className="sk-line is-short" />
          </div>
        ))}
      </div>
    </div>
  );
}
