/**
 * 路由级代码分割与预取。
 *
 * 页面组件仍然按路由懒加载；侧栏在 hover/focus 时提前触发同一份 import，
 * 点击时命中浏览器模块缓存，避免每次切页都等 chunk 下载。
 */
export const routeModules = {
  home: () => import("./pages/HomePage"),
  library: () => import("./pages/LibraryPage"),
  video: () => import("./pages/VideoPage"),
  transcript: () => import("./pages/TranscriptPage"),
  knowledge: () => import("./pages/KnowledgePage"),
  knowledge_detail: () => import("./pages/KnowledgeDetailPage"),
  cards: () => import("./pages/CardsPage"),
  search: () => import("./pages/SearchPage"),
  conversations: () => import("./pages/ConversationsPage"),
  conversation: () => import("./pages/ConversationPage"),
  jobs: () => import("./pages/JobsPage"),
  settings: () => import("./pages/SettingsPage"),
} as const;

export type PageModuleName = keyof typeof routeModules;

const preloaded = new Set<PageModuleName>();

export function preloadRoute(name: PageModuleName): void {
  if (preloaded.has(name)) {
    return;
  }
  preloaded.add(name);
  void routeModules[name]().catch(() => {
    // 预取失败不阻塞点击；实际导航时会再次 import 并显示真实错误。
    preloaded.delete(name);
  });
}
