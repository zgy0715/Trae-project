import type { ContentKind, LearningCard, LearningVideo } from "@knowflow/contracts";

export const CONTENT_KIND_LABELS: Record<ContentKind, string> = {
  course: "课程",
  game: "游戏",
  food: "美食",
  interview: "访谈",
  other: "其他",
};

const FALLBACK_PATTERNS: Record<Exclude<ContentKind, "other">, RegExp> = {
  course:
    /考研|课程|教程|公开课|复习|期末|数据结构|算法|计算机网络|操作系统|高数|线代|概率|物理|化学|编程|python|java|linux|数据库|git|前端|后端|tcp|http|协议|拥塞|进程|线程/i,
  game:
    /游戏|攻略|对战|实况|解说|上分|卡组|阵容|英雄|王者|原神|崩坏|联盟|dota|csgo|我的世界|忍者|火影|奥义|替身|通灵|虚化|加强|赛事/i,
  food: /美食|做法|食谱|菜谱|烘焙|甜点|咖啡|探店|吃播|厨房|米粉|面条|面食|米饭/i,
  interview: /访谈|采访|对话|圆桌|播客|对谈|发布会|论坛/i,
};

/** 优先用服务端粗分；旧数据没有字段时按标题兜底。 */
export function contentKindOf(video: Pick<LearningVideo, "title" | "content_kind">): ContentKind {
  if (video.content_kind && video.content_kind in CONTENT_KIND_LABELS) {
    return video.content_kind;
  }
  for (const kind of ["course", "game", "food", "interview"] as const) {
    if (FALLBACK_PATTERNS[kind].test(video.title)) {
      return kind;
    }
  }
  return "other";
}

const LABELS: Record<ContentKind, Record<LearningCard["type"], string>> = {
  course: {
    fact: "事实",
    concept: "概念",
    method: "方法",
    pitfall: "坑点",
    highlight: "亮点",
    quote: "原话",
    opinion: "观点",
    context: "背景",
  },
  game: {
    fact: "信息",
    concept: "机制",
    method: "打法",
    pitfall: "坑点",
    highlight: "亮点",
    quote: "原话",
    opinion: "观点",
    context: "背景",
  },
  food: {
    fact: "信息",
    concept: "食材",
    method: "做法",
    pitfall: "注意",
    highlight: "亮点",
    quote: "原话",
    opinion: "评价",
    context: "背景",
  },
  interview: {
    fact: "事实",
    concept: "观点",
    method: "方法",
    pitfall: "风险",
    highlight: "金句",
    quote: "原话",
    opinion: "观点",
    context: "背景",
  },
  other: {
    fact: "事实",
    concept: "主题",
    method: "方法",
    pitfall: "坑点",
    highlight: "亮点",
    quote: "原话",
    opinion: "观点",
    context: "背景",
  },
};

export function cardTypeLabel(kind: ContentKind, type: LearningCard["type"]): string {
  return LABELS[kind][type];
}

export function cardTypeLabels(kind: ContentKind): Record<LearningCard["type"], string> {
  return LABELS[kind];
}