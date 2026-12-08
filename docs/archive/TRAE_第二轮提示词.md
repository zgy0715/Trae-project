# TRAE 第二轮开发提示词：字幕解析与播放器 Seek 最小闭环

> 本文件为审查后的修订版，替代此前版本。Trae 提出的 6 类歧义已全部转为强制实现与验收规则；不要继续按旧版开工。

你负责在现有 KnowFlow 仓库中直接编码。不要重做产品、不要重写第一轮已经通过的身份识别模块，不要只写方案或伪代码。

- 项目根目录：`C:\Users\zgy07\Desktop\Trae`
- 当前分工：你负责主体编码和命令行测试；真实 Chrome/B 站浏览器验收由外部单独执行。
- 本轮目标：完成 **TV-03 字幕证据解析 + TV-04 HTML5 seek 的可运行最小闭环**。
- 本轮只做扩展本地能力，不接账号、不上传服务器、不调用模型、不做知识库业务页面。

## 一、先读并遵守当前事实

开始修改前，先读：

1. `AGENTS.md`、`README.md`
2. `docs/02_MVP范围与验收标准.md`
3. `docs/04_系统架构与数据流.md`
4. `docs/07_前端页面与交互设计.md` 的字幕与 seek 部分
5. `docs/08_AI流水线与证据设计.md` 第 1～3 节
6. `docs/10_测试与质量评估.md` 第 4、6 节
7. `docs/14_技术验证记录.md`
8. 第一轮现有实现：
   - `packages/contracts/src/index.ts`
   - `apps/extension/adapters/bilibili.ts`
   - `apps/extension/adapters/bilibili-dom.ts`
   - `apps/extension/lib/video-context-session.ts`
   - `apps/extension/components/KnowFlowPanel.tsx`
   - `apps/extension/entrypoints/content.tsx`

第一轮已经由外部独立验收，不要倒退：

- 扩展自动化测试 30/30，后端 2/2，typecheck/build 通过。
- Chrome 无痕窗口中扩展和 Background 已真实运行。
- 5 个单 P、3 个真实分 P、2 次站内连续切换已通过。
- P2 → P3 会更新 video_key 和 generation；跨 BV 切换会同时更新标题、BV、video_key。
- TV-01、TV-02 当前记录为“通过”。**不得把这些记录改回未执行或部分通过。**
- CID 仍未实现；当前只使用 BV + 规范化 p，不得声称支持 CID。

## 二、先修正全部过期阶段文案

第一轮真实页面验证完成后，阶段 1 文案已经过期。先全局检索“阶段 1”“skeleton”“尚未验证”“尚未实现”，逐项判断是否过期；服务端仍只有健康检查的事实可以保留，但全局能力描述必须准确。

至少处理以下位置：

1. `KnowFlowPanel.tsx` 底部旧提示。
2. `apps/web/src/App.tsx` 顶部阶段说明、底部提示、`BUILT_ITEMS`、`NEXT_ITEMS` 和“本轮已建立/尚未实现”卡片。
3. `apps/extension/wxt.config.ts` 的 manifest description 与权限注释。
4. `apps/extension/entrypoints/background.ts` 的 `PHASE` 和阶段 1 注释；本轮仍然只保留最小消息能力，不借机接 API/令牌。
5. `README.md` 的“本地启动（阶段 1 实测）”标题、当前状态和扩展能力说明。
6. 共享契约或其他源码中仍写着“本阶段只包含视频身份”的过期注释。

插件底部统一使用不超前声明的文案：

> BV、分 P 与 SPA 身份已通过真实 B 站样本验证；CID 获取尚未实现。本轮仅做本地字幕与 seek 验证，不上传字幕、不提交 AI 分析。

不要在功能尚未接通时先写“当前字幕与 seek 能力已支持”。等实现和自动化测试完成，Web 的“已建立/尚未实现”卡片才能据实移动条目；字幕上传与本地 seek 验证也不能被写成“页面可见字幕”“完整学习面板”或“AI 分析已实现”。

Web 顶部阶段说明可以改为“阶段 2：字幕证据与播放器 seek 验证”，业务功能尚未实现的提示继续保留。

## 三、实现 SRT/VTT 本地解析与质量报告

建议在 `apps/extension/lib/subtitles/` 下实现，保持解析器与 DOM/React 解耦，便于 Vitest 完整测试。确实需要共享的类型可加入 `packages/contracts`，不要预造后续数据库 DTO。

### 3.1 输入与解码

