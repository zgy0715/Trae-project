import { describe, expect, it } from "vitest";

import { assessPageTrackCoverage } from "./page-coverage";

describe("assessPageTrackCoverage", () => {
  it("字幕覆盖到一半以上时通过", () => {
    const result = assessPageTrackCoverage(500, 844);
    expect(result.plausible).toBe(true);
    expect(result.ratio).toBeCloseTo(0.592, 3);
  });

  it("字幕只覆盖视频一小段时判定可疑（298s / 844s）", () => {
    const result = assessPageTrackCoverage(298, 844);
    expect(result.plausible).toBe(false);
    expect(result.ratio).toBeCloseTo(0.353, 3);
  });

  it("字幕结束时间明显超出视频时长时判定可疑", () => {
    expect(assessPageTrackCoverage(900, 844).plausible).toBe(false);
  });

  it("片尾字幕略微超出时长仍通过", () => {
    expect(assessPageTrackCoverage(850, 844).plausible).toBe(true);
  });

  it("时长未知时不做判断", () => {
    expect(assessPageTrackCoverage(298, null).plausible).toBe(true);
    expect(assessPageTrackCoverage(298, Number.NaN).plausible).toBe(true);
    expect(assessPageTrackCoverage(298, 0).plausible).toBe(true);
  });

  it("字幕结束时间未知时不做判断", () => {
    expect(assessPageTrackCoverage(null, 844).plausible).toBe(true);
  });
});