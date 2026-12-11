import type { FormEvent, KeyboardEvent } from "react";

interface ChatComposerProps {
  value: string;
  scopeLabel: string;
  busy: boolean;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

/** 右栏底部输入：Enter 发送，Shift+Enter 换行。 */
export function ChatComposer({ value, scopeLabel, busy, onChange, onSubmit }: ChatComposerProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <form className="chat-composer" onSubmit={onSubmit}>
      <label className="sr-only" htmlFor="chat-composer-input">
        继续追问
      </label>
      <textarea
        id="chat-composer-input"
        className="chat-input"
        rows={2}
        value={value}
        maxLength={500}
        placeholder="在这个范围里继续问…"
        disabled={busy}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="chat-composer-bar">
        <span className="inline-note">
          {scopeLabel} · {value.length}/500
        </span>
        <button type="submit" className="btn btn-sm" disabled={busy || !value.trim()}>
          {busy ? "检索中" : "发送"}
        </button>
      </div>
    </form>
  );
}
