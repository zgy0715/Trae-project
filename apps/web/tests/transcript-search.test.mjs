import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranscriptSearch } from "../src/lib/transcript-search.ts";

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness(request) {
  const timers = new Set();
  const calls = [];
  const search = createTranscriptSearch((query, limit, offset, signal) => {
    calls.push({ query, limit, offset, signal });
    return request(query, offset, signal);
  }, (callback) => { timers.add(callback); return () => timers.delete(callback); });
  const flush = () => { const queued = [...timers]; timers.clear(); queued.forEach((callback) => callback()); };
  return { search, calls, flush };
}
const page = (query, items = [], total = items.length) => ({ query, items, total, limit: 30 });
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("快速换词只搜索最后的关键词，输入等待时不出现旧结果或假空状态", async () => {
  const h = harness(async (query) => page(query, [query]));
  h.search.configure(true, "进");
  h.search.configure(true, "进程");
  assert.equal(h.search.getSnapshot().loading, true);
  assert.equal(h.search.getSnapshot().result, null);
  h.flush(); await settled();
  assert.deepEqual(h.calls.map((call) => call.query), ["进程"]);
  assert.deepEqual(h.search.getSnapshot().result.items, ["进程"]);
});

test("换词会取消已发出的请求，迟到成功不能串进当前结果", async () => {
  const old = deferred();
  const h = harness((query) => query === "旧" ? old.promise : Promise.resolve(page(query, ["新句子"])));
  h.search.configure(true, "旧"); h.flush();
  h.search.configure(true, "新"); h.flush(); await settled();
  assert.equal(h.calls[0].signal.aborted, true);
  old.resolve(page("旧", ["迟到句子"])); await settled();
  assert.equal(h.search.getSnapshot().result.query, "新");
  assert.deepEqual(h.search.getSnapshot().result.items, ["新句子"]);
});

test("翻页后失败可用相同关键词和页码重试，修改关键词回到第一页", async () => {
  let failSecondPage = true;
  const h = harness(async (query, offset) => {
    if (offset === 30 && failSecondPage) throw new Error("临时断网");
    return page(query, [offset], 55);
  });
  h.search.configure(true, "字幕"); h.flush(); await settled();
  h.search.page(30); h.flush(); await settled();
  assert.equal(h.search.getSnapshot().offset, 30);
  assert.match(h.search.getSnapshot().error.message, /断网/);
  failSecondPage = false;
  h.search.retry(); h.flush(); await settled();
  assert.deepEqual(h.calls.map((call) => call.offset), [0, 30, 30]);
  assert.deepEqual(h.search.getSnapshot().result.items, [30]);
  h.search.configure(true, "另一个词"); h.flush(); await settled();
  assert.equal(h.calls.at(-1).offset, 0);
});

test("关闭取消等待和请求，重开不能被上一次同词请求覆盖", async () => {
  const old = deferred();
  let count = 0;
  const h = harness(() => ++count === 1 ? old.promise : Promise.resolve(page("字幕", ["重开后的结果"])));
  h.search.configure(true, "字幕"); h.flush();
  h.search.configure(false, "字幕");
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(h.search.getSnapshot().loading, false);
  assert.equal(h.search.getSnapshot().result, null);
  h.search.configure(true, "字幕"); h.flush(); await settled();
  old.resolve(page("字幕", ["上一次结果"])); await settled();
  assert.deepEqual(h.search.getSnapshot().result.items, ["重开后的结果"]);
});

test("未打开或空关键词不联网；清空之后不显示旧错误", async () => {
  const h = harness(async () => { throw new Error("上一次失败"); });
  h.search.configure(false, "字幕"); h.flush();
  h.search.configure(true, "  "); h.flush();
  assert.equal(h.calls.length, 0);
  h.search.configure(true, "字幕"); h.flush(); await settled();
  assert.ok(h.search.getSnapshot().error);
  h.search.configure(true, ""); h.flush();
  assert.equal(h.search.getSnapshot().error, null);
  assert.equal(h.search.getSnapshot().result, null);
  assert.equal(h.search.getSnapshot().loading, false);
});

test("开发模式 effect 清理再启动仍可加载，离开后迟到失败不会通知订阅者", async () => {
  const late = deferred();
  const h = harness(() => late.promise);
  h.search.configure(true, "字幕"); h.search.cancel(); h.flush();
  assert.equal(h.calls.length, 0);
  h.search.configure(true, "字幕"); h.flush();
  let updates = 0;
  const stop = h.search.subscribe(() => { updates += 1; });
  stop(); h.search.cancel();
  late.reject(new Error("迟到错误")); await settled();
  assert.equal(updates, 0);
  assert.equal(h.calls[0].signal.aborted, true);
});
