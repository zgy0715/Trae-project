import { describe, expect, it } from "vitest";

import {
  cleanBilibiliTitle,
  createBilibiliAdapter,
  isUsableTitle,
  pickBilibiliTitle,
  readBilibiliIdentity,
} from "./bilibili";
import type { PageObservation } from "./types";

const VIDEO_URL = "https://www.bilibili.com/video/BV1GJ411x7h7";

function observation(overrides: Partial<PageObservation> = {}): PageObservation {
  return {
    href: VIDEO_URL,
    documentTitle: "计算机网络 第2讲_哔哩哔哩_bilibili",
    playerState: "ready",
    ...overrides,
  };
}

describe("B 站 URL 与 video_key 识别", () => {
  it("识别普通 BV 单 P 视频并保留原始 URL", () => {
    const href = `${VIDEO_URL}/?spm_id_from=333.999&vd_source=abc`;
    const result = readBilibiliIdentity(observation({ href }));

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.platform).toBe("bilibili");
    expect(result.context.platformVideoId).toBe("BV1GJ411x7h7");
    expect(result.context.partKey).toBe("1");
    expect(result.context.partNumber).toBe(1);
    expect(result.context.pageVideoKey).toBe("bilibili:BV1GJ411x7h7:1");
    expect(result.context.originalUrl).toBe(href);
    expect(result.context.title).toBe("计算机网络 第2讲");
  });

  it("识别带语言前缀的 /zh-Hans/video/ 链接", () => {
    const href = "https://www.bilibili.com/zh-Hans/video/BV1GJ411x7h7?p=2";
    const result = readBilibiliIdentity(observation({ href }));

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.platformVideoId).toBe("BV1GJ411x7h7");
    expect(result.context.partNumber).toBe(2);
    expect(result.context.originalUrl).toBe(href);
  });

  it("识别 ?p=2 分 P 并生成不同 video_key", () => {
    const result = readBilibiliIdentity(observation({ href: `${VIDEO_URL}?p=2` }));

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.partKey).toBe("2");
    expect(result.context.partNumber).toBe(2);
    expect(result.context.pageVideoKey).toBe("bilibili:BV1GJ411x7h7:2");
  });

  it("规范化带前导零的 p 参数，避免同一分 P 生成两个 key", () => {
    const result = readBilibiliIdentity(observation({ href: `${VIDEO_URL}?p=02` }));

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.partKey).toBe("2");
    expect(result.context.pageVideoKey).toBe("bilibili:BV1GJ411x7h7:2");
  });

  it("查询参数顺序不同但身份相同时 video_key 稳定", () => {
    const first = readBilibiliIdentity(
      observation({ href: `${VIDEO_URL}?p=2&spm_id_from=333.1` }),
    );
    const second = readBilibiliIdentity(
      observation({ href: `${VIDEO_URL}?spm_id_from=333.1&p=2` }),
    );

    expect(first.status).toBe("ready");
    expect(second.status).toBe("ready");
    if (first.status !== "ready" || second.status !== "ready") return;
    expect(first.context.pageVideoKey).toBe(second.context.pageVideoKey);
  });

  it("保留 URL hash，不影响 video_key", () => {
    const href = `${VIDEO_URL}?p=3#reply123`;
    const result = readBilibiliIdentity(observation({ href }));

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.originalUrl).toBe(href);
    expect(result.context.pageVideoKey).toBe("bilibili:BV1GJ411x7h7:3");
  });

  it("非法 p 参数判定身份不完整，禁止提交分析", () => {
    const result = readBilibiliIdentity(observation({ href: `${VIDEO_URL}?p=abc` }));

    expect(result.status).toBe("identity_incomplete");
    if (result.status !== "identity_incomplete") return;
    expect(result.reason).toBe("part_param_invalid");
  });

  it("p=0 与空 p 均判定身份不完整，不猜测为第一分 P", () => {
    const zero = readBilibiliIdentity(observation({ href: `${VIDEO_URL}?p=0` }));
    const empty = readBilibiliIdentity(observation({ href: `${VIDEO_URL}?p=` }));

    expect(zero.status).toBe("identity_incomplete");
    expect(empty.status).toBe("identity_incomplete");
  });

  it("av 号页面明确标记不支持，而不是猜测 BV", () => {
    const result = readBilibiliIdentity(
      observation({ href: "https://www.bilibili.com/video/av170001" }),
    );

    expect(result.status).toBe("unsupported");
    if (result.status !== "unsupported") return;
    expect(result.reason).toBe("av_url_not_supported");
  });

  it("非 /video/BV 路径返回不支持", () => {
    const bangumi = readBilibiliIdentity(
      observation({ href: "https://www.bilibili.com/bangumi/play/ep123456" }),
    );
    const extraSegment = readBilibiliIdentity(
      observation({ href: `${VIDEO_URL}/extra` }),
    );

    expect(bangumi.status).toBe("unsupported");
    expect(extraSegment.status).toBe("unsupported");
  });

  it("非 B 站页面与无法解析的 URL 均不允许提交", () => {
    const youtube = readBilibiliIdentity(
      observation({ href: "https://www.youtube.com/watch?v=abc" }),
    );
    const malformed = readBilibiliIdentity(observation({ href: "not a url" }));

    expect(youtube.status).toBe("unsupported");
    if (youtube.status === "unsupported") {
      expect(youtube.reason).toBe("not_bilibili");
    }
    expect(malformed.status).toBe("unsupported");
    if (malformed.status === "unsupported") {
      expect(malformed.reason).toBe("invalid_url");
    }
  });

  it("非法 BV 号判定身份不完整", () => {
    const short = readBilibiliIdentity(
      observation({ href: "https://www.bilibili.com/video/BV123" }),
    );
    const lowercase = readBilibiliIdentity(
      observation({ href: "https://www.bilibili.com/video/bv1GJ411x7h7" }),
    );

    expect(short.status).toBe("identity_incomplete");
    expect(lowercase.status).toBe("identity_incomplete");
  });

  it("优先使用页面标题，并传递 UP 主与 CID", () => {
    const result = readBilibiliIdentity(
      observation({ headingTitle: "  第2讲 拥塞控制  ", uploaderName: " 示例UP ", cid: " 123456 " }),
    );

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.title).toBe("第2讲 拥塞控制");
    expect(result.context.uploaderName).toBe("示例UP");
    expect(result.context.cid).toBe("123456");
  });

  it("播放器状态原样传递，不因未就绪影响身份", () => {
    const result = readBilibiliIdentity(observation({ playerState: "missing" }));

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.playerState).toBe("missing");
  });
});

