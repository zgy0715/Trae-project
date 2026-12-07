export interface SeekIdentity {
  generation: number;
  pageVideoKey: string;
}

/** HTMLVideoElement 的可测试结构子集。 */
export interface SeekablePlayer {
  currentTime: number;
  duration: number;
  readyState: number;
  paused: boolean;
  isConnected: boolean;
  seeking?: boolean;
  addEventListener(type: "seeked", listener: () => void): void;
  removeEventListener(type: "seeked", listener: () => void): void;
}

export type SeekReason =
  | "PLAYER_NOT_FOUND"
  | "PLAYER_NOT_READY"
  | "INVALID_TARGET"
  | "TARGET_OUT_OF_RANGE"
  | "PLAYER_REPLACED"
  | "TIMEOUT"
  | "VIDEO_CONTEXT_MISMATCH"
  | "STALE_REQUEST"
  | "SEEK_FAILED"
  | "TOLERANCE_EXCEEDED";

export interface LocalSeekResult {
  requestId: number;
  generation: number;
  pageVideoKey: string;
  targetSeconds: number;
  /** 物理位置已到达目标容差内并连续 3 次稳定采样；成功判定基于此字段。 */
  positionReached: boolean;
  /** 媒体已就绪（收到 seeked 或 seeking=false）；不要求它成立才成功。 */
  mediaReady: boolean;
  /** positionReached && !mediaReady。 */
  buffering: boolean;
  /** 最终回读误差 ≤ 0.001s；仅用于展示“精确落点”，不是成功必要条件。 */
  exactLanding: boolean;
  /** 保留旧字段语义：等价于 mediaReady，不是落点判定。 */
  completed: boolean;
  actualSeconds: number | null;
  errorSeconds: number | null;
  withinTolerance: boolean;
  identityMatched: boolean;
  /** generation/pageVideoKey 匹配之外，requestId 仍是该类最新。 */
  requestCurrent: boolean;
  success: boolean;
  reason: SeekReason | null;
}

export interface SeekControllerDeps {
  resolvePlayer: () => SeekablePlayer | null;
  getIdentity: () => SeekIdentity | null;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export const SEEK_TOLERANCE_SECONDS = 1.5;
/** 只用于 exactLanding 展示与“已精确在目标”判断；不再参与 positionReached。 */
export const SEEK_TIME_EPSILON_SECONDS = 0.001;
export const SEEK_POLL_INTERVAL_MS = 25;
/**
 * 8000 ms 是 TV-04 修复的工程初始值，不是实测最优值。
 * 冷缓冲首次跳转可能超过旧 3 秒上限；超时不再直接等于失败。
 */
export const SEEK_TIMEOUT_MS = 8000;
export const SEEK_STABLE_SAMPLE_COUNT = 3;

interface QueuedRequest {
  requestId: number;
  targetSeconds: number;
  identity: SeekIdentity;
  resolve: (result: LocalSeekResult) => void;
}

interface SeekWaitResult {
  positionReached: boolean;
  mediaReady: boolean;
  actualSeconds: number | null;
  reason: SeekReason | null;
}

/**
 * 本地 seek 控制器。
 *
 * - 每次请求捕获 generation + pageVideoKey，并分配单调递增 requestId；
 * - 同页连续请求 last-request-wins：旧请求必须等当前物理 seek 结束后才执行最新请求；
 * - 旧请求即使物理落点准确，也以 requestCurrent=false / STALE_REQUEST 返回；
 * - “落点已达标”与“媒体已就绪”分离，冷缓冲不再拖垮 success。
 */
export class LocalSeekController {
  private latestRequestId = 0;
  private active: QueuedRequest | null = null;
  private pending: QueuedRequest | null = null;
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;

  constructor(private readonly deps: SeekControllerDeps) {
    this.pollIntervalMs = deps.pollIntervalMs ?? SEEK_POLL_INTERVAL_MS;
    this.timeoutMs = deps.timeoutMs ?? SEEK_TIMEOUT_MS;
  }

  get latestId(): number {
    return this.latestRequestId;
  }

  isLatestRequest(requestId: number): boolean {
    return requestId === this.latestRequestId;
  }

  /** 身份改变、组件卸载或重新选择文件时调用。 */
  invalidate(): void {
    this.latestRequestId += 1;
    if (this.pending) {
      const queued = this.pending;
      this.pending = null;
      queued.resolve(this.staleResult(queued));
    }
  }

