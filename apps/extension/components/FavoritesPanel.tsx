import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  KnowledgeBaseSummary,
  VideoImportItem,
  VideoImportResult,
} from "@knowflow/contracts";

import type { FavoriteFolder, FavoriteVideo } from "../lib/bilibili-favorites";
import type { ExtensionResponse } from "../lib/extension-auth";
import { requestFavorites } from "../lib/favorites";
import { formatClock } from "../lib/format";
import { styles } from "./panel-styles";

const IMPORT_BATCH = 50;

interface FavoritesPanelProps {
  connected: boolean;
}

function mergeVideos(previous: FavoriteVideo[], next: FavoriteVideo[]): FavoriteVideo[] {
  const seen = new Set(previous.map((item) => item.bvid));
  return [...previous, ...next.filter((item) => !seen.has(item.bvid))];
}

function toImportItem(video: FavoriteVideo): VideoImportItem {
  return {
    platform: "bilibili",
    platformVideoId: video.bvid,
    partKey: "1",
    partNumber: 1,
    title: video.title,
    uploaderName: video.uploaderName,
    originalUrl: video.url,
  };
}

/**
 * 收藏夹导入：用页面登录态读自己的收藏夹，只导入标题与链接。
 * 不下载视频、不批量抓字幕；导入后的视频仍需逐个打开读取字幕再解析。
 */
