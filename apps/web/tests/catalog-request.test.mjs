import assert from "node:assert/strict";
import { test } from "node:test";
import { createCatalogRequest } from "../src/lib/catalog-request.ts";

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

test("失败不伪装成空库，原查询可以不改条件直接重试", async () => {
  const loader = createCatalogRequest();
  const key = JSON.stringify(["我的笔记", true, "video-a", 30]);
  const failure = new Error("暂时无法连接");
  const failed = loader.load(key, async () => { throw failure; });
  assert.equal(loader.getSnapshot().pending, true);
  await failed;
  assert.equal(loader.getSnapshot().data, null);
  assert.equal(loader.getSnapshot().error, failure);
  assert.equal(loader.getSnapshot().key, key);
  assert.equal(loader.getSnapshot().pending, false);
  await loader.load(key, async () => ({ items: [{ id: "last-page-note" }], total: 31 }));
  assert.equal(loader.getSnapshot().data.items[0].id, "last-page-note");
  assert.equal(loader.getSnapshot().key, key);
  assert.equal(loader.getSnapshot().error, null);
});

test("更换关键词会取消旧请求，即使旧服务仍然返回也不能覆盖新页", async () => {
  const loader = createCatalogRequest();
  const old = deferred();
  let oldSignal;
  const first = loader.load("旧查询:offset60", (signal) => { oldSignal = signal; return old.promise; });
  await loader.load("新查询:offset0", async () => ({ items: ["新命中"], total: 1 }));
  assert.equal(oldSignal.aborted, true);
  old.resolve({ items: ["旧结果"], total: 100 });
  await first;
  assert.equal(loader.getSnapshot().key, "新查询:offset0");
  assert.deepEqual(loader.getSnapshot().data.items, ["新命中"]);
});

test("迟到的旧失败不会把当前结果替换成错误或空库", async () => {
  const loader = createCatalogRequest();
  const old = deferred();
  const first = loader.load("all", () => old.promise);
  await loader.load("starred", async () => ({ items: ["收藏"], total: 1 }));
  old.reject(new Error("旧请求失败"));
  await first;
  assert.equal(loader.getSnapshot().error, null);
  assert.deepEqual(loader.getSnapshot().data.items, ["收藏"]);
});

test("后台刷新等待或失败时保留当前页，不让用户正在读的内容消失", async () => {
  const loader = createCatalogRequest();
  const page = { items: ["正在阅读"], total: 1 };
  await loader.load("current", async () => page);
  const update = deferred();
  const refresh = loader.load("current", () => update.promise, true);
  assert.equal(loader.getSnapshot().data, page);
  assert.equal(loader.getSnapshot().pending, true);
  update.reject(new Error("断网"));
  await refresh;
  assert.equal(loader.getSnapshot().data, page);
  assert.equal(loader.getSnapshot().pending, false);
  assert.match(loader.getSnapshot().error.message, /断网/);
  await loader.load("current", async () => ({ items: ["已更新"], total: 1 }), true);
  assert.deepEqual(loader.getSnapshot().data.items, ["已更新"]);
  assert.equal(loader.getSnapshot().error, null);
});

test("连续轮询不取消尚未完成的刷新，避免慢连接一直得不到结果", async () => {
  const loader = createCatalogRequest();
  await loader.load("all", async () => ({ items: ["初始"] }));
  const update = deferred();
  let calls = 0;
  const refresh = loader.load("all", () => { calls += 1; return update.promise; }, true);
  await loader.load("all", () => { calls += 1; return Promise.resolve({ items: [] }); }, true);
  assert.equal(calls, 1);
  update.resolve({ items: ["完成"] });
  await refresh;
  assert.deepEqual(loader.getSnapshot().data.items, ["完成"]);
});

test("翻页或换筛选时不沿用上一页结果，后台刷新也不跨查询保留", async () => {
  const loader = createCatalogRequest();
  await loader.load("all:0", async () => ({ items: ["第一页"] }));
  const next = deferred();
  const request = loader.load("all:30", () => next.promise, true);
  assert.equal(loader.getSnapshot().data, null);
  assert.equal(loader.getSnapshot().key, "all:30");
  next.resolve({ items: ["第二页"] });
  await request;
  assert.deepEqual(loader.getSnapshot().data.items, ["第二页"]);
});

test("收藏或笔记保存后强制刷新，先前轮询不能用旧快照覆盖新数据", async () => {
  const loader = createCatalogRequest();
  await loader.load("starred", async () => ({ items: [{ id: "card", starred: true }], total: 1 }));
  const stale = deferred();
  const polling = loader.load("starred", () => stale.promise, true);
  loader.update("starred", (page) => ({ ...page, items: [{ id: "card", starred: false }] }));
  await loader.load("starred", async () => ({ items: [], total: 0 }), true, true);
  stale.resolve({ items: [{ id: "card", starred: true }], total: 1 });
  await polling;
  assert.deepEqual(loader.getSnapshot().data, { items: [], total: 0 });
});

test("刷新失败也不撤回等待期间已经完成的局部编辑", async () => {
  const loader = createCatalogRequest();
  await loader.load("cards", async () => ({ items: [{ id: "card", note: "旧笔记" }] }));
  const wait = deferred();
  const refreshing = loader.load("cards", () => wait.promise, true);
  loader.update("cards", () => ({ items: [{ id: "card", note: "已经保存的新笔记" }] }));
  wait.reject(new Error("网络中断"));
  await refreshing;
  assert.equal(loader.getSnapshot().data.items[0].note, "已经保存的新笔记");
  assert.equal(loader.getSnapshot().pending, false);
});

test("收藏局部更新保留个人旧卡标识，旧查询的更新不影响当前列表", async () => {
  const loader = createCatalogRequest();
  const page = { total: 1, items: [{ card: { id: "saved-card", title: "拥塞窗口",
    user_title: "留到下次看", user_explanation: "自己的理解", previous_analysis: true } }] };
  await loader.load("拥塞窗口", async () => page);
  assert.equal(loader.getSnapshot().data, page);
  loader.update("拥塞窗口", (current) => ({ ...current, items: current.items.map((row) =>
    ({ ...row, card: { ...row.card, starred: true } })) }));
  assert.equal(loader.getSnapshot().data.items[0].card.starred, true);
  assert.equal(loader.getSnapshot().data.items[0].card.user_title, "留到下次看");
  assert.equal(loader.getSnapshot().data.items[0].card.previous_analysis, true);
  const current = loader.getSnapshot().data;
  loader.update("其他搜索", () => ({ items: [], total: 0 }));
  assert.equal(loader.getSnapshot().data, current);
});

test("离开页面后完成的请求不能继续回填或通知订阅者", async () => {
  const loader = createCatalogRequest();
  const wait = deferred();
  let notifications = 0;
  const stop = loader.subscribe(() => { notifications += 1; });
  const request = loader.load("videos", () => wait.promise);
  stop();
  loader.cancel();
  const before = notifications;
  wait.resolve({ items: ["迟到"] });
  await request;
  assert.equal(notifications, before);
  assert.equal(loader.getSnapshot().data, null);
});
