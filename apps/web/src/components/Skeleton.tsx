export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function PosterGridSkeleton() {
  return (
    <div className="media-grid" aria-busy="true">
      {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
        <div className="media-card" key={index}>
          <div className="skeleton media-poster" />
          <div className="media-body">
            <SkeletonBlock className="sk-line" />
            <SkeletonBlock className="sk-line is-short" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function BentoGridSkeleton() {
  return (
    <div className="bento" aria-busy="true">
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <div
          className={`skeleton ${index === 0 ? "bento-card is-hero" : "bento-card"}`}
          key={index}
        />
      ))}
    </div>
  );
}

export function CardGroupsSkeleton() {
  return (
    <>
      {[0, 1, 2].map((group) => (
        <div className="card-group" key={group} aria-busy="true">
          <div className="card-group-head">
            <SkeletonBlock className="sk-line is-lg" />
          </div>
          <div className="card-group-grid">
            {[0, 1, 2].map((card) => (
              <div className="note-card" key={card}>
                <SkeletonBlock className="sk-line is-sm" />
                <SkeletonBlock className="sk-line is-lg" />
                <SkeletonBlock className="sk-line" />
                <SkeletonBlock className="sk-line is-short" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

export function BoardSkeleton() {
  return (
    <div className="board" aria-busy="true">
      {[0, 1, 2, 3].map((column) => (
        <div className="board-col" key={column}>
          <div className="board-head">
            <SkeletonBlock className="sk-line is-sm" />
          </div>
          <div className="board-list">
            {[0, 1].map((card) => (
              <div className="board-card" key={card}>
                <SkeletonBlock className="sk-line" />
                <SkeletonBlock className="sk-line is-short" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ThreadGridSkeleton() {
  return (
    <div className="thread-grid" aria-busy="true">
      {[0, 1, 2, 3].map((index) => (
        <div className="thread-card" key={index}>
          <SkeletonBlock className="sk-line is-lg" />
          <SkeletonBlock className="sk-line" />
          <SkeletonBlock className="sk-line is-short" />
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
