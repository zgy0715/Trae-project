import type { AnalysisSubmitGuard, VideoContext } from "@knowflow/contracts";

import type {
  IdentityResolution,
  PageObservation,
  VideoPlatformAdapter,
} from "../adapters/types";

/**
 * 页面会话状态机。
 *
 * 负责三件事：
 * 1. 生成递增的 generation，页面身份变化后旧的异步响应全部失效；
 * 2. 身份变化时清空字幕草稿与待执行 seek，避免串到新视频/分 P；
 * 3. 在未识别完成或页面不支持时阻止提交分析。
 *
 * 该类不读 DOM、不依赖浏览器 API，可直接用单元测试覆盖。
 */

export interface AsyncResultToken {
  generation: number;
  videoKey: string | null;
}

export interface SessionTransition {
  changed: boolean;
  invalidated: boolean;
  generation: number;
  resolution: IdentityResolution;
  context: VideoContext | null;
  clearedSubtitleDraft: boolean;
  clearedPendingSeek: boolean;
}

const INITIAL_RESOLUTION: IdentityResolution = {
  status: "unsupported",
  reason: "not_video_page",
  message: "尚未识别当前页面。",
};

function resolutionSignature(resolution: IdentityResolution): string {
  if (resolution.status === "ready") {
    return `ready:${resolution.context.pageVideoKey}`;
  }
  return `${resolution.status}:${resolution.reason}`;
}

function mutableContextSignature(context: VideoContext): string {
  return [
    context.title,
    context.uploaderName ?? "",
    context.playerState,
    context.cid ?? "",
  ].join("|");
}

export class VideoContextSession {
  private readonly adapter: VideoPlatformAdapter;
  private resolution: IdentityResolution = INITIAL_RESOLUTION;
  private context: VideoContext | null = null;
  private lastResolutionSignature = "";
  private lastContextSignature = "";
  private currentGeneration = 0;
  private subtitleDraft: string | null = null;
  private pendingSeek: number | null = null;

  constructor(adapter: VideoPlatformAdapter) {
    this.adapter = adapter;
  }

  get generation(): number {
    return this.currentGeneration;
  }

  get currentContext(): VideoContext | null {
    return this.context;
  }

  get currentResolution(): IdentityResolution {
    return this.resolution;
  }

  get subtitleDraftValue(): string | null {
    return this.subtitleDraft;
  }

  get pendingSeekValue(): number | null {
    return this.pendingSeek;
  }

  applyObservation(observation: PageObservation): SessionTransition {
    const resolution = this.adapter.readIdentity(observation);
    const nextResolutionSignature = resolutionSignature(resolution);
    const identityChanged = nextResolutionSignature !== this.lastResolutionSignature;

    const previousVideoKey = this.context?.pageVideoKey ?? null;
    let clearedSubtitleDraft = false;
    let clearedPendingSeek = false;
    let invalidated = false;

    if (identityChanged) {
      invalidated = previousVideoKey !== null;
      clearedSubtitleDraft = this.subtitleDraft !== null;
      clearedPendingSeek = this.pendingSeek !== null;
      this.subtitleDraft = null;
      this.pendingSeek = null;
      this.currentGeneration += 1;
      this.lastResolutionSignature = nextResolutionSignature;
      this.lastContextSignature = "";
    }

    this.resolution = resolution;
    this.context = resolution.status === "ready" ? resolution.context : null;

    let contextChanged = false;
    if (this.context) {
      const nextContextSignature = mutableContextSignature(this.context);
      contextChanged = nextContextSignature !== this.lastContextSignature;
      this.lastContextSignature = nextContextSignature;
    }

    return {
      changed: identityChanged || contextChanged,
      invalidated,
      generation: this.currentGeneration,
      resolution: this.resolution,
      context: this.context,
      clearedSubtitleDraft,
      clearedPendingSeek,
    };
  }

  canSubmitAnalysis(): AnalysisSubmitGuard {
    if (this.resolution.status === "unsupported") {
      return {
        allowed: false,
        reason: "platform_unsupported",
        message: this.resolution.message,
      };
    }
    if (this.resolution.status === "identity_incomplete") {
      return {
        allowed: false,
        reason: "identity_incomplete",
        message: this.resolution.message,
      };
    }
    if (!this.context) {
      return {
        allowed: false,
        reason: "context_not_ready",
        message: "视频身份尚未就绪，禁止提交分析。",
      };
    }
    if (this.context.title.trim().length === 0) {
      return {
        allowed: false,
        reason: "title_pending",
        message: "视频标题尚未获得，禁止提交分析。",
      };
    }
    return { allowed: true };
  }

  setSubtitleDraft(text: string | null): void {
    this.subtitleDraft = text;
  }

  setPendingSeek(targetSeconds: number | null): void {
    this.pendingSeek = targetSeconds;
  }

  captureAsyncToken(): AsyncResultToken {
    return {
      generation: this.currentGeneration,
      videoKey: this.context?.pageVideoKey ?? null,
    };
  }

  isAsyncResultCurrent(token: AsyncResultToken): boolean {
    if (token.generation !== this.currentGeneration) {
      return false;
    }
    if (token.videoKey === null) {
      return this.context === null;
    }
    return this.context?.pageVideoKey === token.videoKey;
  }
}
