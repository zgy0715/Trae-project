import { useEffect, useState } from "react";

import type { LearningResult } from "@knowflow/contracts";

import { formatClock } from "../lib/format";

/**
 * 恢复已有结果时，用当前播放器时长核对证据覆盖范围。
 * 证据最大时间不到视频时长一半，提示可能不是当前视频的结果。
 */
export function useStaleLearningWarning(learning: LearningResult | null): string | null {
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!learning) {
      setWarning(null);
      return;
    }
    const player = document.querySelector<HTMLVideoElement>("video");
    const check = () => {
      const duration =
        player && Number.isFinite(player.duration) && player.duration > 0
          ? player.duration
          : null;
      if (!duration) {
        setWarning(null);
        return;
      }
      const ends = [...learning.cards, ...(learning.saved_cards ?? [])].flatMap((card) =>
        card.evidence.map((segment) => segment.end_seconds),
      );
      const maxEnd = ends.length > 0 ? Math.max(...ends) : null;
      if (maxEnd !== null && maxEnd < duration * 0.5) {
        setWarning(
          `已存结果只覆盖到 ${formatClock(maxEnd)}，当前视频时长约 ${formatClock(duration)}；可能不是这个视频的结果。请重新读取并整理。`,
        );
        return;
      }
      setWarning(null);
    };
    check();
    player?.addEventListener("loadedmetadata", check);
    player?.addEventListener("durationchange", check);
    const timer = window.setTimeout(check, 1200);
    return () => {
      window.clearTimeout(timer);
      player?.removeEventListener("loadedmetadata", check);
      player?.removeEventListener("durationchange", check);
    };
  }, [learning]);

  return warning;
}