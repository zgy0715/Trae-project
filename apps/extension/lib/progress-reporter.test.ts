import { describe, expect, it } from "vitest";

import { PROGRESS_MIN_SECONDS, readProgressSnapshot } from "./progress-reporter";

function fakeVideo(values: {
  currentTime?: number;
  duration?: number;
  readyState?: number;
}): HTMLVideoElement {
  return {
    currentTime: 0,
    duration: Number.NaN,
    readyState: 4,
    ...values,
  } as unknown as HTMLVideoElement;
}

describe("readProgressSnapshot", () => {
  it("没有播放器时不报进度", () => {
    expect(readProgressSnapshot(null)).toBeNull();
  });

  it("元数据未就绪时不报进度", () => {
    expect(readProgressSnapshot(fakeVideo({ readyState: 0, currentTime: 30 }))).toBeNull();
  });

  it("位置不到阈值时不报进度", () => {
    expect(
      readProgressSnapshot(
        fakeVideo({ currentTime: PROGRESS_MIN_SECONDS - 0.1, duration: 200 }),
      ),
    ).toBeNull();
  });

  it("位置不是有限数字时不报进度", () => {
    expect(
      readProgressSnapshot(fakeVideo({ currentTime: Number.NaN, duration: 200 })),
    ).toBeNull();
  });

  it("正常播放时返回位置与时长", () => {
    expect(readProgressSnapshot(fakeVideo({ currentTime: 75.46, duration: 200 }))).toEqual({
      positionSeconds: 75.5,
      durationSeconds: 200,
    });
  });

  it("拿不到时长时只报位置", () => {
    expect(readProgressSnapshot(fakeVideo({ currentTime: 30 }))).toEqual({
      positionSeconds: 30,
      durationSeconds: null,
    });
  });

  it("位置超出时长时按收边处理", () => {
    expect(readProgressSnapshot(fakeVideo({ currentTime: 260, duration: 200 }))).toEqual({
      positionSeconds: 200,
      durationSeconds: 200,
    });
  });
});