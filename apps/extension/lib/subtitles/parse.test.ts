import { describe, expect, it } from "vitest";

import {
  MAX_SUBTITLE_BLOCKS,
  MAX_SUBTITLE_FILE_BYTES,
  parseSubtitleFile,
  parseSubtitleText,
  splitSubtitleBlocks,
} from "./index";
import { countInformativeChars } from "./normalize";
import type {
  SubtitleFileLike,
  SubtitleParseResult,
  SubtitleTrack,
} from "./types";
import {
  SUB_01_STANDARD_SRT,
  SUB_01_VARIANT_SRT,
  SUB_02_STANDARD_VTT,
  SUB_03_BOM_CRLF_BYTES,
  SUB_03_LF_BYTES,
  SUB_03_UTF16LE_BYTES,
  SUB_03_UTF16BE_BYTES,
  SUB_04_INVALID_UTF8_BYTES,
  SUB_05_EMPTY_TEXT,
  SUB_05_INDEX_ONLY_SRT,
  SUB_06_INVALID_TIME_SRT,
  SUB_07_OVERLAP_DUPLICATE_SRT,
  SUB_08_MUSIC_SRT,
  SUB_09_SEMANTIC_SRT,
  SUB_09_SEMANTIC_VTT,
  SUB_10_ENTITIES_VTT,
  SUB_10_PLAIN_SRT,
  encoder,
} from "../../test-fixtures/subtitles/fixtures";