describe("标题选择", () => {
  it("多 P 页面带章节编号的 document.title 优先于合集 h1", () => {
    expect(
      pickBilibiliTitle(
        "王道计算机考研 操作系统",
        "1.1.1+1.1.2 操作系统的概念、功能和目标_哔哩哔哩_bilibili",
      ),
    ).toBe("1.1.1+1.1.2 操作系统的概念、功能和目标");
  });

  it("普通页面仍优先使用页面 h1", () => {
    expect(
      pickBilibiliTitle("第2讲 拥塞控制", "计算机网络 第2讲_哔哩哔哩_bilibili"),
    ).toBe("第2讲 拥塞控制");
  });
});

describe("标题清洗", () => {
  it("清除 B 站 document.title 后缀", () => {
    expect(cleanBilibiliTitle("操作系统 第1讲_哔哩哔哩_bilibili")).toBe("操作系统 第1讲");
    expect(cleanBilibiliTitle("操作系统 第1讲 - 哔哩哔哩")).toBe("操作系统 第1讲");
  });

  it("通用站点标题与空白不视为可用标题", () => {
    expect(cleanBilibiliTitle("哔哩哔哩 (゜-゜)つロ 干杯~-bilibili")).toBe("");
    expect(cleanBilibiliTitle("   ")).toBe("");
    expect(isUsableTitle("")).toBe(false);
    expect(isUsableTitle("哔哩哔哩")).toBe(false);
    expect(isUsableTitle("操作系统的进程调度")).toBe(true);
  });

  it("标题为空时身份仍 ready，但由会话守卫阻止提交", () => {
    const result = readBilibiliIdentity(
      observation({ documentTitle: "哔哩哔哩 (゜-゜)つロ 干杯~-bilibili" }),
    );

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.context.title).toBe("");
  });
});

describe("adapter 接口", () => {
  const adapter = createBilibiliAdapter();

  it("matches 只接受 BV 视频页", () => {
    expect(adapter.matches(`${VIDEO_URL}?p=2`)).toBe(true);
    expect(adapter.matches(`${VIDEO_URL}/`)).toBe(true);
    expect(adapter.matches("https://www.bilibili.com/bangumi/play/ep123456")).toBe(false);
    expect(adapter.matches("https://www.youtube.com/watch?v=abc")).toBe(false);
  });
});
