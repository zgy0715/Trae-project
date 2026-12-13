import { useEffect, useState } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { addVideoToKnowledgeBase, listVideos } from "../api";
import { ErrorBar } from "./Bars";
import { Dialog } from "./Dialog";
import { Pagination } from "./Pagination";
import { errorMessage, formatClock, partLabel } from "../lib/format";

interface AddVideosDialogProps {
  kbId: string;
  open: boolean;
  memberIds: string[];
  onClose: () => void;
  onAdded: (count: number) => void;
}

/** 知识库详情页的“加入视频”：从视频库里挑还没进本库的视频。 */
export function AddVideosDialog({
  kbId,
  open,
  memberIds,
  onClose,
  onAdded,
}: AddVideosDialogProps) {
  const [candidates, setCandidates] = useState<VideoListItem[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) {
      setOffset(0);
      setSelected(new Set());
      setQuery("");
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setCandidates(null);
    setError(null);
    const members = new Set(memberIds);
    void listVideos({ limit: 20, offset, q: query })
      .then((result) => {
        if (!cancelled) {
          setCandidates(result.items.filter((item) => !members.has(item.id)));
          setTotal(result.total);
        }
      })
      .catch((caught) => {
        if (!cancelled) {
          setCandidates([]);
          setError(errorMessage(caught));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, memberIds, offset, query]);

  const toggle = (videoId: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        next.add(videoId);
      }
      return next;
    });
  };

  const save = async () => {
    const ids = [...selected];
    if (ids.length === 0 || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    let completed = 0;
    try {
      for (const videoId of ids) {
        await addVideoToKnowledgeBase(kbId, videoId);
        completed += 1;
        setSelected((current) => new Set([...current].filter((id) => id !== videoId)));
        setCandidates((current) => current?.filter((item) => item.id !== videoId) ?? null);
      }
      onAdded(ids.length);
    } catch (caught) {
      setError(`已加入 ${completed} 个，剩余选择保留。${errorMessage(caught)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} title="加入视频" onClose={() => { if (!busy) onClose(); }}>
      <label className="field"><span>搜索视频标题或 BV 号</span>
        <input className="input" value={query} disabled={busy} onChange={(event) => { setQuery(event.currentTarget.value); setOffset(0); }} />
      </label>
      {candidates === null && <p className="inline-note">正在读取视频库…</p>}
      {candidates !== null && candidates.length === 0 && (
        <p className="inline-note">这一页没有可加入的视频。可以搜索、翻页，或先用插件保存新视频。</p>
      )}
      {candidates !== null && candidates.length > 0 && (
        <div className="check-list">
          {candidates.map((video) => (
            <label className="check-row" key={video.id}>
              <input
                type="checkbox"
                disabled={busy}
                checked={selected.has(video.id)}
                onChange={() => toggle(video.id)}
              />
              <span>
                <strong title={video.title}>{video.title}</strong>
                <span className="inline-note" title={video.video_key}>
                  {partLabel(video.part_number)}
                  {video.duration_seconds
                    ? ` · ${formatClock(video.duration_seconds)}`
                    : ""}
                  {" · "}
                  {video.segment_count > 0
                    ? `${video.segment_count} 段字幕`
                    : "尚无字幕"}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      <Pagination total={total} offset={offset} limit={20} busy={busy || candidates === null} onChange={setOffset} />
      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
          取消
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void save()}
          disabled={busy || selected.size === 0}
        >
          {busy ? "正在加入" : `加入 ${selected.size} 个视频`}
        </button>
      </div>
    </Dialog>
  );
}
