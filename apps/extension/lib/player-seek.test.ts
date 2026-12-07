import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LocalSeekController,
  SEEK_TIMEOUT_MS,
  SEEK_TOLERANCE_SECONDS,
} from "./player-seek";
import type {
  LocalSeekResult,
  SeekablePlayer,
  SeekIdentity,
} from "./player-seek";

class FakePlayer implements SeekablePlayer {
  duration = 100;
  readyState = 4;
  paused = true;
  isConnected = true;
  seeking = false;
  readonly play = vi.fn(async () => undefined);

  /** 可选的连续读取序列，用于测试采样窗口后的最终复核。 */
  readSequence: number[] | null = null;
  private readIndex = 0;
  private time = 0;
  private readonly seekedListeners = new Set<() => void>();

  get currentTime(): number {
    if (this.readSequence) {
      const value = this.readSequence[this.readIndex] ?? this.time;
      this.readIndex += 1;
      return value;
    }
    return this.time;
  }

  set currentTime(value: number) {
    // 真实播放器把 currentTime 设为当前值时通常不会进入 seeking；这里同样模拟。
    if (value === this.time) {
      return;
    }
    this.time = value;
    this.seeking = true;
  }

  addEventListener(type: "seeked", listener: () => void): void {
    if (type === "seeked") {
      this.seekedListeners.add(listener);
    }
  }

  removeEventListener(type: "seeked", listener: () => void): void {
    if (type === "seeked") {
      this.seekedListeners.delete(listener);
    }
  }

  setTimeSilently(value: number): void {
    this.time = value;
    this.seeking = false;
  }

  /** 模拟跳入未缓冲区域：位置已到目标，但 seeking 长期为 true。 */
  setTimeWhileSeeking(value: number): void {
    this.time = value;
    this.seeking = true;
  }

  completeSeek(actual?: number): void {
    if (actual !== undefined) {
      this.time = actual;
    }
    this.seeking = false;
    for (const listener of [...this.seekedListeners]) {
      listener();
    }
  }
}

const IDENTITY: SeekIdentity = {
  generation: 1,
  pageVideoKey: "bilibili:BV1GJ411x7h7:1",
};

function createHarness() {
  const player = new FakePlayer();
  let currentPlayer: SeekablePlayer | null = player;
  let identity: SeekIdentity | null = IDENTITY;
  const controller = new LocalSeekController({
    resolvePlayer: () => currentPlayer,
    getIdentity: () => identity,
  });

  return {
    player,
    controller,
    setPlayer: (next: SeekablePlayer | null) => {
      currentPlayer = next;
    },
    setIdentity: (next: SeekIdentity | null) => {
      identity = next;
    },
  };
}