function makeFile(name: string, bytes: Uint8Array): SubtitleFileLike {
  return {
    name,
    size: bytes.byteLength,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

function expectOk(result: SubtitleParseResult): SubtitleTrack {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.error.code}`);
  }
  return result.track;
}

function expectError(result: SubtitleParseResult, code: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error("expected parse failure");
  }
  expect(result.error.code).toBe(code);
}

describe("SUB-01 标准 SRT 与合法变体", () => {
  it("解析标准 SRT 的真实时间、顺序和文本", async () => {
    const track = expectOk(await parseSubtitleText(SUB_01_STANDARD_SRT, "uploaded_srt"));

    expect(track.quality.status).toBe("usable");
    expect(track.segments).toHaveLength(3);
    expect(track.segments[0]).toMatchObject({
      segmentIndex: 0,
      sourceBlockIndex: 0,
      startSeconds: 1,
      endSeconds: 4.5,
      rawText: "今天介绍网络拥塞控制的基本概念。",
      normalizedText: "今天介绍网络拥塞控制的基本概念。",
    });
    expect(track.segments[2]?.startSeconds).toBe(10);
    expect(track.segments[2]?.endSeconds).toBe(14);
    expect(track.quality.totalBlocks).toBe(3);
    expect(track.quality.syntacticallyValidCueCount).toBe(3);
    expect(track.quality.validSegmentCount).toBe(3);
    expect(track.quality.informativeCueRatio).toBe(1);
    expect(track.trackHash).toMatch(/^[0-9a-f]{64}$/);
    expect(track.segments[0]?.segmentId).toBe(`local:${track.trackHash}:0`);
  });

  it("容忍缺失、重复、非连续序号与多余空行", async () => {
    const track = expectOk(await parseSubtitleText(SUB_01_VARIANT_SRT, "uploaded_srt"));

    expect(track.segments).toHaveLength(4);
    expect(track.segments.map((segment) => segment.segmentIndex)).toEqual([0, 1, 2, 3]);
    expect(track.segments.map((segment) => segment.rawText.slice(0, 3))).toEqual([
      "第一段",
      "第二段",
      "第三段",
      "第四段",
    ]);
    expect(track.quality.status).toBe("usable");
  });
});

describe("SUB-02 标准 VTT", () => {
  it("跳过头、NOTE、STYLE、REGION，并处理 cue ID 与 cue settings", async () => {
    const track = expectOk(await parseSubtitleText(SUB_02_STANDARD_VTT, "uploaded_vtt"));

    expect(track.segments).toHaveLength(3);
    expect(track.segments[0]).toMatchObject({
      startSeconds: 1,
      endSeconds: 4.5,
      normalizedText: "今天介绍网络拥塞控制的基本概念。",
    });
    expect(track.segments[1]).toMatchObject({
      startSeconds: 5,
      endSeconds: 9,
      normalizedText: "拥塞控制需要避免发送方压垮网络链路。",
    });
    expect(track.segments[2]?.normalizedText).toBe(
      "常见方法包括慢启动和拥塞避免算法。",
    );
    expect(track.quality.status).toBe("usable");
    expect(track.quality.syntacticallyValidCueCount).toBe(3);
    expect(track.quality.totalBlocks).toBeGreaterThan(3);
  });
});

describe("SUB-03 编码与换行", () => {
  it("UTF-8 BOM + CRLF 与 LF 得到相同语义轨道", async () => {
    const lf = expectOk(
      await parseSubtitleFile(makeFile("sub-03-lf.srt", SUB_03_LF_BYTES)),
    );
    const bomCrlf = expectOk(
      await parseSubtitleFile(makeFile("sub-03-bom-crlf.srt", SUB_03_BOM_CRLF_BYTES)),
    );

    expect(bomCrlf.trackHash).toBe(lf.trackHash);
    expect(bomCrlf.segments).toEqual(lf.segments);
  });

  it("支持带 BOM 的 UTF-16LE 与 UTF-16BE 文件", async () => {
    const lf = expectOk(
      await parseSubtitleFile(makeFile("sub-03-lf.srt", SUB_03_LF_BYTES)),
    );
    const utf16le = expectOk(
      await parseSubtitleFile(makeFile("sub-03-utf16le.srt", SUB_03_UTF16LE_BYTES)),
    );
    const utf16be = expectOk(
      await parseSubtitleFile(makeFile("sub-03-utf16be.srt", SUB_03_UTF16BE_BYTES)),
    );

    expect(utf16le.trackHash).toBe(lf.trackHash);
    expect(utf16be.trackHash).toBe(lf.trackHash);
    expect(utf16le.segments).toHaveLength(3);
    expect(utf16be.segments).toHaveLength(3);
  });
});

describe("SUB-04 非法编码", () => {
  it("严格解码失败时结构化报错，不生成片段", async () => {
    const result = await parseSubtitleFile(
      makeFile("sub-04-invalid.vtt", SUB_04_INVALID_UTF8_BYTES),
    );

    expectError(result, "SUBTITLE_DECODE_FAILED");
  });
});

describe("SUB-05 空文件与纯序号", () => {
  it("空文件返回 unusable 轨道", async () => {
    const track = expectOk(
      await parseSubtitleFile(
        makeFile("sub-05-empty.srt", encoder.encode(SUB_05_EMPTY_TEXT)),
      ),
    );

    expect(track.quality.status).toBe("unusable");
    expect(track.segments).toHaveLength(0);
    expect(track.quality.syntacticallyValidCueCount).toBe(0);
  });

  it("纯序号块没有时间行，不能进入草稿", async () => {
    const track = expectOk(
      await parseSubtitleFile(
        makeFile("sub-05-index-only.srt", encoder.encode(SUB_05_INDEX_ONLY_SRT)),
      ),
    );

    expect(track.quality.status).toBe("unusable");
    expect(track.segments).toHaveLength(0);
    expect(track.quality.isolatedInvalidCount).toBe(1);
  });
});

describe("SUB-06 非法时间隔离", () => {
  it("隔离负时间、倒序、非法格式与零时长，有效段连续编号", async () => {
    const track = expectOk(
      await parseSubtitleText(SUB_06_INVALID_TIME_SRT, "uploaded_srt"),
    );

    expect(track.segments).toHaveLength(2);
    expect(track.segments.map((segment) => segment.segmentIndex)).toEqual([0, 1]);
    expect(track.segments.map((segment) => segment.sourceBlockIndex)).toEqual([4, 5]);
    expect(track.quality.isolatedInvalidCount).toBe(4);
    expect(track.quality.status).toBe("warning");
    expect(track.quality.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "END_BEFORE_START",
        "INVALID_TIMESTAMP",
        "ZERO_DURATION",
      ]),
    );
  });
});

describe("SUB-07 重叠、重复与极短边界", () => {
  it("统计短重叠、相邻重复和 0.4 秒极短边界", async () => {
    const track = expectOk(
      await parseSubtitleText(SUB_07_OVERLAP_DUPLICATE_SRT, "uploaded_srt"),
    );

    expect(track.quality.overlapCount).toBe(1);
    expect(track.quality.duplicateAdjacentCount).toBe(1);
    expect(track.quality.shortCueCount).toBe(1);
    expect(track.quality.status).toBe("warning");
  });
});

describe("SUB-08 音乐/无意义内容", () => {
  it("音乐符号与标记不构成有效信息，整轨 unusable", async () => {
    const track = expectOk(await parseSubtitleText(SUB_08_MUSIC_SRT, "uploaded_srt"));

    expect(track.quality.status).toBe("unusable");
    expect(track.quality.uninformativeCueCount).toBe(4);
    expect(track.quality.informativeCueRatio).toBeCloseTo(0.2, 6);
    expect(track.quality.informativeCharCount).toBeLessThan(20);
    expect(track.quality.validSegmentCount).toBe(5);
  });

  it("扩展非语音标记集合，且不误删正常正文", () => {
    expect(countInformativeChars("[Applause]")).toBe(0);
    expect(countInformativeChars("[Laughter]")).toBe(0);
    expect(countInformativeChars("[掌声]")).toBe(0);
    expect(countInformativeChars("（笑声）")).toBe(0);
    expect(countInformativeChars("[背景音乐]")).toBe(0);
    expect(countInformativeChars("[Music]")).toBe(0);
    expect(countInformativeChars("掌声持续了很久")).toBe(7);
    expect(countInformativeChars("音乐是这门课的主题")).toBe(9);
  });
});

describe("SUB-09 语义哈希与重复内容", () => {
  it("等价 SRT/VTT 得到相同 trackHash，来源仍如实保留", async () => {
    const srt = expectOk(
      await parseSubtitleFile(
        makeFile("sub-09.srt", encoder.encode(SUB_09_SEMANTIC_SRT)),
      ),
    );
    const vtt = expectOk(
      await parseSubtitleFile(
        makeFile("sub-09.vtt", encoder.encode(SUB_09_SEMANTIC_VTT)),
      ),
    );

    expect(srt.trackHash).toBe(vtt.trackHash);
    expect(srt.sourceType).toBe("uploaded_srt");
    expect(vtt.sourceType).toBe("uploaded_vtt");
    expect(srt.segments.map((segment) => segment.normalizedText)).toEqual(
      vtt.segments.map((segment) => segment.normalizedText),
    );
  });

  it("时间、正文或顺序变化会改变 trackHash", async () => {
    const base = expectOk(await parseSubtitleText(SUB_01_STANDARD_SRT, "uploaded_srt"));
    const changedTime = expectOk(
      await parseSubtitleText(
        SUB_01_STANDARD_SRT.replace("00:00:05,000", "00:00:05,500"),
        "uploaded_srt",
      ),
    );
    const changedText = expectOk(
      await parseSubtitleText(
        SUB_01_STANDARD_SRT.replace("网络链路", "网络路径"),
        "uploaded_srt",
      ),
    );
    const blocks = SUB_01_STANDARD_SRT.trim().split(/\n{2,}/);
    const reordered = expectOk(
      await parseSubtitleText(
        [blocks[1], blocks[0], blocks[2]].join("\n\n"),
        "uploaded_srt",
      ),
    );

    expect(changedTime.trackHash).not.toBe(base.trackHash);
    expect(changedText.trackHash).not.toBe(base.trackHash);
    expect(reordered.trackHash).not.toBe(base.trackHash);
  });
});

describe("SUB-10 来源保真与 VTT 标签/实体", () => {
  it("VTT rawText 保留标签与实体，normalizedText 去标签且只解码一次", async () => {
    const track = expectOk(
      await parseSubtitleFile(
        makeFile("sub-10.vtt", encoder.encode(SUB_10_ENTITIES_VTT)),
      ),
    );
    const segment = track.segments[0];

    expect(segment?.rawText).toContain("<v Alice>");
    expect(segment?.rawText).toContain("&amp;");
    expect(segment?.normalizedText).toBe('Tom & Jerry < 3 "网络" AB &lt;');
  });

  it("SRT 不解释 HTML 标签与实体", async () => {
    const track = expectOk(
      await parseSubtitleFile(
        makeFile("sub-10.srt", encoder.encode(SUB_10_PLAIN_SRT)),
      ),
    );

    expect(track.segments[0]?.normalizedText).toBe(
      'Tom &amp; Jerry &lt; 3 &quot;网络&quot; &#65;&#x42; &amp;lt;',
    );
    expect(track.sourceType).toBe("uploaded_srt");
  });

  it("扩展名与内容明显不符时结构化失败", async () => {
    expectError(
      await parseSubtitleFile(
        makeFile("wrong.srt", encoder.encode(SUB_02_STANDARD_VTT)),
      ),
      "SUBTITLE_FORMAT_MISMATCH",
    );
    expectError(
      await parseSubtitleFile(
        makeFile("wrong.vtt", encoder.encode(SUB_01_STANDARD_SRT)),
      ),
      "SUBTITLE_FORMAT_MISMATCH",
    );
  });
});

describe("质量阈值边界", () => {
  function buildCue(index: number, text: string): string {
    const start = index * 2;
    const end = start + 1.5;
    const format = (seconds: number): string => {
      const minutes = Math.floor(seconds / 60)
        .toString()
        .padStart(2, "0");
      const rest = (seconds % 60).toFixed(3).padStart(6, "0");
      return `00:${minutes}:${rest.replace(".", ",")}`;
    };
    return `${index + 1}\n${format(start)} --> ${format(end)}\n${text}`;
  }

  it("恰好 20 字与恰好 0.2 比例不触发 unusable", async () => {
    const text = "一二三四五六七八九十一二三四五六七八九十"; // 20 个汉字
    const cues = [
      buildCue(0, text),
      buildCue(1, "♪ ♫ ♬ ♩"),
      buildCue(2, "[Music]"),
      buildCue(3, "（音乐）"),
      buildCue(4, "♪♪♪"),
    ].join("\n\n");

    const track = expectOk(await parseSubtitleText(cues, "uploaded_srt"));
    expect(track.quality.informativeCharCount).toBe(20);
    expect(track.quality.informativeCueRatio).toBeCloseTo(0.2, 6);
    expect(track.quality.status).toBe("warning");
  });

  it("恰好 0.6 比例不触发 warning", async () => {
    const texts = [
      "一二三四五六七八九十一二三四五六七八九十",
      "甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸",
      "春夏秋冬春夏秋冬春夏秋冬春夏秋冬春夏秋冬",
    ];
    const cues = [
      buildCue(0, texts[0] as string),
      buildCue(1, texts[1] as string),
      buildCue(2, texts[2] as string),
      buildCue(3, "[Music]"),
      buildCue(4, "♪♪♪"),
    ].join("\n\n");

    const track = expectOk(await parseSubtitleText(cues, "uploaded_srt"));
    expect(track.quality.informativeCueRatio).toBeCloseTo(0.6, 6);
    expect(track.quality.status).toBe("usable");
  });

  it("19 字直接 unusable", async () => {
    const text = "一二三四五六七八九十一二三四五六七八九"; // 19 个汉字
    const cues = [buildCue(0, text), buildCue(1, "[Music]")].join("\n\n");
    const track = expectOk(await parseSubtitleText(cues, "uploaded_srt"));

    expect(track.quality.informativeCharCount).toBe(19);
    expect(track.quality.status).toBe("unusable");
  });
});

describe("资源上限", () => {
  it("超过 5 MiB 时不读取文件内容", async () => {
    let readCalled = false;
    const result = await parseSubtitleFile({
      name: "too-large.srt",
      size: MAX_SUBTITLE_FILE_BYTES + 1,
      arrayBuffer: async () => {
        readCalled = true;
        return new ArrayBuffer(0);
      },
    });

    expectError(result, "SUBTITLE_FILE_TOO_LARGE");
    expect(readCalled).toBe(false);
  });

  it("恰好 5 MiB 允许继续读取", async () => {
    const result = await parseSubtitleFile({
      name: "max-size.srt",
      size: MAX_SUBTITLE_FILE_BYTES,
      arrayBuffer: async () => encoder.encode(SUB_01_STANDARD_SRT).buffer,
    });

    expect(result.ok).toBe(true);
  });

  it("候选块 20,000 允许，20,001 结构化拒绝", () => {
    const makeBlocks = (count: number): string =>
      Array.from({ length: count }, (_, index) => `块 ${index}`).join("\n\n");

    expect(splitSubtitleBlocks(makeBlocks(MAX_SUBTITLE_BLOCKS)).ok).toBe(true);
    expect(splitSubtitleBlocks(makeBlocks(MAX_SUBTITLE_BLOCKS + 1)).ok).toBe(false);
  });
});
