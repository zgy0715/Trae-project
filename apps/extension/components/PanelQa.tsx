import { useEffect, useRef, useState } from "react";

import type { QaResponse } from "@knowflow/contracts";

import type { ExtensionResponse } from "../lib/extension-auth";
import { formatClock } from "../lib/format";
import { styles } from "./panel-styles";

interface PanelQaProps {
  videoId: string | null;
  onSeek: (seconds: number) => void;
}

/** 面板内问答：范围固定为当前视频，引用点击回到原句。 */
export function PanelQa({ videoId, onSeek }: PanelQaProps) {
  return <VideoQa key={videoId} videoId={videoId} onSeek={onSeek} />;
}

function VideoQa({ videoId, onSeek }: PanelQaProps) {
  const [question, setQuestion] = useState("");
  const [threadId, setThreadId] = useState<string | null>(null);
  const [answer, setAnswer] = useState<QaResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const ask = async () => {
    const clean = question.trim();
    if (!clean || !videoId || pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = (await browser.runtime.sendMessage({
        type: "ASK_VIDEO_QA",
        requestId: crypto.randomUUID(),
        videoId,
        question: clean,
        threadId,
      })) as ExtensionResponse;
      if (!mounted.current) {
        return;
      }
      if (!response.ok) {
        setError(
          `${response.error?.code ?? "QA_FAILED"}：${
            response.error?.message ?? "提问失败"
          }`,
        );
        return;
      }
      const data = response.data as QaResponse;
      setAnswer(data);
      setThreadId(data.thread_id);
      setQuestion("");
    } catch (caught) {
      if (mounted.current) {
        setError(caught instanceof Error ? caught.message : "提问失败");
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  if (!videoId) {
    return <p style={styles.note}>先完成一次解析，才能基于这个视频提问。</p>;
  }

  return (
    <div style={styles.block}>
      <input
        value={question}
        onChange={(event) => setQuestion(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            void ask();
          }
        }}
        placeholder="问这个视频，例如：这一章的核心结论是什么？"
        style={styles.input}
        maxLength={500}
        disabled={busy}
        aria-label="问这个视频"
      />
      <button
        type="button"
        style={{ ...styles.secondary, opacity: busy ? 0.6 : 1 }}
        onClick={() => void ask()}
        disabled={busy || !question.trim()}
      >
        {busy ? "检索中…" : "提问"}
      </button>
      <p style={styles.note}>
        只参考这个视频。可以接着追问，点引用回到原话；没讲到的会明确说明。
      </p>
      {error && <p style={styles.errorText}>{error}</p>}
      {answer && (
        <div style={styles.box}>
          <p style={styles.rowText}>{answer.answer}</p>
          {answer.refused && answer.suggested_topics.length > 0 && (
            <div style={styles.chips}>
              {answer.suggested_topics.map((topic) => (
                <span key={topic} style={styles.chip}>
                  {topic}
                </span>
              ))}
            </div>
          )}
          {answer.citations.map((citation) => (
            <button
              key={citation.segment_id}
              type="button"
              style={{ ...styles.quote, textAlign: "left" }}
              onClick={() => onSeek(citation.start_seconds)}
            >
              <span>{citation.text}</span>
              <span style={styles.quoteMeta}>
                [{citation.index}] {formatClock(citation.start_seconds)} · 点这里跳回视频
              </span>
            </button>
          ))}
          {answer.citations.length > 0 && (
            <p style={styles.note}>
              检索到 {answer.evidence_count} 条证据 · {answer.citations.length} 条引用
            </p>
          )}
        </div>
      )}
    </div>
  );
}
