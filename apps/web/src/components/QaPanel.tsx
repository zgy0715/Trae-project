import { useState, type FormEvent } from "react";

import type { QaResponse, QaScope } from "@knowflow/contracts";

import { askQuestion } from "../api";
import { errorMessage, formatRange } from "../lib/format";
import { Link } from "../router";
import { ErrorBar } from "./Bars";

interface QaPanelProps {
  scope: QaScope;
  title?: string;
}

const EXAMPLE_QUESTIONS = [
  "这节课的核心结论是什么？",
  "哪些概念被反复提到？",
  "两个视频之间有什么共同概念？",
];

export function QaPanel({ scope, title = "问这节视频" }: QaPanelProps) {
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
    <section className="qa-panel" aria-labelledby="qa-title">
      <h2 className="section-title" id="qa-title">
        {title}
      </h2>
      <p className="qa-hint">只使用当前范围内的字幕证据回答，每条引用都能回到原视频。</p>

      <div className="chips qa-examples">
        {EXAMPLE_QUESTIONS.map((example) => (
          <button
            type="button"
            className="chip chip-button"
            key={example}
            onClick={() => setQuestion(example)}
            disabled={busy}
          >
            {example}
          </button>
        ))}
      </div>

      <form className="qa-form" onSubmit={handleSubmit}>
        <label className="field">
          <span>你的问题</span>
          <input
            value={question}
            maxLength={500}
            onChange={(event) => setQuestion(event.currentTarget.value)}
            placeholder="例如：什么是拥塞窗口？"
            disabled={busy}
          />
        </label>
        <div className="qa-actions">
          <span className="fineprint">{question.length}/500</span>
          <button type="submit" className="btn" disabled={busy || !question.trim()}>
            {busy ? "正在检索证据" : "提问"}
          </button>
        </div>
      </form>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {result && (
        <div className={`qa-answer${result.refused ? " is-refused" : ""}`}>
          <p>{result.answer}</p>
          <div className="qa-meta">
            检索到 {result.evidence_count} 条证据 · {result.citations.length} 条有效引用
          </div>
          {result.refused && result.suggested_topics.length > 0 && (
            <div className="chips">
              {result.suggested_topics.map((topic) => (
                <span className="chip" key={topic}>
                  {topic}
                </span>
              ))}
            </div>
          )}
          {result.citations.length > 0 && (
            <ol className="citation-list">
              {result.citations.map((citation) => (
                <li className="citation-item" key={citation.segment_id}>
                  <div className="citation-head">
                    <Link
                      to={`/videos/${citation.video_id}?t=${Math.floor(citation.start_seconds)}`}
                    >
                      {citation.video_title}
                    </Link>
                    <span>
                      P{citation.part_key} ·{" "}
                      {formatRange(citation.start_seconds, citation.end_seconds)}
                    </span>
                  </div>
                  <p className="citation-text">{citation.text}</p>
                  <Link
                    className="text-link"
                    to={`/videos/${citation.video_id}?t=${Math.floor(citation.start_seconds)}`}
                  >
                    回到视频
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
