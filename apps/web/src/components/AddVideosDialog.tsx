import { useEffect, useState } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { addVideoToKnowledgeBase, listVideos } from "../api";
import { ErrorBar } from "./Bars";
import { Dialog } from "./Dialog";
import { errorMessage, partLabel } from "../lib/format";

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

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setCandidates(null);
    setSelected(new Set());
    setError(null);
    const members = new Set(memberIds);
    void listVideos({ limit: 100 })
      .then((result) => {
        if (!cancelled) {
          setCandidates(result.items.filter((item) => !members.has(item.id)));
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
  }, [open, memberIds]);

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
    if (ids.length === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      for (const videoId of ids) {
        await addVideoToKnowledgeBase(kbId, videoId);
      }
      onAdded(ids.length);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} title="加入视频" onClose={onClose}>
      {candidates === null && <p className="inline-note">正在读取视频库…</p>}
      {candidates !== null && candidates.length === 0 && (
        <p className="inline-note">视频库里的视频都已在当前知识库；新视频可以先在插件里保存。</p>
      )}
      {candidates !== null && candidates.length > 0 && (
        <div className="check-list">
          {candidates.map((video) => (
            <label className="check-row" key={video.id}>
              <input
                type="checkbox"
                checked={selected.has(video.id)}
                onChange={() => toggle(video.id)}
              />
              <span>
                <strong>{video.title}</strong>
                <span className="inline-note">
                  {partLabel(video.part_number)} ·{" "}
                  {video.segment_count > 0
                    ? `${video.segment_count} 段字幕`
                    : "尚无字幕"}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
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