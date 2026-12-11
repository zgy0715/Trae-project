import assert from "node:assert/strict";
import { test } from "node:test";
import { createCardEditor } from "../src/lib/card-editor.ts";

const card = { id: "card-1", title: "原来的标题", explanation: "字幕里的说明",
  user_title: null, user_explanation: null, user_note: null };

function pending() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("没有修改时不提交；只写笔记不会把生成的标题和说明变成个人改写", async () => {
  const calls = [];
  const editor = createCardEditor(card, async (patch) => {
    calls.push(patch);
    return { ...card, ...patch };
  });
  assert.equal(await editor.save(), null);
  assert.equal(editor.requestClose(), true);
  editor.change("note", " 我自己的理解 ");
  const saved = await editor.save();
  assert.equal(saved.user_note, "我自己的理解");
  assert.deepEqual(calls, [{ user_note: "我自己的理解" }]);
  assert.equal(editor.getSnapshot().dirty, false);
  assert.equal(editor.requestClose(), true);
});

test("保存失败后保留全部输入、显示错误，并能用同一份输入重试", async () => {
  let count = 0;
  const editor = createCardEditor(card, async (patch) => {
    if (++count === 1) throw new Error("服务暂时不可用，请重试。");
    return { ...card, ...patch };
  });
  editor.change("title", "我修改的标题");
  editor.change("note", "不能丢掉的笔记");
  assert.equal(await editor.save(), null);
  assert.deepEqual(editor.getSnapshot().values,
    { title: "我修改的标题", explanation: card.explanation, note: "不能丢掉的笔记" });
  assert.equal(editor.getSnapshot().error, "服务暂时不可用，请重试。");
  assert.equal(editor.getSnapshot().saving, false);
  assert.equal(editor.getSnapshot().dirty, true);
  assert.equal((await editor.save()).user_note, "不能丢掉的笔记");
  assert.equal(editor.getSnapshot().error, null);
});

test("两次保存紧接发生时只发一次；保存期间不关闭、不改输入或丢弃", async () => {
  const wait = pending();
  let calls = 0;
  const editor = createCardEditor(card, async (patch) => {
    calls += 1;
    await wait.promise;
    return { ...card, ...patch };
  });
  editor.change("note", "正在保存的内容");
  const saving = editor.save();
  assert.equal(editor.getSnapshot().saving, true);
  assert.equal(await editor.save(), null);
  assert.equal(editor.requestClose(), false);
  assert.equal(editor.discard(), false);
  editor.change("note", "迟到的输入");
  assert.equal(editor.getSnapshot().values.note, "正在保存的内容");
  assert.equal(calls, 1);
  wait.resolve();
  await saving;
  assert.equal(editor.getSnapshot().saving, false);
  assert.equal(editor.getSnapshot().values.note, "正在保存的内容");
});

test("关闭未保存内容先确认，继续编辑保留输入，明确放弃才丢弃", () => {
  const editor = createCardEditor(card, async () => { throw new Error("不该提交"); });
  editor.change("note", "待保存的内容");
  assert.equal(editor.requestClose(), false);
  assert.equal(editor.getSnapshot().confirmingDiscard, true);
  editor.keepEditing();
  assert.equal(editor.getSnapshot().confirmingDiscard, false);
  assert.equal(editor.getSnapshot().values.note, "待保存的内容");
  editor.requestClose();
  assert.equal(editor.discard(), true);
  assert.equal(editor.getSnapshot().values.note, "");
  assert.equal(editor.getSnapshot().dirty, false);
});

test("确认放弃时再次按关闭只回到编辑，不暗中丢弃草稿", () => {
  const editor = createCardEditor(card, async () => card);
  editor.change("note", "仍然保留");
  assert.equal(editor.requestClose(), false);
  assert.equal(editor.requestClose(), false);
  assert.equal(editor.getSnapshot().confirmingDiscard, false);
  assert.equal(editor.getSnapshot().values.note, "仍然保留");
});

test("浏览器强制关闭弹窗时仍保留草稿并重新弹出放弃确认", () => {
  const editor = createCardEditor(card, async () => card);
  editor.change("note", "连按 Esc 也不能丢");
  editor.showDiscardPrompt();
  assert.equal(editor.getSnapshot().confirmingDiscard, true);
  assert.equal(editor.getSnapshot().dirty, true);
  assert.equal(editor.getSnapshot().values.note, "连按 Esc 也不能丢");
  editor.keepEditing();
  assert.equal(editor.getSnapshot().values.note, "连按 Esc 也不能丢");
});

test("清空个人改写只重置该字段，不覆盖笔记或其他用户字段", async () => {
  const calls = [];
  const original = { ...card, user_title: "个人标题", user_note: "保留的笔记" };
  const editor = createCardEditor(original, async (patch) => {
    calls.push(patch); return { ...original, ...patch };
  });
  editor.change("title", "");
  await editor.save();
  assert.deepEqual(calls, [{ user_title: null }]);
  assert.equal(editor.getSnapshot().values.title, card.title);
  assert.equal(editor.getSnapshot().values.note, "保留的笔记");
});

test("超过长度限制先说明原因并保留输入，不发出必然失败的请求", async () => {
  let calls = 0;
  const editor = createCardEditor(card, async () => { calls += 1; return card; });
  editor.change("note", "字".repeat(20_001));
  assert.equal(await editor.save(), null);
  assert.match(editor.getSnapshot().error, /笔记最多 20000 字/);
  assert.equal(editor.getSnapshot().values.note.length, 20_001);
  assert.equal(calls, 0);
});

test("订阅和取消订阅不触发请求；保存后以服务端结果作为下一次编辑起点", async () => {
  const calls = [];
  let notifications = 0;
  const editor = createCardEditor(card, async (patch) => {
    calls.push(patch); return { ...card, ...patch };
  });
  const stop = editor.subscribe(() => { notifications += 1; });
  editor.change("note", "第一次");
  await editor.save();
  assert.ok(notifications > 0);
  stop();
  const before = notifications;
  editor.change("note", "第二次");
  editor.change("title", "新标题");
  await editor.save();
  assert.equal(notifications, before);
  assert.deepEqual(calls, [{ user_note: "第一次" }, { user_title: "新标题", user_note: "第二次" }]);
});
