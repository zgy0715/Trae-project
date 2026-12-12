import { useEffect, useRef, useState } from "react";
import type { KnowledgeBaseSummary } from "@knowflow/contracts";
import { importVideoLinks, listKnowledgeBases, type LinkImportResult } from "../api";
import { errorMessage } from "../lib/format";
import { Dialog } from "./Dialog";
import { ErrorBar } from "./Bars";
import { Link } from "../router";

interface Props {
  open: boolean;
  initialText?: string;
  onClose: () => void;
  onImported: () => void;
}

/** 先检查再保存，逐条解释失败；保存链接不代表已经读取字幕。 */
export function ImportVideosDialog({ open, initialText = "", onClose, onImported }: Props) {
  const [text, setText] = useState(initialText);
  const [kbs, setKbs] = useState<KnowledgeBaseSummary[]>([]);
  const [kbId, setKbId] = useState("");
  const [result, setResult] = useState<LinkImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const pending = useRef(false);
  const epoch = useRef(0);

  useEffect(() => {
    const current = ++epoch.current;
    if (!open) return;
    setText(initialText);
    setResult(null);
    setError(null);
    setDone(false);
    setBusy(false);
    setKbId("");
    setKbs([]);
    pending.current = false;
    void listKnowledgeBases().then((data) => {
      if (epoch.current === current) setKbs(data.items);
    }).catch(() => {
      if (epoch.current === current) setError("知识库列表暂时无法读取，仍可保存到视频库。");
    });
    return () => { epoch.current += 1; };
  }, [open, initialText]);

  const act = async (preview: boolean) => {
    if (pending.current || !text.trim()) return;
    pending.current = true;
    const current = epoch.current;
    setBusy(true);
    setError(null);
    try {
      const data = await importVideoLinks(text, kbId || null, preview);
      if (epoch.current !== current) return;
      setResult(data);
      setDone(!preview);
      if (!preview) onImported();
    } catch (caught) {
      if (epoch.current === current) setError(errorMessage(caught));
    } finally {
      pending.current = false;
      if (epoch.current === current) setBusy(false);
    }
  };

  const ready = result?.items.filter((item) => item.status === "ready").length ?? 0;
  return <Dialog open={open} title={done ? "链接已保存" : "添加 B 站视频"} onClose={() => { if (!pending.current) onClose(); }}>
    <div className="stack">
      <p className="inline-note">粘贴 BV 号或完整视频链接，一行一个，最多 100 条。分 P 用链接里的 ?p=2 指定；保存后打开视频，标题会自动补全，再用插件读取字幕。</p>
      <ErrorBar message={error} onDismiss={() => setError(null)} />
      {!done && <>
        <label className="label" htmlFor="video-link-input">视频链接 / BV 号</label>
        <textarea id="video-link-input" className="input" rows={5} value={text} maxLength={20000}
          disabled={busy} placeholder={"BV1GJ411x7h7\nhttps://www.bilibili.com/video/BV1GJ411x7h7?p=2"}
          onChange={(event) => { setText(event.currentTarget.value); setResult(null); }} />
        <label className="label" htmlFor="video-link-kb">保存位置</label>
        <select id="video-link-kb" className="input" value={kbId} disabled={busy}
          onChange={(event) => setKbId(event.currentTarget.value)}>
          <option value="">先存到视频库</option>
          {kbs.map((kb) => <option key={kb.id} value={kb.id}>{kb.name}</option>)}
        </select>
      </>}
      {result && <div className="stack" aria-live="polite">
        {done && <p className="banner is-ok" role="status">
          新增 {result.created_count ?? 0} 个视频{kbId ? `，${result.added_count ?? 0} 个加入知识库` : ""}。未识别和重复的条目列在下面。
        </p>}
        {result.items.map((item) => <div className="token-row" key={item.index}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong style={{ overflowWrap: "anywhere" }}>{item.bvid ? `${item.bvid} · 第 ${item.part_number} P` : item.input}</strong>
            <p className="inline-note">{item.message}</p>
            {item.video_id && <Link to={`/videos/${item.video_id}`}>查看已保存的视频</Link>}
          </div>
          {done && item.original_url && item.video_id && <a className="btn btn-ghost btn-sm"
            href={item.original_url} target="_blank" rel="noreferrer">去读取字幕</a>}
        </div>)}
      </div>}
      <div className="row-wrap">
        {done ? <>
          <button type="button" className="btn" onClick={onClose}>完成</button>
          <button type="button" className="btn btn-ghost" onClick={() => { setDone(false); setText(""); setResult(null); }}>继续添加</button>
        </> : <>
          <button type="button" className="btn btn-ghost" disabled={busy || !text.trim()} onClick={() => void act(true)}>
            {busy ? "正在处理…" : "检查链接"}
          </button>
          <button type="button" className="btn" disabled={busy || ready === 0} onClick={() => void act(false)}>
            保存 {ready > 0 ? `${ready} 个视频` : "视频"}
          </button>
        </>}
      </div>
    </div>
  </Dialog>;
}
