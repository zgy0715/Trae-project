import assert from "node:assert/strict";
import { test } from "node:test";

import { splitCitationText } from "../src/lib/citation-text.ts";

test("正文里的多个引用编号被拆成可点击片段", () => {
  assert.deepEqual(splitCitationText("先看[1]，再看[12]。"), [
    { text: "先看", index: null },
    { text: "[1]", index: 1 },
    { text: "，再看", index: null },
    { text: "[12]", index: 12 },
    { text: "。", index: null },
  ]);
});

test("没有引用时保留完整正文，编号 0 不当作引用", () => {
  assert.deepEqual(splitCitationText("没有引用的回答"), [
    { text: "没有引用的回答", index: null },
  ]);
  assert.deepEqual(splitCitationText("[0] 不是有效引用"), [
    { text: "[0]", index: null },
    { text: " 不是有效引用", index: null },
  ]);
});

test("开头和结尾的引用不会丢字", () => {
  assert.deepEqual(splitCitationText("[1]全部来自字幕[2]"), [
    { text: "[1]", index: 1 },
    { text: "全部来自字幕", index: null },
    { text: "[2]", index: 2 },
  ]);
});