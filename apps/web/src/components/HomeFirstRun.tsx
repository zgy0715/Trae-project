import { ErrorBar } from "./Bars";
import { ImportVideosDialog } from "./ImportVideosDialog";
import { Link } from "../router";

interface HomeFirstRunProps {
  paired: boolean;
  importText: string | null;
  loadError: string | null;
  onOpenImport: () => void;
  onCloseImport: () => void;
  onImported: () => void;
  onDismissError: () => void;
}

/** 无视频时的首次使用页：只保留一条主路径和三步清单。 */
export function HomeFirstRun({
  paired,
  importText,
  loadError,
  onOpenImport,
  onCloseImport,
  onImported,
  onDismissError,
}: HomeFirstRunProps) {
  return (
    <div className="home home-first">
      <section className="home-hero">
        <p className="home-eyebrow">第一次使用</p>
        <h1 className="home-title">先把第一个视频放进来</h1>
        <p className="home-description">
          插件负责在 B 站读取字幕，Web 负责把速览、章节、要点和问答留在你的知识库里。
        </p>
        <div className="home-first-actions">
          {paired ? (
            <a
              className="btn btn-accent"
              href="https://www.bilibili.com"
              target="_blank"
              rel="noreferrer"
            >
              打开 B 站视频，点「读取字幕」
            </a>
          ) : (
            <Link className="btn btn-accent" to="/settings">
              连接 B 站插件
            </Link>
          )}
          <button type="button" className="btn btn-ghost" onClick={onOpenImport}>
            已有视频，手动添加
          </button>
        </div>
        <div className="home-start" aria-labelledby="home-start-title">
          <div className="home-start-head">
            <h2 className="h2" id="home-start-title">按这三步走</h2>
            <p className="inline-note">只有一条主路径，其他入口等有内容后再出现。</p>
          </div>
          <ol className="home-start-steps">
            <li className={paired ? "is-done" : undefined}>
              <span className="home-start-num" aria-hidden="true">
                {paired ? "✓" : "1"}
              </span>
              <strong>连接 B 站插件</strong>
              <span>在设置里生成一次性配对码，填进插件面板。</span>
              {paired ? (
                <span className="home-step-state">已连接</span>
              ) : (
                <Link className="btn btn-ghost btn-sm" to="/settings">
                  去配对
                </Link>
              )}
            </li>
            <li>
              <span className="home-start-num" aria-hidden="true">2</span>
              <strong>在 B 站视频页读取字幕</strong>
              <span>打开任意有字幕的视频，点插件面板的「读取字幕并解析」。</span>
              {paired ? (
                <a
                  className="btn btn-ghost btn-sm"
                  href="https://www.bilibili.com"
                  target="_blank"
                  rel="noreferrer"
                >
                  打开 B 站
                </a>
              ) : (
                <span className="home-step-state">先完成第 1 步</span>
              )}
            </li>
            <li>
              <span className="home-start-num" aria-hidden="true">3</span>
              <strong>回来看结果</strong>
              <span>解析完成后看速览、章节和要点，再把它收进知识库。</span>
              <Link className="btn btn-ghost btn-sm" to="/videos">
                去视频库
              </Link>
            </li>
          </ol>
          <p className="inline-note">
            视频没有字幕或插件读不到时，在插件面板的「字幕」页上传 SRT/VTT。
          </p>
        </div>
      </section>
      <ErrorBar message={loadError} onDismiss={onDismissError} />
      <ImportVideosDialog
        open={importText !== null}
        initialText={importText ?? ""}
        onClose={onCloseImport}
        onImported={onImported}
      />
    </div>
  );
}