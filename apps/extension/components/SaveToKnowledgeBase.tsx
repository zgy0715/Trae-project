import { useEffect, useRef, useState } from "react";
import type { KnowledgeBaseSummary } from "@knowflow/contracts";
import type { ExtensionRequest, ExtensionResponse } from "../lib/extension-auth";
import { styles } from "./panel-styles";

async function request<T>(message: ExtensionRequest): Promise<T> {
  const response = await browser.runtime.sendMessage(message) as ExtensionResponse;
  if (!response.ok) throw new Error(response.error?.message ?? "暂时无法保存，请重试。");
  return response.data as T;
}

/** 薄入口：选择已有库，或给新库取名并保存当前视频。 */
export function SaveToKnowledgeBase({ videoId }: { videoId: string }) {
  const [kbs, setKbs] = useState<KnowledgeBaseSummary[] | null>(null);
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);

  const load = async () => {
    setError(null);
    try {
      const items = await request<KnowledgeBaseSummary[]>({ type: "GET_KNOWLEDGE_BASES", requestId: crypto.randomUUID() });
      if (!mounted.current) return;
      setKbs(items);
      setSelected((current) => items.some((kb) => kb.id === current) ? current : items[0]?.id ?? "");
      if (!items.length) setCreating(true);
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : "知识库没能读取，请重试。");
    }
  };

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, []);

  const save = async () => {
    if (pending.current || (creating ? !name.trim() : !selected)) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let target = selected;
      let title = kbs?.find((kb) => kb.id === target)?.name ?? "知识库";
      if (creating) {
        const kb = await request<KnowledgeBaseSummary>({ type: "CREATE_KB", requestId: crypto.randomUUID(), name: name.trim() });
        if (!mounted.current) return;
        setKbs((items) => [...(items ?? []), kb]);
        setSelected(kb.id);
        setCreating(false);
        setName("");
        target = kb.id;
        title = kb.name;
      }
      const saved = await request<{ already_member: boolean }>({ type: "ADD_TO_KB", requestId: crypto.randomUUID(), kbId: target, videoId });
      if (mounted.current) setNotice(saved.already_member ? `已经保存在「${title}」里了。` : `已存进「${title}」，在 Web 和手机都能找到。`);
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : "没有保存成功，请重试。");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return <div style={styles.box}>
    <div style={styles.blockHead}><span style={styles.blockTitle}>存到知识库</span></div>
    {kbs === null && !error && <p style={styles.note}>正在读取知识库…</p>}
    {kbs !== null && <>
      {!creating && <select style={styles.input} value={selected} disabled={busy}
        onChange={(event) => { setSelected(event.currentTarget.value); setNotice(null); }} aria-label="保存到哪个知识库">
        {kbs.map((kb) => <option key={kb.id} value={kb.id}>{kb.name}</option>)}
      </select>}
      {creating && <label style={styles.note}>给知识库取个名字，以后方便找
        <input value={name} onChange={(event) => setName(event.currentTarget.value)} maxLength={80}
          disabled={busy} placeholder="例如：做饭灵感、考研复习" style={styles.input}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void save(); } }} />
      </label>}
      <button type="button" style={styles.primary} disabled={busy || (creating ? !name.trim() : !selected)} onClick={() => void save()}>
        {busy ? "正在保存…" : creating ? "新建并保存这个视频" : "保存这个视频"}
      </button>
      {kbs.length > 0 && <button type="button" style={styles.quiet} disabled={busy}
        onClick={() => { setCreating((value) => !value); setError(null); setNotice(null); }}>
        {creating ? "选择已有知识库" : "+ 新建知识库"}
      </button>}
    </>}
    {error && <p style={styles.errorText}>{error}</p>}
    {error && kbs === null && <button type="button" style={styles.secondary} onClick={() => void load()}>重新读取</button>}
    {notice && <p style={styles.okText} role="status">{notice}</p>}
  </div>;
}
