import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { LearningCard } from "@knowflow/contracts";

import { ApiRequestError, patchCard } from "../api";
import { CARD_FIELD_LIMITS, createCardEditor } from "../lib/card-editor";
import { ErrorBar } from "./Bars";
import { Dialog } from "./Dialog";

interface Props { card: LearningCard; onSaved: (card: LearningCard) => void; onClose: () => void }

export function CardEditorDialog({ card, onSaved, onClose }: Props) {
  const [editor] = useState(() => createCardEditor(card, async (patch) => {
    try { return await patchCard(card.id, patch); }
    catch (caught) {
      throw new Error(caught instanceof ApiRequestError ? caught.message
        : "暂时无法保存，请检查网络后重试。刚才写的内容还在。");
    }
  }));
  const state = useSyncExternalStore(editor.subscribe, editor.getSnapshot, editor.getSnapshot);
  const id = useId();
  const mounted = useRef(true);
  const keepButton = useRef<HTMLButtonElement>(null);
  const lastField = useRef<HTMLElement | null>(null);
  const wasConfirming = useRef(false);
  const errorSurface = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.error) errorSurface.current?.focus();
  }, [state.error]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (state.confirmingDiscard) keepButton.current?.focus({ preventScroll: true });
    else if (wasConfirming.current) lastField.current?.focus({ preventScroll: true });
    wasConfirming.current = state.confirmingDiscard;
  }, [state.confirmingDiscard]);
  useEffect(() => {
    if (!state.dirty && !state.saving) return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [state.dirty, state.saving]);

  const close = () => { if (editor.requestClose()) onClose(); };
  const forcedClose = () => {
    const snapshot = editor.getSnapshot();
    if (snapshot.saving || !snapshot.dirty) return false;
    editor.showDiscardPrompt();
    return true;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await editor.save();
    if (saved && mounted.current) { onSaved(saved); onClose(); }
  };

  return <Dialog open title="编辑卡片" onClose={close} onForcedClose={forcedClose} closeDisabled={state.saving}>
    <form className="card-editor-form" onSubmit={(event) => void submit(event)} aria-busy={state.saving}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
          event.preventDefault(); event.currentTarget.requestSubmit();
        }
      }}>
      <label className="field" htmlFor={`${id}-title`}>
        <span>标题</span>
        <input id={`${id}-title`} className="input" value={state.values.title}
          maxLength={CARD_FIELD_LIMITS.title} readOnly={state.saving}
          onFocus={(event) => { lastField.current = event.currentTarget; }}
          onChange={(event) => editor.change("title", event.currentTarget.value)} />
      </label>
      <label className="field" htmlFor={`${id}-explanation`}>
        <span>说明</span>
        <textarea id={`${id}-explanation`} className="textarea" rows={4}
          value={state.values.explanation} maxLength={CARD_FIELD_LIMITS.explanation} readOnly={state.saving}
          onFocus={(event) => { lastField.current = event.currentTarget; }}
          onChange={(event) => editor.change("explanation", event.currentTarget.value)} />
      </label>
      <p className="inline-note">标题或说明留空时，会显示原来的内容。</p>
      <label className="field" htmlFor={`${id}-note`}>
        <span>我的笔记</span>
        <textarea id={`${id}-note`} className="textarea" rows={5} placeholder="写下自己的理解或提醒……"
          value={state.values.note} maxLength={CARD_FIELD_LIMITS.note} readOnly={state.saving}
          onFocus={(event) => { lastField.current = event.currentTarget; }}
          onChange={(event) => editor.change("note", event.currentTarget.value)} />
      </label>
      {state.confirmingDiscard && <div className="card-editor-discard" role="group" aria-labelledby={`${id}-discard`}>
        <p id={`${id}-discard`}>修改还没保存，要放弃这次修改吗？</p>
        <div className="row row-wrap">
          <button ref={keepButton} type="button" className="btn" onClick={() => editor.keepEditing()}>继续编辑</button>
          <button type="button" className="btn btn-ghost" onClick={() => { if (editor.discard()) onClose(); }}>放弃修改</button>
        </div>
      </div>}
      {state.error && <div ref={errorSurface} tabIndex={-1}><ErrorBar message={state.error} /></div>}
      <div className="card-editor-actions">
        <span className="inline-note" role="status">{state.saving ? "正在保存，请稍等…" : "Ctrl / ⌘ + Enter 保存"}</span>
        <button type="button" className="btn btn-ghost" onClick={close} disabled={state.saving}>取消</button>
        <button type="submit" className="btn" disabled={state.saving || !state.dirty}>
          {state.saving ? "正在保存" : "保存修改"}
        </button>
      </div>
    </form>
  </Dialog>;
}
