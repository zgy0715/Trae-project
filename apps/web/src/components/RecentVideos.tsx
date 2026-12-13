import type { RecentVideo } from "../lib/recent-videos";
import { formatDateTime, partLabel } from "../lib/format";
import { Link } from "../router";

export function RecentVideos({ videos }: { videos: RecentVideo[] }) {
  if (videos.length === 0) return null;
  return (
    <section className="recent-strip" aria-label="最近打开">
      <p className="recent-title">最近打开</p>
      <div className="recent-list">
        {videos.map((video) => (
          <Link className="recent-item" key={video.id} to={`/videos/${video.id}`}>
            <span className="recent-item-title" title={video.title}>
              {video.title}
            </span>
            <span className="recent-item-meta">
              {partLabel(video.partNumber)} · {formatDateTime(video.viewedAt)}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}