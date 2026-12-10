import type {
  SubtitleFileLike,
  SubtitleParseError,
  SubtitleParseResult,
  SubtitleTrack,
} from "./types";

export interface DraftIdentity {
  generation: number;
  pageVideoKey: string;
}

export type SubtitleDraftState =
  | { status: "idle" }
  | { status: "parsing"; requestId: number; fileName: string }
  | {
      status: "ready";
      requestId: number;
      fileName: string;
      identity: DraftIdentity;
      track: SubtitleTrack;
      duplicate: boolean;
    }
  | {
      status: "error";
      requestId: number;
      fileName: string;
      error: SubtitleParseError;
    };

type DraftListener = (state: SubtitleDraftState) => void;

/**
 * 字幕草稿控制器：保证同页 A→B 两次选文件时 last-request-wins。
 * 单轨替换语义：新文件立即清空旧可见草稿，失败也不恢复旧轨。
 */
export class SubtitleDraftController {
  private latestRequestId = 0;
  private state: SubtitleDraftState = { status: "idle" };
  private lastAcceptedTrackHash: string | null = null;
  private readonly listeners = new Set<DraftListener>();

  constructor(
    private readonly parseFile: (file: SubtitleFileLike) => Promise<SubtitleParseResult>,
    private readonly getIdentity: () => DraftIdentity | null,
  ) {}

  getState(): SubtitleDraftState {
    return this.state;
  }

  get latestId(): number {
    return this.latestRequestId;
  }

  isLatest(requestId: number): boolean {
    return requestId === this.latestRequestId;
  }

  subscribe(listener: DraftListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 页面身份变化或组件卸载时调用；之后到达的旧解析结果全部丢弃。 */
  invalidate(): void {
    this.latestRequestId += 1;
    this.lastAcceptedTrackHash = null;
    this.setState({ status: "idle" });
  }

  async selectFile(
    file: SubtitleFileLike,
    identity: DraftIdentity | null,
  ): Promise<void> {
    const requestId = this.latestRequestId + 1;
    this.latestRequestId = requestId;

    if (!identity) {
      this.setState({
        status: "error",
        requestId,
        fileName: file.name,
        error: {
          code: "VIDEO_CONTEXT_MISMATCH",
          message: "当前页面尚未识别视频身份，不能加载字幕草稿。",
        },
      });
      return;
    }

    // 立即清空旧轨道与旧可见列表，再进入新请求。
    this.setState({ status: "parsing", requestId, fileName: file.name });

    let result: SubtitleParseResult;
    try {
      result = await this.parseFile(file);
    } catch {
      result = {
        ok: false,
        error: {
          code: "SUBTITLE_READ_FAILED",
          message: "字幕解析过程异常，未能生成可用草稿。",
        },
      };
    }

    if (requestId !== this.latestRequestId) {
      return;
    }

    const current = this.getIdentity();
    if (
      !current ||
      current.generation !== identity.generation ||
      current.pageVideoKey !== identity.pageVideoKey
    ) {
      // 页面已切换；不覆盖新视频状态，回到无草稿。
      this.lastAcceptedTrackHash = null;
      this.setState({ status: "idle" });
      return;
    }

    if (!result.ok) {
      this.setState({
        status: "error",
        requestId,
        fileName: file.name,
        error: result.error,
      });
      return;
    }

    const duplicate = this.lastAcceptedTrackHash === result.track.trackHash;
    this.lastAcceptedTrackHash = result.track.trackHash;
    this.setState({
      status: "ready",
      requestId,
      fileName: file.name,
      identity,
      track: result.track,
      duplicate,
    });
  }

  /**
   * 直接接受一条已构建好的轨道（页面字幕读取用它）。
   * 语义与 selectFile 成功一致：单轨替换、记录 hash 判重、保留页面身份。
   */
  acceptTrack(
    track: SubtitleTrack,
    fileName: string,
    identity: DraftIdentity | null,
  ): boolean {
    const requestId = this.latestRequestId + 1;
    this.latestRequestId = requestId;
    if (!identity) {
      this.setState({
        status: "error",
        requestId,
        fileName,
        error: {
          code: "VIDEO_CONTEXT_MISMATCH",
          message: "当前页面尚未识别视频身份，不能使用页面字幕。",
        },
      });
      return false;
    }
    const duplicate = this.lastAcceptedTrackHash === track.trackHash;
    this.lastAcceptedTrackHash = track.trackHash;
    this.setState({
      status: "ready",
      requestId,
      fileName,
      identity,
      track,
      duplicate,
    });
    return true;
  }

  private setState(state: SubtitleDraftState): void {
    this.state = state;
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