async function settleTimers(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("LocalSeekController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("正常 seek 返回目标、实际、误差与达标状态", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    expect(player.currentTime).toBe(10);
    player.completeSeek(10);
    await settleTimers(100);
    const result = await promise;

    expect(result).toMatchObject({
      targetSeconds: 10,
      positionReached: true,
      mediaReady: true,
      buffering: false,
      exactLanding: true,
      completed: true,
      actualSeconds: 10,
      errorSeconds: 0,
      withinTolerance: true,
      identityMatched: true,
      requestCurrent: true,
      success: true,
      reason: null,
    });
    expect(player.play).not.toHaveBeenCalled();
    expect(player.paused).toBe(true);
  });

  it("completed 但误差 3 秒时 success=false", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    player.completeSeek(13);
    await settleTimers(100);
    const result = await promise;

    expect(result.completed).toBe(true);
    expect(result.positionReached).toBe(false);
    expect(result.mediaReady).toBe(true);
    expect(result.buffering).toBe(false);
    expect(result.exactLanding).toBe(false);
    expect(result.targetSeconds).toBe(10);
    expect(result.actualSeconds).toBe(13);
    expect(result.errorSeconds).toBe(3);
    expect(result.withinTolerance).toBe(false);
    expect(result.success).toBe(false);
    expect(result.reason).toBe("TOLERANCE_EXCEEDED");
    expect(SEEK_TOLERANCE_SECONDS).toBe(1.5);
  });

  it("播放器未找到 / 未加载 / 非法或超范围目标均结构化失败", async () => {
    const harness = createHarness();
    harness.setPlayer(null);
    await expect(harness.controller.seek(1)).resolves.toMatchObject({
      success: false,
      reason: "PLAYER_NOT_FOUND",
    });

    const notReady = createHarness();
    notReady.player.readyState = 0;
    await expect(notReady.controller.seek(1)).resolves.toMatchObject({
      success: false,
      reason: "PLAYER_NOT_READY",
    });

    const invalidTarget = createHarness();
    await expect(invalidTarget.controller.seek(Number.NaN)).resolves.toMatchObject({
      success: false,
      reason: "INVALID_TARGET",
    });
    await expect(invalidTarget.controller.seek(-1)).resolves.toMatchObject({
      success: false,
      reason: "INVALID_TARGET",
    });

    const outOfRange = createHarness();
    outOfRange.player.duration = 10;
    await expect(outOfRange.controller.seek(20)).resolves.toMatchObject({
      success: false,
      reason: "TARGET_OUT_OF_RANGE",
    });
  });

  it("duration 为 NaN / Infinity 时允许有限目标", async () => {
    const nanDuration = createHarness();
    nanDuration.player.duration = Number.NaN;
    const nanPromise = nanDuration.controller.seek(50);
    nanDuration.player.completeSeek(50);
    await settleTimers(100);
    await expect(nanPromise).resolves.toMatchObject({ success: true });

    const infiniteDuration = createHarness();
    infiniteDuration.player.duration = Number.POSITIVE_INFINITY;
    const infinitePromise = infiniteDuration.controller.seek(50);
    infiniteDuration.player.completeSeek(50);
    await settleTimers(100);
    await expect(infinitePromise).resolves.toMatchObject({ success: true });
  });

  it("冷缓冲：落点稳定但媒体未就绪时 success=true 且 buffering=true", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    expect(player.currentTime).toBe(10);
    expect(player.seeking).toBe(true);
    await settleTimers(100);
    const result = await promise;

    expect(result).toMatchObject({
      positionReached: true,
      mediaReady: false,
      buffering: true,
      exactLanding: true,
      completed: false,
      actualSeconds: 10,
      errorSeconds: 0,
      withinTolerance: true,
      success: true,
      reason: null,
    });
    expect(player.play).not.toHaveBeenCalled();
    expect(player.paused).toBe(true);
  });

  it("0.4s 偏差且 seeked 正常时按容差判成功，exactLanding=false", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    player.completeSeek(10.4);
    await settleTimers(100);
    const result = await promise;

    expect(result).toMatchObject({
      positionReached: true,
      mediaReady: true,
      buffering: false,
      exactLanding: false,
      withinTolerance: true,
      success: true,
      reason: null,
    });
    expect(result.errorSeconds).toBeCloseTo(0.4, 6);
  });

  it("1.2s 偏差的冷缓冲也按容差判成功", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    player.setTimeWhileSeeking(11.2);
    await settleTimers(100);
    const result = await promise;

    expect(result).toMatchObject({
      positionReached: true,
      mediaReady: false,
      buffering: true,
      exactLanding: false,
      withinTolerance: true,
      success: true,
      reason: null,
    });
    expect(result.errorSeconds).toBeCloseTo(1.1999999999999993, 6);
  });

  it("恰好 1.5s 成功，1.5001s 返回 TOLERANCE_EXCEEDED", async () => {
    const boundary = createHarness();
    const boundaryPromise = boundary.controller.seek(10);
    boundary.player.completeSeek(11.5);
    await settleTimers(100);
    const boundaryResult = await boundaryPromise;

    expect(boundaryResult.positionReached).toBe(true);
    expect(boundaryResult.withinTolerance).toBe(true);
    expect(boundaryResult.success).toBe(true);
    expect(boundaryResult.reason).toBeNull();

    const over = createHarness();
    const overPromise = over.controller.seek(10);
    over.player.completeSeek(11.5001);
    await settleTimers(100);
    const overResult = await overPromise;

    expect(overResult.positionReached).toBe(false);
    expect(overResult.withinTolerance).toBe(false);
    expect(overResult.success).toBe(false);
    expect(overResult.exactLanding).toBe(false);
    expect(overResult.reason).toBe("TOLERANCE_EXCEEDED");
  });

  it("采样期间在容差内抖动仍按稳定采样判成功", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    // 三次采样分别为 +0.3 / -0.3 / +0.2，均在 1.5s 容差内。
    player.setTimeWhileSeeking(10.3);
    await settleTimers(25);
    player.setTimeWhileSeeking(9.7);
    await settleTimers(25);
    player.setTimeWhileSeeking(10.2);
    await settleTimers(25);
    const result = await promise;

    expect(result.positionReached).toBe(true);
    expect(result.withinTolerance).toBe(true);
    expect(result.exactLanding).toBe(false);
    expect(result.success).toBe(true);
    expect(result.reason).toBeNull();
  });

  it("返回前最终复核发现回弹到容差外时判失败", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    // 前三次采样都在目标，返回前的最终回读变为 12（误差 2s）。
    player.readSequence = [10, 10, 10, 12];
    await settleTimers(100);
    const result = await promise;

    expect(result.positionReached).toBe(false);
    expect(result.withinTolerance).toBe(false);
    expect(result.success).toBe(false);
    expect(result.reason).toBe("TOLERANCE_EXCEEDED");
    expect(result.exactLanding).toBe(false);
    expect(result.actualSeconds).toBe(12);
  });

  it("落点达标后回弹则不认为 positionReached", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);

    await settleTimers(25);
    player.setTimeWhileSeeking(20);
    await settleTimers(SEEK_TIMEOUT_MS);
    const result = await promise;

    expect(result.positionReached).toBe(false);
    expect(result.mediaReady).toBe(false);
    expect(result.success).toBe(false);
    expect(result.reason).toBe("TIMEOUT");
  });

  it("8000ms 超时且落点从未达标时失败", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(10);
    player.setTimeWhileSeeking(0);

    await settleTimers(SEEK_TIMEOUT_MS);
    const result = await promise;

    expect(SEEK_TIMEOUT_MS).toBe(8000);
    expect(result.completed).toBe(false);
    expect(result.positionReached).toBe(false);
    expect(result.mediaReady).toBe(false);
    expect(result.success).toBe(false);
    expect(result.reason).toBe("TIMEOUT");
  });

  it("播放器被替换或元素断开时返回 PLAYER_REPLACED", async () => {
    const replaced = createHarness();
    const replacedPromise = replaced.controller.seek(10);
    const other = new FakePlayer();
    replaced.setPlayer(other);
    await settleTimers(25);
    await expect(replacedPromise).resolves.toMatchObject({
      success: false,
      reason: "PLAYER_REPLACED",
      actualSeconds: null,
    });

    const disconnected = createHarness();
    const disconnectedPromise = disconnected.controller.seek(10);
    disconnected.player.isConnected = false;
    await settleTimers(25);
    await expect(disconnectedPromise).resolves.toMatchObject({
      success: false,
      reason: "PLAYER_REPLACED",
    });
  });

  it("页面身份改变时返回 VIDEO_CONTEXT_MISMATCH", async () => {
    const harness = createHarness();
    const promise = harness.controller.seek(10);

    harness.setIdentity({ generation: 2, pageVideoKey: "bilibili:BV1xx411c7XX:1" });
    await settleTimers(25);
    const result = await promise;

    expect(result.success).toBe(false);
    expect(result.identityMatched).toBe(false);
    expect(result.reason).toBe("VIDEO_CONTEXT_MISMATCH");
  });

  it("目标等于当前时间时不依赖 seeked 事件", async () => {
    const { player, controller } = createHarness();
    player.setTimeSilently(10);

    const promise = controller.seek(10);
    await settleTimers(100);
    const result = await promise;

    expect(result.completed).toBe(true);
    expect(result.positionReached).toBe(true);
    expect(result.success).toBe(true);
    expect(player.currentTime).toBe(10);
  });

  it("连续两次 seek 以最后一次有效请求为最终落点", async () => {
    const { player, controller } = createHarness();
    const first = controller.seek(10);
    const second = controller.seek(20);

    expect(player.currentTime).toBe(10);
    player.completeSeek(10);
    await settleTimers(100);
    expect(player.currentTime).toBe(20);

    player.completeSeek(20);
    await settleTimers(100);
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult.requestCurrent).toBe(false);
    expect(firstResult.success).toBe(false);
    expect(firstResult.reason).toBe("STALE_REQUEST");
    expect(secondResult.success).toBe(true);
    expect(player.currentTime).toBe(20);
    expect(player.play).not.toHaveBeenCalled();
  });

  it("被第三次请求替换的排队请求立即 stale，且不写入 DOM", async () => {
    const { player, controller } = createHarness();
    const first = controller.seek(10);
    const second = controller.seek(20);
    const third = controller.seek(30);

    const secondResult = await second;
    expect(secondResult.requestCurrent).toBe(false);
    expect(secondResult.reason).toBe("STALE_REQUEST");
    expect(player.currentTime).toBe(10);

    player.completeSeek(10);
    await settleTimers(100);
    expect(player.currentTime).toBe(30);

    player.completeSeek(30);
    await settleTimers(100);
    const [firstResult, thirdResult] = await Promise.all([first, third]);
    expect(firstResult.reason).toBe("STALE_REQUEST");
    expect(thirdResult.success).toBe(true);
  });

  it("invalidate 后活动请求 stale，排队请求被丢弃", async () => {
    const { player, controller } = createHarness();
    const first = controller.seek(10);
    const second = controller.seek(20);

    controller.invalidate();
    const secondResult = await second;
    expect(secondResult.reason).toBe("STALE_REQUEST");

    player.completeSeek(10);
    await settleTimers(100);
    const firstResult = await first;
    expect(firstResult.requestCurrent).toBe(false);
    expect(firstResult.success).toBe(false);
  });

  it("没有视频身份时不触碰播放器", async () => {
    const harness = createHarness();
    harness.setIdentity(null);
    const result = await harness.controller.seek(10);

    expect(result.reason).toBe("VIDEO_CONTEXT_MISMATCH");
    expect(harness.player.currentTime).toBe(0);
  });

  it("旧片段身份与当前页面不一致时阻止，且不写入播放器", async () => {
    const harness = createHarness();
    const oldIdentity: SeekIdentity = {
      generation: 1,
      pageVideoKey: "bilibili:BV1GJ411x7h7:2",
    };
    harness.setIdentity({
      generation: 2,
      pageVideoKey: "bilibili:BV1xx411c7XX:1",
    });

    const result = await harness.controller.seek(10, oldIdentity);

    expect(result.reason).toBe("VIDEO_CONTEXT_MISMATCH");
    expect(result.identityMatched).toBe(false);
    expect(result.success).toBe(false);
    expect(harness.player.currentTime).toBe(0);
  });

  it("结果对象保留 requestId/generation/pageVideoKey", async () => {
    const { player, controller } = createHarness();
    const promise = controller.seek(5);
    player.completeSeek(5);
    await settleTimers(100);
    const result: LocalSeekResult = await promise;

    expect(result.requestId).toBe(1);
    expect(result.generation).toBe(1);
    expect(result.pageVideoKey).toBe(IDENTITY.pageVideoKey);
  });
});