- 支持用户本地选择的 `.srt`、`.vtt` 文件。
- 使用 `File.arrayBuffer()` 和严格 `TextDecoder`，不要把 `File.text()` 的替换字符当作可靠解码。
- 支持 UTF-8、UTF-8 BOM；根据 BOM 支持 UTF-16LE/BE。
- 支持 CRLF/LF 换行。
- 无法可靠解码、出现乱码替换或文件类型与内容明显不符时，返回结构化失败；不得继续生成片段。
- 不上传文件，不读取文件路径之外的任何内容，不新增网络权限。
- 采用**单轨草稿替换语义**：每次选择新文件都立即使上一份草稿及其待执行证据 seek 失效、清空旧可见列表并进入新请求；新文件成功后只安装这一轨，失败则保持无可用草稿并显示结构化错误，不恢复旧轨、不追加合并。
- 去重只在“当前页面会话内存 + 当前 generation/pageVideoKey”内生效。本轮没有 `storage` 权限，重载或重开浏览器后去重记录消失；不得宣称持久幂等、跨视频去重或服务端幂等。
- 清空旧可见草稿时，可以只保留上一份已接受轨道的 trackHash 作为同内容比较值，不保留旧片段的可操作列表；相同内容提示之后仍由本次解析轨单轨替换。
- 本地保护上限固定为初始验证常量：
  - `MAX_SUBTITLE_FILE_BYTES = 5 * 1024 * 1024`，超过 5 MiB 在读取/解析前返回 `SUBTITLE_FILE_TOO_LARGE`。
  - `MAX_SUBTITLE_BLOCKS = 20_000`，候选块超过 20,000 返回 `SUBTITLE_TOO_MANY_BLOCKS`，不继续构造超大数组。
  - 这两个值是防卡死的工程上限，不是“最优字幕规模”；错误必须结构化、UI 可读。

### 3.2 SRT/VTT 规则

- SRT：支持逗号毫秒、多行正文和合法变体。允许序号缺失、重复、非连续，允许多余空行；数字序号只用于帮助识别块，不作为排序、身份或有效性依据。不能把这些合法变体误判为 `unusable`。
- VTT：支持 `WEBVTT` 头、可选 cue ID、点号毫秒、`mm:ss.mmm` 与 `hh:mm:ss.mmm`，以及结束时间后的合法 cue settings。
- 忽略 VTT 的 `NOTE`、`STYLE`、`REGION` 等非对白块，保留真实 cue 时间。
- 保留毫秒换算后的浮点秒，不得取整，不得按字数或平均语速推测时间。
- **始终按 cue 在文件中的出现顺序处理，不按时间重排。** 隔离非法块后，有效片段的 `segmentIndex` 从 0 开始连续编号；诊断中另保留 `sourceBlockIndex`/原始块位置，避免丢失错误定位。
- 每个有效片段至少包含：
  - 当前草稿内稳定的 `segmentId`
  - 从 0 开始、连续分配的 `segmentIndex`
  - `startSeconds`、`endSeconds`
  - 原 cue 文本 `rawText`
  - 检索/质量检查用 `normalizedText`
- 原文和规范化文本分开。React 一律按文本渲染，禁止 `dangerouslySetInnerHTML` 和 `innerHTML`。
- VTT 标签与实体的确定规则：
  - `rawText`：只去掉 cue ID、时间行和块分隔符，正文多行用 `\n` 连接；`<v Alice>`、`<c.foo>`、`<i>` 等标签和 `&amp;` 等实体按原字符保留，供追踪与安全转义展示。
  - `normalizedText`：去掉 VTT 的起止标签、时间戳标签及其标签属性，但保留标签内正文；`<i>重点</i>` → `重点`，`<v Alice>你好</v>` → `你好`。说话人名本轮不伪装成字幕正文，仍可从 rawText 追溯。
  - 将 `&amp;`、`&lt;`、`&gt;`、`&quot;`、`&nbsp;` 及十进制/十六进制数字实体**解码一次**；例如 rawText 中 `&amp;` 在 normalizedText 中为 `&`，`&amp;lt;` 只能解为 `&lt;`，不能二次解码成 `<`。
  - 统一 NBSP/换行/连续空白为单个普通空格并 trim；不得执行标签、脚本或事件属性，不得用 DOM HTML 注入完成清洗。
  - 上述标签/实体解码只用于 VTT；SRT 不解释 HTML 标签或实体，只统一空白。等价 SRT/VTT 语义哈希夹具应让 VTT 使用对应标签/实体、SRT 使用解码后的纯文本。