export function FavoritesPanel({ connected }: FavoritesPanelProps) {
  const [folders, setFolders] = useState<FavoriteFolder[] | null>(null);
  const [foldersBusy, setFoldersBusy] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [activeFolder, setActiveFolder] = useState<FavoriteFolder | null>(null);
  const [items, setItems] = useState<FavoriteVideo[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [itemsBusy, setItemsBusy] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [kbs, setKbs] = useState<KnowledgeBaseSummary[] | null>(null);
  const [kbError, setKbError] = useState<string | null>(null);
  const [kbId, setKbId] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<VideoImportResult | null>(null);
  const importPending = useRef(false);

  const loadKbs = useCallback(async () => {
    setKbError(null);
    try {
      const response = (await browser.runtime.sendMessage({
        type: "GET_KNOWLEDGE_BASES",
        requestId: crypto.randomUUID(),
      })) as ExtensionResponse;
      if (!response?.ok) {
        setKbs([]);
        setKbError(
          `${response?.error?.code ?? "KB_LIST_FAILED"}：${
            response?.error?.message ?? "读取知识库失败"
          }`,
        );
        return;
      }
      const list = response.data as KnowledgeBaseSummary[];
      setKbs(list);
      setKbId((current) => (current && list.some((kb) => kb.id === current) ? current : list[0]?.id ?? ""));
    } catch {
      setKbs([]);
      setKbError("读取知识库失败，请稍后重试。");
    }
  }, []);

  useEffect(() => {
    if (connected) {
      void loadKbs();
    }
  }, [connected, loadKbs]);

  const loadFolders = async () => {
    setFoldersBusy(true);
    setFolderError(null);
    setActiveFolder(null);
    setItems([]);
    setSelected(new Set());
    setImportResult(null);
    setImportError(null);
    const result = await requestFavorites();
    setFoldersBusy(false);
    if (!result.ok) {
      setFolderError(`${result.code}：${result.message}`);
      return;
    }
    if (result.kind === "folders") {
      setFolders(result.folders);
    }
  };

  const loadFolderPage = async (
    folder: FavoriteFolder,
    targetPage: number,
    replace: boolean,
  ) => {
    setItemsBusy(true);
    setItemsError(null);
    const result = await requestFavorites({ mediaId: folder.id, page: targetPage });
    setItemsBusy(false);
    if (!result.ok) {
      setItemsError(`${result.code}：${result.message}`);
      return;
    }
    if (result.kind !== "videos") {
      return;
    }
    setItems((previous) => (replace ? result.items : mergeVideos(previous, result.items)));
    setPage(result.page);
    setHasMore(result.hasMore);
  };

  const openFolder = (folder: FavoriteFolder) => {
    setActiveFolder(folder);
    setSelected(new Set());
    setImportResult(null);
    setImportError(null);
    setItems([]);
    void loadFolderPage(folder, 1, true);
  };

  const toggle = (bvid: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(bvid)) {
        next.delete(bvid);
      } else {
        next.add(bvid);
      }
      return next;
    });
  };

  const allSelected = items.length > 0 && items.every((item) => selected.has(item.bvid));

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(items.map((item) => item.bvid)));
  };

  const selectedVideos = useMemo(
    () => items.filter((item) => selected.has(item.bvid)),
    [items, selected],
  );

  const handleImport = async () => {
    if (!kbId || selectedVideos.length === 0 || importPending.current) {
      return;
    }
    importPending.current = true;
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const aggregate: VideoImportResult = {
        items: [],
        requested: 0,
        created_count: 0,
        added_count: 0,
      };
      for (let start = 0; start < selectedVideos.length; start += IMPORT_BATCH) {
        const chunk = selectedVideos.slice(start, start + IMPORT_BATCH);
        const response = (await browser.runtime.sendMessage({
          type: "IMPORT_FAVORITES",
          requestId: crypto.randomUUID(),
          kbId,
          videos: chunk.map(toImportItem),
        })) as ExtensionResponse;
        if (!response?.ok) {
          throw new Error(
            `${response?.error?.code ?? "IMPORT_FAILED"}：${
              response?.error?.message ?? "导入失败"
            }`,
          );
        }
        const data = response.data as VideoImportResult;
        aggregate.items.push(...data.items);
        aggregate.requested += data.requested;
        aggregate.created_count += data.created_count;
        aggregate.added_count += data.added_count;
        setImportResult({ ...aggregate, items: [...aggregate.items] });
        const completed = new Set(chunk.map((video) => video.bvid));
        setSelected((current) => new Set([...current].filter((bvid) => !completed.has(bvid))));
      }
      setImportResult(aggregate);
      setSelected(new Set());
    } catch (error) {
      setImportError(`${error instanceof Error ? error.message : "导入失败"}。已完成的会保留，剩余条目仍选中，可以继续导入。`);
    } finally {
      importPending.current = false;
      setImporting(false);
    }
  };

  return (
    <div style={styles.body}>
      <div style={styles.block}>
        <div style={styles.blockHead}>
          <span style={styles.blockTitle}>我的收藏夹</span>
          <span style={styles.spacer} />
          {folders && <span style={styles.pill}>{folders.length} 个</span>}
        </div>
        <p style={styles.note}>
          用你的 B 站登录状态读取，只导入标题和链接，不下载视频、不抓字幕。
          导入后仍需逐个打开视频读取字幕，才能生成总结。
        </p>
        {!connected ? (
          <p style={styles.errorText}>先在 Web「设置 → 扩展配对」完成配对，再读收藏夹。</p>
        ) : (
          <button
            type="button"
            style={{ ...styles.primary, opacity: foldersBusy ? 0.6 : 1 }}
            onClick={() => void loadFolders()}
            disabled={foldersBusy}
          >
            {foldersBusy ? "正在读取…" : folders ? "重新读取收藏夹" : "读取我的收藏夹"}
          </button>
        )}
        {folderError && <p style={styles.errorText}>{folderError}</p>}
        {folders && folders.length === 0 && (
          <p style={styles.note}>账号下没有收藏夹，先在 B 站收藏几个视频。</p>
        )}
        {folders &&
          folders.map((folder) => {
            const active = activeFolder?.id === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                disabled={importing}
                onClick={() => openFolder(folder)}
                style={{
                  ...styles.row,
                  textAlign: "left",
                  padding: "8px 10px",
                  borderRadius: "9px",
                  borderTop: "none",
                  border: `1px solid ${active ? "rgba(31,75,255,0.34)" : "transparent"}`,
                  background: active ? "rgba(31,75,255,0.09)" : "transparent",
                }}
              >
                <span style={styles.rowHead}>
                  <span style={styles.rowTitle}>{folder.title}</span>
                  <span style={styles.spacer} />
                  <span style={styles.pill}>{folder.mediaCount} 个</span>
                </span>
              </button>
            );
          })}
      </div>

      {activeFolder && (
        <div style={styles.block}>
          <div style={styles.blockHead}>
            <span style={styles.blockTitle}>{activeFolder.title}</span>
            <span style={styles.spacer} />
            <span style={styles.pill}>已加载 {items.length} 个</span>
          </div>
          {itemsBusy && items.length === 0 && <p style={styles.note}>正在读取收藏内容…</p>}
          {itemsError && <p style={styles.errorText}>{itemsError}</p>}
          {items.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <button type="button" style={styles.quiet} onClick={toggleAll} disabled={importing}>
                {allSelected ? "清空选择" : "全选已加载"}
              </button>
              <span style={styles.note}>已选 {selected.size} 个</span>
            </div>
          )}
          <div>
            {items.map((video) => (
              <label
                key={video.bvid}
                style={{
                  ...styles.row,
                  gridTemplateColumns: "auto minmax(0, 1fr)",
                  alignItems: "start",
                  gap: "8px",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  disabled={importing}
                  checked={selected.has(video.bvid)}
                  onChange={() => toggle(video.bvid)}
                  style={{ marginTop: "3px", accentColor: "#1f4bff" }}
                />
                <span>
                  <span style={styles.rowTitle}>{video.title}</span>
                  <span style={{ ...styles.note, display: "block" }}>
                    {video.uploaderName ?? "未知 UP"}
                    {video.durationSeconds !== null
                      ? ` · ${formatClock(video.durationSeconds)}`
                      : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {itemsBusy && items.length > 0 && <p style={styles.note}>正在加载更多…</p>}
          {hasMore && !itemsBusy && (
            <button
              type="button"
              style={styles.secondary}
              onClick={() => void loadFolderPage(activeFolder, page + 1, false)}
            >
              加载更多
            </button>
          )}
        </div>
      )}

      {activeFolder && (selectedVideos.length > 0 || importResult) && (
        <div style={styles.block}>
          <div style={styles.blockHead}>
            <span style={styles.blockTitle}>导入到知识库</span>
            <span style={styles.spacer} />
            <span style={styles.pillOk}>{selectedVideos.length} 个</span>
          </div>
          {kbs === null && <p style={styles.note}>正在读取知识库…</p>}
          {kbError && <p style={styles.errorText}>{kbError}</p>}
          {kbs !== null && kbs.length === 0 && (
            <p style={styles.note}>还没有知识库，先去 Web「知识库」新建一个。</p>
          )}
          {kbs !== null && kbs.length > 0 && (
            <>
              <select
                value={kbId}
                onChange={(event) => setKbId(event.currentTarget.value)}
                style={styles.input}
                aria-label="选择导入到哪个知识库"
              >
                {kbs.map((kb) => (
                  <option key={kb.id} value={kb.id}>
                    {kb.name}（{kb.video_count} 个视频）
                  </option>
                ))}
              </select>
              <button
                type="button"
                style={{ ...styles.primary, opacity: importing ? 0.6 : 1 }}
                onClick={() => void handleImport()}
                disabled={importing || !kbId || selectedVideos.length === 0}
              >
                {importing ? "正在导入…" : `导入 ${selectedVideos.length} 个视频`}
              </button>
            </>
          )}
          {importError && <p style={styles.errorText}>{importError}</p>}
          {importResult && (
            <p style={styles.okText} role="status">
              已处理 {importResult.requested} 个：新建 {importResult.created_count} 个，
              加入知识库 {importResult.added_count} 个
              {importResult.requested > importResult.added_count
                ? "。其余原本就在库里。"
                : "。"}
            </p>
          )}
          <p style={styles.note}>分 P 视频先导入 P1；打开其他分 P 时会自动建档。</p>
        </div>
      )}
    </div>
  );
}
