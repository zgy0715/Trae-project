import type { PlatformId, PlayerState, VideoContext } from "@knowflow/contracts";

/** 页面一次快照；Adapter 不直接读 DOM，便于用固定样本做自动化测试。 */
export interface PageObservation {
  href: string;
  documentTitle: string;
  headingTitle?: string;
  uploaderName?: string;
  cid?: string;
  playerState: PlayerState;
}

export type UnsupportedReason =
  | "invalid_url"
  | "not_bilibili"
  | "not_video_page"
  | "av_url_not_supported";

export type IdentityIncompleteReason = "bv_id_invalid" | "part_param_invalid";

export type IdentityResolution =
  | { status: "ready"; context: VideoContext }
  | { status: "unsupported"; reason: UnsupportedReason; message: string }
  | { status: "identity_incomplete"; reason: IdentityIncompleteReason; message: string };

/**
 * 平台适配器接口。首版只实现 B 站；其他平台必须通过 Spike 后才能加入。
 * 只有 `readIdentity` 返回 ready 时，UI 才允许提交分析。
 */
export interface VideoPlatformAdapter {
  readonly platform: PlatformId;
  matches(url: string): boolean;
  readIdentity(observation: PageObservation): IdentityResolution;
}
