import { useState, type FormEvent } from "react";

import type { QaResponse, QaScope } from "@knowflow/contracts";

import { askQuestion } from "../api";
import { ArrowIcon } from "./icons";
import { errorMessage, formatRange } from "../lib/format";
import { Link } from "../router";

interface QaPanelProps {
  scope: QaScope;
  title?: string;
  examples?: string[];
  /** 双库范围时用于标注每条引用来自哪个库。 */
  kbNames?: Record<string, string>;
}

const DEFAULT_EXAMPLES = [
  "这个视频的核心结论是什么？",
  "里面提到了哪些关键概念？",
  "有没有容易被忽略的坑？",
];

export function QaPanel({
  scope,
  title = "提问",
  examples = DEFAULT_EXAMPLES,
  kbNames,
}: QaPanelProps) {
  const [question, setQuestion] = useState("");
  const [threadId, setThreadId] = useState<string | null>(null);
  const [result, setResult] = useState<QaResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = question.trim();
    if (!clean || clean.length > 500) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const data = await askQuestion(scope, clean, threadId);
      setResult(data);
      setThreadId(data.thread_id);
      setQuestion("");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qa">
      <div className="block-head" style={{ marginBottom: 0 }}>
        <h2 className="h2">{title}</h2>
        <span className="block-count">只用当前范围的字幕证据</span>
      </div>

      <div className="qa-suggest">
        {examples.map((example) => (
          <button
            type="button"
            className="tag"
            key={example}
            onClick={() => setQuestion(example)}
            disabled={busy}
          >
            {example}
          </button>
        ))}
      </div>

      <form className="qa-form" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="qa-input">
          你的问题
        </label>
        <input
          id="qa-input"
          className="input"
          value={question}
          maxLength={500}
          onChange={(event) => setQuestion(event.currentTarget.value)}
          placeholder="问一个具体的问题，例如：它对「慢就是快」怎么解释？"
          disabled={busy}
        />
        <button type="submit" className="btn" disabled={busy || !question.trim()}>
          {busy ? "检索中" : "提问"}
          <ArrowIcon />
        </button>
      </form>

      <p className="inline-note">
        {question.length}/500 · 回答会带来源引用；检索不到证据时会直接拒答。
      </p>

      {error && (
        <p className="banner is-error" role="alert">
          <span className="banner-text">{error}</span>
        </p>
      )}

      {result && (
        <div className="qa-thread">
          <div className={`qa-answer${result.refused ? " is-refused" : ""}`}>
            <p>{result.answer}</p>
            <p className="inline-note">
              检索到 {result.evidence_count} 条证据 · {result.citations.length} 条有效引用
            </p>
            {result.refused && result.suggested_topics.length > 0 && (
              <div className="qa-suggest">
                {result.suggested_topics.map((topic) => (
                  <span className="tag" key={topic}>
                    {topic}
                  </span>
                ))}
              </div>
            )}
          </div>

          {result.citations.length > 0 && (
            <ol className="stack" style={{ gap: "0.625rem" }}>
              {result.citations.map((citation) => (
                <li key={citation.segment_id}>
                  <div className="qa-cite">
                    <span className="qa-cite-index">{citation.index}</span>
                    {kbNames &&
                      (citation.kb_ids ?? (citation.kb_id ? [citation.kb_id] : []))
                        .filter((id) => kbNames[id])
                        .map((id) => (
                          <span className="badge is-idle" key={id}>
                            {kbNames[id]}
                          </span>
                        ))}
                    <Link to={`/videos/${citation.video_id}?t=${Math.floor(citation.start_seconds)}`}>
                      {citation.video_title}
                    </Link>
                    <span className="mono muted">
                      P{citation.part_key} ·{" "}
                      {formatRange(citation.start_seconds, citation.end_seconds)}
                    </span>
                  </div>
                  <p className="inline-note" style={{ marginTop: "0.25rem" }}>
                    {citation.text}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
