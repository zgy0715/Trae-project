import assert from "node:assert/strict";
import { test } from "node:test";
import { beginModalSession } from "../src/lib/modal-session.ts";

function platform() {
  const actions = [];
  const previous = { isConnected: true, closest: () => null, focus: () => actions.push("trigger-focused") };
  const doc = { body: { style: { overflow: "auto" } }, activeElement: previous };
  const dialog = () => ({
    ownerDocument: doc, open: false,
    showModal() { this.open = true; actions.push("modal-opened"); },
    close() { this.open = false; actions.push("modal-closed"); },
    querySelector: () => ({ focus: () => actions.push("field-focused") }),
  });
  return { actions, previous, doc, dialog };
}

test("打开后聚焦输入并锁住页面，关闭后回到原按钮，重复清理不会破坏状态", () => {
  const p = platform();
  const close = beginModalSession(p.dialog());
  assert.equal(p.doc.body.style.overflow, "hidden");
  assert.deepEqual(p.actions, ["modal-opened", "field-focused"]);
  close();
  close();
  assert.equal(p.doc.body.style.overflow, "auto");
  assert.deepEqual(p.actions.slice(2), ["modal-closed", "trigger-focused"]);
});

test("一个弹窗关闭时，另一个仍然保持页面滚动锁", () => {
  const p = platform();
  const closeFirst = beginModalSession(p.dialog());
  const closeSecond = beginModalSession(p.dialog());
  closeFirst();
  assert.equal(p.doc.body.style.overflow, "hidden");
  closeSecond();
  assert.equal(p.doc.body.style.overflow, "auto");
});

test("原按钮已随切页移除时不再抢回焦点", () => {
  const p = platform();
  const close = beginModalSession(p.dialog());
  p.previous.isConnected = false;
  close();
  assert.equal(p.actions.includes("trigger-focused"), false);
});