- `trackHash` 是**规范化语义内容哈希，不是原始文件字节哈希**。固定算法如下，不得各测试自行解释：

  ```ts
  const canonical = JSON.stringify(
    validSegmentsInFileOrder.map((segment) => [
      segment.startSeconds,
      segment.endSeconds,
      segment.normalizedText,
    ]),
  );
  const trackHash = sha256Utf8(canonical); // 小写十六进制
  ```

  - 输入为按文件顺序排列、隔离非法时间块后的有效 cue；不包含 BOM、原始换行、文件名、格式、cue ID、VTT header、NOTE/STYLE/REGION、rawText 或 sourceType。
  - 时间必须以解析后的 JSON number 进入序列化，因此 `.5` 与 `.500` 等价；不得对原始时间字符串哈希。
  - 因而同一内容仅 BOM、CRLF/LF、合法标签/实体或 SRT/VTT 格式不同，应得到相同 trackHash；时间、顺序或规范化正文真正变化时必须得到不同 hash。
  - 可用 `local:${trackHash}:${segmentIndex}` 作为草稿片段 ID，明确它不是数据库 UUID。
- `sourceType` 只能如实使用 `uploaded_srt` / `uploaded_vtt`，本轮不得伪造 `page_visible`。语义 hash 相同不代表可以篡改来源；重复内容仍按单轨替换，安装本次实际文件的轨道与真实 sourceType，只提示“检测到相同内容，未追加片段”，不得重复累积。

### 3.3 质量状态

输出 `usable | warning | unusable` 以及机器可读问题列表和统计信息，至少包括：

- 总块数、语法/时间有效 cue 数、可进入草稿的片段数、被隔离的非法片段数。
- 重复文本数、重叠数、极短片段数、无有效信息 cue 数。
- `informativeCharCount`、`informativeCueRatio`、最早开始时间、最晚结束时间。
- `trackHash`、`sourceType`。

**TV-03 初始阈值先固定如下，集中放在一个导出常量对象中，代码、测试和文档使用同一份定义：**

```ts
export const SUBTITLE_QUALITY_LIMITS = {
  shortCueSeconds: 0.4,
  minTotalInformativeChars: 20,
  minInformativeCueRatio: 0.2,
  warnInformativeCueRatio: 0.6,
  timeEpsilonSeconds: 0.001,
} as const;
```

术语与边界定义：

- “有效信息字符”是 normalizedText 中 Unicode `\p{L}` 或 `\p{N}`；标点、空白、音乐符号不算有效信息字符。
- “有效信息 cue”是至少包含一个有效信息字符的 cue。只有 `♪ ♫ ♬ ♩ ♭ ♯ 𝄞`、其他标点/符号，或去掉 `[Music]`、`[音乐]`、`（音乐）` 等标记后没有字母/数字的 cue，均计为无有效信息 cue。
- `informativeCueRatio = informativeCueCount / syntacticallyValidCueCount`；分母为 0 时整轨 unusable。
- `0 < duration < 0.4s` 是极短片段；恰好 0.4s 不属于极短。
- 相邻文件顺序 cue 满足 `next.startSeconds < previous.endSeconds - 0.001s` 记重叠；不为了消除重叠而改时间或排序。
- 相邻 normalizedText 完全相同记重复；hash/去重与质量统计不得互相替代。
- 判定顺序固定为：先判 `unusable`，再判 `warning`，最后才是 `usable`，避免一个条件同时落入多档。
- `unusable`：语法/时间有效 cue 数为 0；或 `informativeCharCount < 20`；或 `informativeCueRatio < 0.2`。恰好 20 字、恰好 0.2 不触发“低于”条件。
- `warning`：存在被隔离段、重叠、相邻重复、极短片段，或 `0.2 <= informativeCueRatio < 0.6`；其余为 `usable`。恰好 0.6 不触发该比例警告。
- 空文件、纯序号、全部非法时间、纯音乐/无意义内容最终会落入 unusable；非法编码、超限文件可以直接结构化失败，不必伪装成一条空字幕质量报告。
- 结束早于开始、开始/结束为负、无法解析时间、零时长异常段：隔离对应块并给诊断；有剩余有效 cue 则 warning，没有则 unusable。绝不能“修正”成虚构时间。
- `unusable` 可以保留解析诊断供用户查看，但不能显示“可分析”，也不能提供证据 seek 列表。
- 同内容重复上传：只在当前页面会话内按上述 trackHash 提示“检测到相同内容，未追加片段”；仍只有本次这一条单轨草稿，不伪称持久幂等。
- 这些阈值只是 TV-03 可复现的初始工程值，不宣称最优；SUB-01～SUB-10 的正文长度要足以隔离被测变量，不要让标准 SRT 因夹具只有两三个字而意外 unusable。

