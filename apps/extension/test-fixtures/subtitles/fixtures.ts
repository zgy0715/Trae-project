/**
 * TV-03 字幕夹具。所有内容均为自写示例，不含真实用户字幕。
 * SUB-01～SUB-10 的文本/字节版本集中在这里，避免测试依赖外部文件路径。
 */

const encoder = new TextEncoder();

function encodeUtf16(text: string, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = littleEndian ? 0xff : 0xfe;
  bytes[1] = littleEndian ? 0xfe : 0xff;
  for (let index = 0; index < text.length; index += 1) {
    const codeUnit = text.charCodeAt(index);
    const offset = 2 + index * 2;
    bytes[offset] = littleEndian ? codeUnit & 0xff : (codeUnit >> 8) & 0xff;
    bytes[offset + 1] = littleEndian ? (codeUnit >> 8) & 0xff : codeUnit & 0xff;
  }
  return bytes;
}

export const SUB_01_STANDARD_SRT = `1
00:00:01,000 --> 00:00:04,500
今天介绍网络拥塞控制的基本概念。

2
00:00:05,000 --> 00:00:09,000
拥塞控制需要避免发送方压垮网络链路。

3
00:00:10,000 --> 00:00:14,000
常见方法包括慢启动和拥塞避免算法。
`;

export const SUB_01_VARIANT_SRT = `00:00:01,000 --> 00:00:04,000
第一段字幕没有序号但仍然应当被解析。

7
00:00:05,000 --> 00:00:08,000
第二段字幕使用重复的序号七。

7
00:00:09,000 --> 00:00:12,000
第三段字幕的序号依然重复。



012
00:00:13,000 --> 00:00:17,000
第四段字幕使用非连续的三位序号。
`;

export const SUB_02_STANDARD_VTT = `WEBVTT
Kind: captions
Language: zh-CN

NOTE 这是一段不会进入对白的注释

STYLE
::cue { color: #ffffff; }

REGION
id:bottom
width:40%

cue-1
00:00:01.000 --> 00:00:04.500 align:start position:10%
今天介绍网络拥塞控制的基本概念。

00:05.000 --> 00:09.000
<v Alice>拥塞控制需要避免发送方压垮网络链路。</v>

3
00:00:10.000 --> 00:00:14.000
<i>常见方法</i>包括慢启动和<c.yellow>拥塞避免</c>算法。
`;

export const SUB_03_LF_BYTES = encoder.encode(SUB_01_STANDARD_SRT);
export const SUB_03_BOM_CRLF_BYTES = encoder.encode(
  `\uFEFF${SUB_01_STANDARD_SRT.replace(/\n/g, "\r\n")}`,
);
export const SUB_03_UTF16LE_BYTES = encodeUtf16(SUB_01_STANDARD_SRT, true);
export const SUB_03_UTF16BE_BYTES = encodeUtf16(SUB_01_STANDARD_SRT, false);

export const SUB_04_INVALID_UTF8_BYTES = new Uint8Array([
  0x57, 0x45, 0x42, 0x56, 0x54, 0x54, 0x0a, 0x0a, 0xc3, 0x28, 0x0a,
]);

export const SUB_05_EMPTY_TEXT = "";
export const SUB_05_INDEX_ONLY_SRT = `1
2
3
`;

export const SUB_06_INVALID_TIME_SRT = `1
00:00:05,000 --> 00:00:02,000
结束时间早于开始时间，这一段必须被隔离。

2
-00:00:01,000 --> 00:00:03,000
负时间无法解析，这一段必须被隔离。

3
00:00:bad --> 00:00:04,000
非法时间格式，这一段必须被隔离。

4
00:00:08,000 --> 00:00:08,000
零时长片段，这一段必须被隔离。

5
00:00:10,000 --> 00:00:13,000
第一段有效字幕用于验证隔离后的连续编号。

6
00:00:14,000 --> 00:00:18,000
第二段有效字幕继续补足有效信息字符数量。
`;

export const SUB_07_OVERLAP_DUPLICATE_SRT = `1
00:00:01,000 --> 00:00:05,000
第一段字幕内容用于测试重叠边界。

2
00:00:04,500 --> 00:00:06,000
第二段字幕内容与上一段发生短重叠。

3
00:00:06,000 --> 00:00:06,400
重复出现的相邻字幕文本内容。

4
00:00:06,500 --> 00:00:06,800
重复出现的相邻字幕文本内容。

5
00:00:07,000 --> 00:00:10,000
第五段有效字幕内容用于补足信息字符数量。
`;

export const SUB_08_MUSIC_SRT = `1
00:00:01,000 --> 00:00:03,000
♪ ♫ ♬ ♩ ♭ ♯ 𝄞

2
00:00:03,000 --> 00:00:05,000
[Music]

3
00:00:05,000 --> 00:00:07,000
（音乐）

4
00:00:07,000 --> 00:00:09,000
♪♪♪

5
00:00:09,000 --> 00:00:12,000
这是唯一有效的一句
`;

export const SUB_09_SEMANTIC_SRT = `1
00:00:01,000 --> 00:00:04,000
Tom & Jerry 学习网络拥塞控制。

2
00:00:05,000 --> 00:00:08,500
慢启动与拥塞避免是常见方法。
`;

export const SUB_09_SEMANTIC_VTT = `WEBVTT

00:00:01.000 --> 00:00:04.000
<v Alice>Tom &amp; Jerry 学习网络拥塞控制。</v>

00:05.000 --> 00:08.500
慢启动与<c.yellow>拥塞避免</c>是常见方法。
`;

export const SUB_10_ENTITIES_VTT = `WEBVTT

00:00:01.000 --> 00:00:05.000
<v Alice>Tom &amp; Jerry &lt; 3 &quot;网络&quot; &#65;&#x42; &amp;lt;</v>
`;

export const SUB_10_PLAIN_SRT = `1
00:00:01,000 --> 00:00:05,000
Tom &amp; Jerry &lt; 3 &quot;网络&quot; &#65;&#x42; &amp;lt;
`;

export { encoder };