  seek(
    targetSeconds: number,
    expectedIdentity?: SeekIdentity | null,
  ): Promise<LocalSeekResult> {
    const requestId = this.latestRequestId + 1;
    this.latestRequestId = requestId;
    const currentIdentity = this.deps.getIdentity();
    const identity = expectedIdentity ?? currentIdentity;

    if (
      expectedIdentity &&
      (!currentIdentity ||
        !this.identityMatchesIdentity(expectedIdentity, currentIdentity))
    ) {
      return Promise.resolve({
        requestId,
        generation: expectedIdentity.generation,
        pageVideoKey: expectedIdentity.pageVideoKey,
        targetSeconds,
        positionReached: false,
        mediaReady: false,
        buffering: false,
        exactLanding: false,
        completed: false,
        actualSeconds: null,
        errorSeconds: null,
        withinTolerance: false,
        identityMatched: false,
        requestCurrent: true,
        success: false,
        reason: "VIDEO_CONTEXT_MISMATCH",
      });
    }

    if (!identity) {
      return Promise.resolve({
        requestId,
        generation: 0,
        pageVideoKey: "",
        targetSeconds,
        positionReached: false,
        mediaReady: false,
        buffering: false,
        exactLanding: false,
        completed: false,
        actualSeconds: null,
        errorSeconds: null,
        withinTolerance: false,
        identityMatched: false,
        requestCurrent: true,
        success: false,
        reason: "VIDEO_CONTEXT_MISMATCH",
      });
    }

    if (this.pending) {
      const superseded = this.pending;
      this.pending = null;
      superseded.resolve(this.staleResult(superseded));
    }

    return new Promise<LocalSeekResult>((resolve) => {
      const queued: QueuedRequest = {
        requestId,
        targetSeconds,
        identity,
        resolve,
      };

      if (this.active) {
        this.pending = queued;
        return;
      }
      void this.run(queued);
    });
  }

  private async run(queued: QueuedRequest): Promise<void> {
    this.active = queued;
    let result: LocalSeekResult;
    try {
      result = await this.perform(queued);
    } catch {
      result = this.failureResult(queued, "SEEK_FAILED");
    }
    queued.resolve(result);
    this.active = null;

    const next = this.pending;
    this.pending = null;
    if (next) {
      void this.run(next);
    }
  }

  private async perform(queued: QueuedRequest): Promise<LocalSeekResult> {
    const identity = queued.identity;
    const build = (partial: Partial<LocalSeekResult>): LocalSeekResult => ({
      requestId: queued.requestId,
      generation: identity.generation,
      pageVideoKey: identity.pageVideoKey,
      targetSeconds: queued.targetSeconds,
      positionReached: false,
      mediaReady: false,
      buffering: false,
      exactLanding: false,
      completed: false,
      actualSeconds: null,
      errorSeconds: null,
      withinTolerance: false,
      identityMatched: this.identityMatches(identity),
      requestCurrent: this.latestRequestId === queued.requestId,
      success: false,
      reason: null,
      ...partial,
    });

    if (!Number.isFinite(queued.targetSeconds) || queued.targetSeconds < 0) {
      return build({ reason: "INVALID_TARGET" });
    }

    const player = this.deps.resolvePlayer();
    if (!player) {
      return build({ reason: "PLAYER_NOT_FOUND" });
    }
    if (player.readyState < 1) {
      return build({ reason: "PLAYER_NOT_READY" });
    }
    if (
      Number.isFinite(player.duration) &&
      player.duration > 0 &&
      queued.targetSeconds > player.duration
    ) {
      return build({ reason: "TARGET_OUT_OF_RANGE" });
    }
    if (!this.identityMatches(identity)) {
      return build({ reason: "VIDEO_CONTEXT_MISMATCH", identityMatched: false });
    }
    if (!player.isConnected || this.deps.resolvePlayer() !== player) {
      return build({ reason: "PLAYER_REPLACED" });
    }

    try {
      player.currentTime = queued.targetSeconds;
    } catch {
      return build({ reason: "SEEK_FAILED" });
    }

    const wait = await this.waitForSeek(player, queued);
    const actualSeconds = wait.actualSeconds;
    const errorSeconds =
      actualSeconds === null ? null : Math.abs(actualSeconds - queued.targetSeconds);
    const identityMatched = this.identityMatches(identity);
    const requestCurrent = this.latestRequestId === queued.requestId;
    const withinTolerance =
      errorSeconds !== null && errorSeconds <= SEEK_TOLERANCE_SECONDS;
    // 返回前做一次最终落点复核：采样窗口后若已回弹到容差外，撤销 positionReached。
    const positionReached = wait.positionReached && withinTolerance;
    const exactLanding =
      errorSeconds !== null && errorSeconds <= SEEK_TIME_EPSILON_SECONDS;
    const buffering = positionReached && !wait.mediaReady;

    let reason: SeekReason | null = null;
    if (!requestCurrent) {
      reason = "STALE_REQUEST";
    } else if (!identityMatched) {
      reason = "VIDEO_CONTEXT_MISMATCH";
    } else if (wait.reason === "PLAYER_REPLACED") {
      reason = "PLAYER_REPLACED";
    } else if (wait.reason === "VIDEO_CONTEXT_MISMATCH") {
      reason = "VIDEO_CONTEXT_MISMATCH";
    } else if (!positionReached) {
      reason =
        wait.reason ??
        (errorSeconds !== null && errorSeconds > SEEK_TOLERANCE_SECONDS
          ? "TOLERANCE_EXCEEDED"
          : "SEEK_FAILED");
    }

    const success =
      requestCurrent &&
      identityMatched &&
      positionReached &&
      wait.reason === null &&
      actualSeconds !== null &&
      errorSeconds !== null &&
      withinTolerance;

    return build({
      positionReached,
      mediaReady: wait.mediaReady,
      buffering,
      exactLanding,
      completed: wait.mediaReady,
      actualSeconds,
      errorSeconds,
      withinTolerance,
      identityMatched,
      requestCurrent,
      success,
      reason: success ? null : reason,
    });
  }