## 四、实现带身份守卫的 HTML5 seek

建议新增独立的 `player-seek` 模块，UI 只调用这一层，不要在按钮事件里散落 DOM 操作。

### 4.1 正确行为

- 在当前 B 站视频页查找实际 `HTMLVideoElement`，保存本次操作的元素引用。
- 区分播放器未找到、元数据未加载、可 seek、播放器被替换。
- 输入必须是有限非负数；若 duration 是有限正数，超出有效范围要拒绝并说明。
- `duration` 为 `NaN` 或 `Infinity` 时表示上界未知，不能当成 0、不能虚构上界，也不能仅因此报“超范围”。元数据未就绪时等待有界加载或返回未就绪；已可 seek 时允许有限目标并以真实回读判断结果。
- 设置 `currentTime` 后等待 `seeked` 或有界轮询/超时，再读取真实 `currentTime`。不能只靠事件名，必须核对完成状态和实际时间。
- **目标等于当前时间时可能不触发 `seeked`**：若元素未处于 seeking，使用有界稳定状态检查/下一帧回读完成，不得死等事件；最终仍按同一误差标准判定。
- await 前后都检查保存的元素仍 `isConnected`，且当前 DOM 查询仍指向同一个播放器；若点击后播放器被替换，返回 `PLAYER_REPLACED`、success=false，不得对脱离文档的旧元素报成功。
- 不自动播放，不调用 `play()`，不改变用户原有暂停状态，不伪造“已跳转”。
- 失败时仍展示目标时间和原字幕，不把它当作成功。

返回结构化结果，**把“浏览器完成 seek”和“误差达标”分开**，至少包含：

```ts
interface LocalSeekResult {
  requestId: number;
  generation: number;
  pageVideoKey: string;
  targetSeconds: number;
  completed: boolean;       // 本次 seek 是否完成并稳定回读，不代表误差达标
  actualSeconds: number | null;
  errorSeconds: number | null;
  withinTolerance: boolean; // errorSeconds !== null && errorSeconds <= 1.5
  identityMatched: boolean;
  requestCurrent: boolean;  // generation/pageVideoKey 匹配之外，requestId 也仍是该类最新
  success: boolean;
  reason: string | null;    // 如 TIMEOUT / PLAYER_REPLACED / VIDEO_CONTEXT_MISMATCH / STALE_REQUEST
}
```

唯一成功定义写死为：

```text
success = requestCurrent
       && identityMatched
       && completed
       && actualSeconds 为有限数
       && errorSeconds 为有限数
       && errorSeconds <= 1.5
       && withinTolerance
```

因此“completed=true、误差 3 秒”必须 `withinTolerance=false、success=false`，UI 显示“已执行但落点偏差过大”，不能记为验收通过。`errorSeconds = abs(actualSeconds - targetSeconds)`；没有可靠回读时 actual/error 均为 null。超时、身份失效、过期 requestId、播放器替换均不能 success；旧请求即使曾经物理落点准确，也只能标为 stale，不得由 UI 接收为成功。

### 4.2 防止跨视频/分 P 串数据

每次解析字幕或执行 seek 都必须捕获当前 `generation + pageVideoKey`，并增加**同页异步竞态守卫**。只防跨视频不够：同页 A→B 两次选文件、连续两次 seek 也必须 last-request-wins。

统一令牌结构：

```ts
{ kind: "subtitleParse" | "seek", requestId: number, generation: number, pageVideoKey: string }
```

