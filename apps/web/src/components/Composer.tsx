import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

interface ComposerScope {
  id: string;
  name: string;
}

interface ComposerProps {
  scopes: ComposerScope[];
  scopeId: string | null;
  onScopeChange: (id: string) => void;
  onSubmit: (text: string) => boolean | void | Promise<boolean | void>;
  busy: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  placeholder?: string;
}

/** 首页与工作区共用的提问输入：Enter 发送、Shift+Enter 换行、Ctrl/Cmd+Enter 发送。 */
export function Composer({
  scopes,
  scopeId,
  onScopeChange,
  onSubmit,
  busy,
  disabled = false,
  hint,
  placeholder = "问知识库，或粘贴一个 BV 号…",
}: ComposerProps) {
  const [text, setText] = useState("");
  const pending = useRef(false);

  const submit = async () => {
    const clean = text.trim();
    if (!clean || busy || disabled || pending.current) {
      return;
    }
    pending.current = true;
    try {
      const accepted = await onSubmit(clean);
      if (accepted !== false) setText((current) => current.trim() === clean ? "" : current);
    } finally {
      pending.current = false;
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <form className="composer" data-tour="composer" onSubmit={handleSubmit}>
      <textarea
        className="composer-input"
        value={text}
        rows={3}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="composer-bar">
        <label className="composer-scope">
          <span className="composer-scope-label">范围</span>
          <select
            className="input"
            value={scopeId ?? ""}
            onChange={(event) => onScopeChange(event.currentTarget.value)}
            disabled={busy || scopes.length === 0}
          >
            {scopes.length === 0 ? (
              <option value="">还没有知识库</option>
            ) : (
              <>
                {scopeId === null && <option value="">选择知识库…</option>}
                {scopes.map((scope) => (
                  <option key={scope.id} value={scope.id}>
                    {scope.name}
                  </option>
                ))}
              </>
            )}
          </select>
        </label>
        <span className="spacer" />
        {hint}
        <button
          type="submit"
          className="btn btn-accent"
          disabled={busy || disabled || text.trim().length === 0}
        >
          {busy ? "正在提问" : "发送"}
        </button>
      </div>
    </form>
  );
}
