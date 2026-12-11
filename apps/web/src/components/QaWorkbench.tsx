import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import type { QaCitation, QaResponse, QaScope } from "@knowflow/contracts";

import { askQuestion } from "../api";
import { errorMessage } from "../lib/format";
import { AnswerCard } from "./AnswerCard";
import { EvidenceRail } from "./EvidenceRail";
import { ArrowIcon } from "./icons";

interface QaWorkbenchProps {
  scope: QaScope;
  title?: string;
  examples?: string[];
  /** 双库范围时用于标注每条引用来自哪个库。 */
  kbNames?: Record<string, string>;
  /** split：回答与证据并排；stacked：证据放在回答下方（窄栏用）。 */
  layout?: "split" | "stacked";
  /** 从字幕阅读器带入的问题；nonce 变化时重新填入。 */
  seedQuestion?: string;
  seedNonce?: number;
}

interface Turn {
  id: string;
  question: string;
  response: QaResponse;
}

const DEFAULT_EXAMPLES = [
  "这个视频的核心结论是什么？",
  "里面提到了哪些关键概念？",
  "有没有容易被忽略的坑？",
];

/** 带证据栏的问答：每次提问都保留轮次，引用可定位到字幕。 */
export function QaWorkbench(props: QaWorkbenchProps) {
  const scopeKey = JSON.stringify(props.scope);
  return <QaSession key={scopeKey} {...props} />;
}

function QaSession({
  scope,
  title = "提问",
  examples = DEFAULT_EXAMPLES,
  kbNames,
  layout = "split",
  seedQuestion,
  seedNonce,
}: QaWorkbenchProps) {
  const inputId = useId();
  const [question, setQuestion] = useState("");
  const [threadId, setThreadId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const requestPending = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (seedQuestion) {
      setQuestion(seedQuestion);
    }
  }, [seedQuestion, seedNonce]);

  const activeIndex = Math.max(
    0,
    turns.findIndex((turn) => turn.id === activeTurnId),
  );
  const activeTurn = turns[activeIndex] ?? null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = question.trim();
    if (!clean || clean.length > 500 || requestPending.current) {
      return;
    }
    requestPending.current = true;
    setBusy(true);
    setError(null);
    try {
      const data = await askQuestion(scope, clean, threadId);
      if (!mounted.current) {
        return;
      }
      const turn: Turn = {
        id: data.thread_id ? `${data.thread_id}:${turns.length + 1}` : crypto.randomUUID(),
        question: clean,
        response: data,
      };
      setTurns((previous) => [...previous, turn]);
      setActiveTurnId(turn.id);
      setActiveSegmentId(null);
      setThreadId(data.thread_id);
      setQuestion("");
    } catch (caught) {
      if (mounted.current) {
        setError(errorMessage(caught));
      }
    } finally {
      requestPending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const focusCitation = (turn: Turn, citation: QaCitation) => {
    setActiveTurnId(turn.id);
    setActiveSegmentId(citation.segment_id);
    window.requestAnimationFrame(() => {
      document
        .getElementById(`evidence-${citation.segment_id}`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      railRef.current?.focus({ preventScroll: true });
    });
  };

  const rail = (
    <div className="qa-rail-wrap">
      {turns.length > 1 && (
        <div className="evidence-turn-tabs" role="tablist" aria-label="按回答轮次查看证据">
          {turns.map((turn, index) => (
            <button
              key={turn.id}
              type="button"
              role="tab"
              aria-selected={turn.id === activeTurn?.id}
              className={`evidence-turn-tab${turn.id === activeTurn?.id ? " is-active" : ""}`}
              onClick={() => {
                setActiveTurnId(turn.id);
                setActiveSegmentId(null);
              }}
            >
              第 {index + 1} 轮
              <span className="mono">{turn.response.citations.length}</span>
            </button>
          ))}
        </div>
      )}
      <div
        ref={(node) => {
          railRef.current = node;
        }}
        tabIndex={-1}
      >
        <EvidenceRail
          citations={activeTurn?.response.citations ?? []}
          turnIndex={Math.max(1, activeIndex + 1)}
          kbNames={kbNames}
          activeSegmentId={activeSegmentId}
          onSelect={(citation) => activeTurn && focusCitation(activeTurn, citation)}
          emptyText={
            activeTurn
              ? activeTurn.response.refused
                ? "这次回答被拒答：当次字幕里没有足够证据。"
                : "这次回答没有有效的字幕引用。"
              : undefined
          }
        />
      </div>
    </div>
  );

  const showRail = layout === "split" || turns.length > 0;

  return (
    <div className={`qa-workbench${layout === "stacked" ? " is-stacked" : ""}`}>
      <div className="qa-main">
        <div className="qa-head">
          <div className="block-head" style={{ marginBottom: 0 }}>
            <h2 className="h2">{title}</h2>
            <span className="block-count">只参考你选的资料</span>
          </div>
          <p className="inline-note">
            点回答里的引用查看原话。可以接着追问；资料没有讲到时会明确说明。
          </p>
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

        {turns.length > 0 && (
          <div className="qa-turns">
            {turns.map((turn, index) => (
              <article className="qa-turn" key={turn.id}>
                <div className="qa-msg is-user">
                  <span className="qa-role">你</span>
                  <p>{turn.question}</p>
                </div>
                <div className="qa-msg is-assistant">
                  <span className="qa-role">
                    KnowFlow
                    <span className="qa-turn-index">第 {index + 1} 轮</span>
                  </span>
                  <AnswerCard
                    response={turn.response}
                    showCitationList={false}
                    onCitation={(citation) => focusCitation(turn, citation)}
                  />
                </div>
              </article>
            ))}
          </div>
        )}

        {busy && (
          <p className="inline-note qa-busy" aria-live="polite">
            正在查找相关原话并整理回答…
          </p>
        )}
        {error && (
          <p className="banner is-error" role="alert">
            <span className="banner-text">{error}</span>
          </p>
        )}

        {layout === "stacked" && showRail && rail}

        <form className="qa-form qa-composer" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor={inputId}>
            你的问题
          </label>
          <input
            id={inputId}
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
          {question.length}/500 · 每条回答只使用当次检索到的字幕片段。
        </p>
      </div>

      {layout === "split" && showRail && rail}
    </div>
  );
}