1. 解析与 seek 使用**各自独立、单调递增的 requestId**；每次新用户请求立即递增。提交结果前同时检查 kind、requestId 是否仍为该类最新、generation 和 pageVideoKey 是否仍匹配。
2. 选择新文件、身份改变、组件卸载时立即使旧解析失效；不能等旧 Promise 返回后再判断要不要清空。A 先选、B 后选时，无论 A 多晚完成都不能覆盖 B 的 loading/成功/失败状态。
3. 文件解析完成后若请求已过期或页面已切换，静默丢弃旧结果，不写入新视频、不覆盖新请求反馈。
4. 点击字幕/任意秒数跳转按钮时再次核对当前身份；await seek 后再次核对。旧页面或旧请求的延迟结果不得显示为新操作成功。
5. BV 或 p 改变时，清空当前字幕草稿、质量报告、文件选择状态、pending seek 和旧反馈，并使两类旧 requestId 全部失效。
6. 旧片段不能在新 BV/分 P 上跳转，返回 `VIDEO_CONTEXT_MISMATCH` 或现有等价结构化原因。
7. 连续 seek 不只保护 UI：**播放器最终位置也必须以最后一次有效请求为准**。请串行化实际 DOM seek（旧操作完成后才执行最新操作，执行前丢弃已过期的排队项），或实现经过测试的等价机制；不能出现“只忽略旧 Promise 提示，但旧 currentTime 写入最后生效”的假 last-request-wins。
8. 复用第一轮 `VideoContextSession` 的 generation/token 机制；可以扩展会话控制器或组合独立控制器，但保留已有测试并补新测试，不要绕开它另写一套失控状态。

## 五、做一个小而清楚的本地验证面板

把插件标题改为“阶段 2 · 字幕与 Seek 验证”。保留第一轮标题、BV、分 P、video_key、播放器、Background、generation 信息。

新增一个折叠分区“本地字幕验证”：

- 文件选择按钮：上传 SRT/VTT。
- 解析中、解析失败、空状态、可用、警告、不可用状态。
- 显示来源、质量、有效片段数、问题数、trackHash 的短形式。
- 有效片段以可滚动列表展示，至少能访问全部片段；不要只渲染前 20 条而让其余无法验证。
- 每行显示 `mm:ss.mmm` 或 `HH:mm:ss.mmm`、原字幕和“回到视频”按钮。
- 另加一个明确标注为“TV-04 验证”的秒数输入框和“跳转”按钮，便于执行任意 20 个目标点。
- 展示目标时间、实际时间、误差和失败原因。
- 面板不能遮挡播放器主体；使用现有 Shadow DOM 和浅色风格，不做 3D、不堆视觉特效。
- 明确写“本地验证，不会上传字幕或提交 AI 分析”。

不需要做最终产品学习卡片，不需要美化成完整学习中心。

## 六、必须补齐的自动化测试

### 6.1 字幕夹具

在 `apps/extension/test-fixtures/subtitles/`（或现有测试约定下的等价目录）建立 SUB-01～SUB-10，对齐 `docs/10_测试与质量评估.md`：

- SUB-01 标准 SRT，以及缺失/重复/非连续序号、多余空行的合法变体；验证文件顺序与连续 segmentIndex。
- SUB-02 标准 VTT（header、cue ID、NOTE/STYLE、cue settings）。
- SUB-03 UTF-8 BOM / CRLF 与 LF；验证解析结果一致且规范化 trackHash 相同。
- SUB-04 非法编码或无法可靠解码。
- SUB-05 空文件 / 纯序号。
- SUB-06 负时间、结束早于开始、非法时间；验证非法块隔离、sourceBlockIndex 诊断和有效块连续编号。
- SUB-07 短重叠 / 重复文本，以及 0.4 秒极短边界。
- SUB-08 大量音乐符号 / 有效文本过少，覆盖 20 字、0.2、0.6 三个质量边界。
- SUB-09 同内容重复上传：同页只替换不追加；BOM/换行差异及等价 SRT/VTT 的语义 hash 相同，时间/正文/顺序变化时 hash 不同；不得声称重载后仍持久去重。
- SUB-10 来源保真与文本规范化：上传 SRT/VTT 分别得到真实 sourceType；`<v>`、`<c>`、`<i>`、`&amp;`、数字实体在 rawText/normalizedText 中严格按上述规则处理，`page_visible` 只保留类型，不伪造实现。
- 另测 5 MiB、20,000 块上限：恰好达到上限允许继续，超过 1 字节/1 个候选块必须结构化拒绝；并验证选择新文件始终整轨替换、失败无可用草稿、绝不合并。

测试要验证真实数值、文本、顺序、hash、质量状态及非法段处理，不要只写“函数不报错”。

### 6.2 seek 与状态机测试

用 fake player/fake timers 覆盖：

