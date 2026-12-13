export interface RecentVideo {
  id: string;
  title: string;
  partNumber: number | null;
  viewedAt: string;
}

const MAX_RECENT = 6;

function storageKey(userId: string): string {
  return `knowflow.recent-videos.v1.${userId}`;
}

export function loadRecentVideos(userId: string): RecentVideo[] {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RecentVideo => {
        if (!item || typeof item !== "object") return false;
        const value = item as Record<string, unknown>;
        return typeof value.id === "string" && typeof value.title === "string";
      })
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function rememberRecentVideo(
  userId: string,
  video: { id: string; title: string; partNumber: number | null },
): void {
  try {
    const current = loadRecentVideos(userId).filter((item) => item.id !== video.id);
    const next: RecentVideo[] = [
      { ...video, viewedAt: new Date().toISOString() },
      ...current,
    ].slice(0, MAX_RECENT);
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // 隐私模式写不了本地存储时不影响页面。
  }
}