  private waitForSeek(
    player: SeekablePlayer,
    queued: QueuedRequest,
  ): Promise<SeekWaitResult> {
    return new Promise<SeekWaitResult>((resolve) => {
      let settled = false;
      let mediaReady = false;
      let positionReached = false;
      let consecutiveHits = 0;
      let samplesSinceMediaReady = 0;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      let pollId: ReturnType<typeof setTimeout> | undefined;

      const finish = (
        reason: SeekReason | null,
        actualOverride?: number | null,
      ): void => {
        if (settled) {
          return;
        }
        settled = true;
        player.removeEventListener("seeked", onSeeked);
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
        if (pollId !== undefined) {
          clearTimeout(pollId);
        }
        const current =
          actualOverride === undefined ? player.currentTime : actualOverride;
        resolve({
          positionReached,
          mediaReady,
          actualSeconds:
            current !== null && Number.isFinite(current) ? current : null,
          reason,
        });
      };

      const checkEnvironment = (): boolean => {
        if (!player.isConnected || this.deps.resolvePlayer() !== player) {
          finish("PLAYER_REPLACED", null);
          return false;
        }
        if (!this.identityMatches(queued.identity)) {
          finish("VIDEO_CONTEXT_MISMATCH", null);
          return false;
        }
        return true;
      };

      const tick = (): void => {
        if (settled) {
          return;
        }
        if (!checkEnvironment()) {
          return;
        }
        if (!player.seeking) {
          mediaReady = true;
        }

        const current = player.currentTime;
        const hit =
          Number.isFinite(current) &&
          Math.abs(current - queued.targetSeconds) <= SEEK_TOLERANCE_SECONDS;
        consecutiveHits = hit ? consecutiveHits + 1 : 0;

        if (consecutiveHits >= SEEK_STABLE_SAMPLE_COUNT) {
          positionReached = true;
          // 落点已稳定：即使媒体仍在缓冲，也允许 success=true + buffering=true。
          finish(null);
          return;
        }

        if (mediaReady) {
          samplesSinceMediaReady += 1;
          if (
            samplesSinceMediaReady >= SEEK_STABLE_SAMPLE_COUNT &&
            consecutiveHits === 0
          ) {
            // 媒体已就绪但连续 3 次都不在目标；由 perform 区分误差过大/落点未达。
            finish(null);
            return;
          }
        }

        pollId = setTimeout(tick, this.pollIntervalMs);
      };

      const onSeeked = (): void => {
        if (settled) {
          return;
        }
        mediaReady = true;
        if (pollId !== undefined) {
          clearTimeout(pollId);
        }
        pollId = setTimeout(tick, 0);
      };

      player.addEventListener("seeked", onSeeked);
      timeoutId = setTimeout(() => {
        if (settled) {
          return;
        }
        if (!checkEnvironment()) {
          return;
        }
        // 超时只在落点未稳定时失败；已稳定但仍在缓冲由 positionReached 分支提前返回。
        finish(positionReached ? null : "TIMEOUT");
      }, this.timeoutMs);

      pollId = setTimeout(tick, this.pollIntervalMs);
    });
  }

  private identityMatches(identity: SeekIdentity): boolean {
    const current = this.deps.getIdentity();
    return (
      current !== null &&
      current.generation === identity.generation &&
      current.pageVideoKey === identity.pageVideoKey
    );
  }

  private identityMatchesIdentity(
    left: SeekIdentity,
    right: SeekIdentity,
  ): boolean {
    return (
      left.generation === right.generation &&
      left.pageVideoKey === right.pageVideoKey
    );
  }

  private staleResult(queued: QueuedRequest): LocalSeekResult {
    return {
      requestId: queued.requestId,
      generation: queued.identity.generation,
      pageVideoKey: queued.identity.pageVideoKey,
      targetSeconds: queued.targetSeconds,
      positionReached: false,
      mediaReady: false,
      buffering: false,
      exactLanding: false,
      completed: false,
      actualSeconds: null,
      errorSeconds: null,
      withinTolerance: false,
      identityMatched: this.identityMatches(queued.identity),
      requestCurrent: false,
      success: false,
      reason: "STALE_REQUEST",
    };
  }

  private failureResult(
    queued: QueuedRequest,
    reason: SeekReason,
  ): LocalSeekResult {
    return {
      requestId: queued.requestId,
      generation: queued.identity.generation,
      pageVideoKey: queued.identity.pageVideoKey,
      targetSeconds: queued.targetSeconds,
      positionReached: false,
      mediaReady: false,
      buffering: false,
      exactLanding: false,
      completed: false,
      actualSeconds: null,
      errorSeconds: null,
      withinTolerance: false,
      identityMatched: this.identityMatches(queued.identity),
      requestCurrent: this.latestRequestId === queued.requestId,
      success: false,
      reason,
    };
  }
}