- 正常 seek 返回目标、实际、误差及分离的完成/达标状态。
- 播放器未找到、未加载、非法秒数、超范围、超时。
- 点击后页面切换，旧结果失效。
- 文件解析完成前切换 BV/p，旧字幕后到但被丢弃。
- 构造 controlled async mock，验证同页文件 A→B：B 先完成、A 后完成，最终只能显示 B；B 失败、A 后成功也不能把失败覆盖成 A 成功。
- 同一视频重复观测不重置字幕；BV/p 改变一定清空，选择新文件只替换不合并。
- 错误分 P 被阻止，不改变新播放器时间。
- seek 不主动调用 `play()`，不自动播放。
- 成功误差 ≤1.5 秒，`completed`、`withinTolerance`、`success` 三者分别可断言；用“completed 但误差 3 秒”的 mock 验证不会误报成功。
- 补边界测试：目标等于当前时间不触发 `seeked`；duration 为 NaN/Infinity；点击后播放器被替换；元素断开；元数据等待超时。
- 连续两次 seek：旧结果不能覆盖新提示，且最终真实 `currentTime` 属于最后一次有效请求；身份切换后排队的旧 seek 不得再写 DOM。
- 任意秒数跳转与字幕证据跳转使用同一套身份守卫和 latest-request-wins 机制，不要做出两套不一致逻辑。

保留第一轮 30 项测试，新增测试不能靠删除旧用例获得通过。

## 七、文档记录要求

1. 更新 `README.md` 的当前阶段和第二轮启动/测试命令。
2. 更新 `docs/14_技术验证记录.md`：
   - 保留 TV-01、TV-02 的通过结论和全部真实样本/截图证据。
   - TV-03 可记录自动化实际结果；若真实文件选择与浏览器路径未由外部验收，只能写“部分通过”。
   - TV-04 在你只完成自动化时仍写“部分通过”或“未执行真实 20 点”，**禁止自行写完整通过**。
   - TV-05 保持未执行，不把它偷换成上传字幕已支持。
3. 同步更新 `docs/08_AI流水线与证据设计.md` 的原文/规范化文本、trackHash、质量阈值，以及 `docs/10_测试与质量评估.md` 的 SUB/TV 边界，使其与本提示词和最终代码一致；不得让文档继续写“阈值待定”而代码里散落另一套数值。
4. 在 `docs/15_决策与变更日志.md` 添加一条简短记录：第二轮仅做本地字幕与 seek Spike，不接后端、不调用 AI；同时记录同页 requestId、规范化哈希、单轨内存替换和 seek 完成/达标分离这四项验收约束。
5. 不修改冻结的产品范围，不新增 CID 已支持的表述。

## 八、明确不做

- 不做页面可见字幕抓取（TV-05 另行验证）。
- 不做 CID 获取，不研究反爬、音轨抓取、Cookie 提取或登录绕过。
- 不做账号、配对、上传 API、数据库表、Worker、任务恢复。
- 不做 AI 导学、章节、卡片、问答、知识库、图谱、手机页面。
- 不做其他视频平台，不做浏览器发布，不新增 `<all_urls>`、`tabs`、`cookies`、`scripting` 等权限。
- 不启动或控制 Chrome；真实浏览器验证由外部执行。

## 九、完成后必须实际运行

在项目根目录执行并保留真实输出：

```powershell
pnpm test
pnpm typecheck
pnpm build
uv run --project server pytest
```

另外检查：

- 新构建的 `apps/extension/.output/chrome-mv3/manifest.json` 权限没有扩大。
- 新字幕夹具和测试已包含在交付中，但没有私人字幕、Cookie、账号信息或真实用户数据。
- Web 与扩展均能构建，不因新增类型破坏第一轮功能。

## 十、最终回复格式

最后只按事实汇报：

1. 修改文件清单。
2. 字幕规则、规范化 trackHash 输入、资源上限、初始质量阈值及理由。
3. 解析/seek 的同页 requestId 与跨视频 generation 守卫；说明连续 seek 如何保证最终物理位置属于最后一次有效请求，以及 completed/withinTolerance/success 的区别。
4. SUB-01～SUB-10 和 seek 自动化覆盖表。
5. 每条测试/构建命令的真实结果；失败就保留失败，不要改成成功。
6. manifest 权限前后对比。
7. 仍需外部执行的浏览器验收步骤，至少包括：
   - 真实 SRT 与 VTT 文件选择。
   - 一个单 P、一个分 P 共 20 个任意目标点的目标/实际/误差表。
   - P2 → P3 与视频 A → B 后，旧字幕和旧 seek 是否被清空/丢弃。
   - 同页快速选择文件 A→B，以及连续两次 seek，验证最后请求覆盖与播放器最终落点。
   - 至少一个“已执行但误差 >1.5 秒”的结果，确认 UI 不会把它显示为成功。
8. 不得宣称 TV-04 完整通过，不得宣称已经实现 AI 分析或页面可见字幕。
