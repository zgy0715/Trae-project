import assert from "node:assert/strict";
import { test } from "node:test";
import { searchKeyAction } from "../src/lib/search-navigation.ts";

test("中文输入法确认候选字或取消组词时，不打开结果也不关闭搜索", () => {
  for (const key of ["Enter", "Escape", "ArrowDown", "ArrowUp"]) {
    assert.deepEqual(searchKeyAction({ key, isComposing: true }, 4, 1, true), { type: "none" });
    assert.deepEqual(searchKeyAction({ key, keyCode: 229 }, 4, 1, true), { type: "none" });
  }
});

test("加载期间或没有命中时，Enter 和方向键不能操作旧结果", () => {
  for (const key of ["Enter", "ArrowDown", "ArrowUp"]) {
    assert.deepEqual(searchKeyAction({ key }, 4, 1, false), { type: "none" });
    assert.deepEqual(searchKeyAction({ key }, 0, -1, true), { type: "none" });
  }
  assert.deepEqual(searchKeyAction({ key: "Escape" }, 4, 1, false), { type: "close" });
});

test("方向键从第一条或最后一条开始并在当前页循环，不越界", () => {
  assert.deepEqual(searchKeyAction({ key: "ArrowDown" }, 3, -1, true), { type: "select", index: 0 });
  assert.deepEqual(searchKeyAction({ key: "ArrowUp" }, 3, -1, true), { type: "select", index: 2 });
  assert.deepEqual(searchKeyAction({ key: "ArrowDown" }, 3, 2, true), { type: "select", index: 0 });
  assert.deepEqual(searchKeyAction({ key: "ArrowUp" }, 3, 0, true), { type: "select", index: 2 });
});

test("Enter 打开选中的命中；新查询没有选择时使用第一条", () => {
  assert.deepEqual(searchKeyAction({ key: "Enter" }, 3, 2, true), { type: "open", index: 2 });
  assert.deepEqual(searchKeyAction({ key: "Enter" }, 3, -1, true), { type: "open", index: 0 });
  assert.deepEqual(searchKeyAction({ key: "Enter" }, 3, 99, true), { type: "open", index: 0 });
});

test("组合快捷键和普通文字仍交由输入框处理，不误打开结果", () => {
  for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
    assert.deepEqual(searchKeyAction({ key: "Enter", [modifier]: true }, 3, 1, true), { type: "none" });
  }
  assert.deepEqual(searchKeyAction({ key: "a" }, 3, 1, true), { type: "none" });
});
