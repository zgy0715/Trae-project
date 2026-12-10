/**
 * B 站 WBI 签名（`x/player/wbi/v2` 需要）。
 *
 * 纯函数实现：从 nav 的 wbi_img 取两个 key，按固定表重排出 mixin key，
 * 再对排序后的查询串做 md5 得到 w_rid。不引入外部依赖。
 */

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
  36, 20, 34, 44, 52,
];

function keyFromUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.trim() === "") {
    return null;
  }
  const file = raw.split("/").pop() ?? "";
  const key = file.split(".")[0];
  return key || null;
}

export function mixinKey(
  imgUrl: string | null | undefined,
  subUrl: string | null | undefined,
): string | null {
  const imgKey = keyFromUrl(imgUrl);
  const subKey = keyFromUrl(subUrl);
  if (!imgKey || !subKey) {
    return null;
  }
  const raw = `${imgKey}${subKey}`;
  return MIXIN_KEY_ENC_TAB.map((index) => raw[index] ?? "")
    .join("")
    .slice(0, 32);
}

function filterValue(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, "");
}

/** 返回已签名、可直接拼到 URL 后面的查询串。 */
export function signWbiQuery(
  params: Record<string, string | number>,
  key: string,
  wts: number = Math.floor(Date.now() / 1000),
): string {
  const entries: [string, string][] = Object.entries({
    ...params,
    wts: String(wts),
  }).map(([name, value]) => [name, filterValue(String(value))]);
  entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const query = entries.map(([name, value]) => `${name}=${value}`).join("&");
  return `${query}&w_rid=${md5Hex(`${query}${key}`)}`;
}

/** MD5（返回小写十六进制）；WBI 只要求标准 MD5，不需要任何加密库。 */
export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLength = bytes.length * 8;
  const padded = new Uint8Array((((bytes.length + 8) >> 6) + 1) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bitLength >>> 0, true);
  view.setUint32(
    padded.length - 4,
    Math.floor(bitLength / 0x100000000) >>> 0,
    true,
  );

  const shifts = [
    7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21,
  ];
  const constants = Array.from({ length: 64 }, (_, index) =>
    Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0
  );
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < padded.length; offset += 64) {
    const block = Array.from({ length: 16 }, (_, index) =>
      view.getUint32(offset + index * 4, true)
    );
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (f + a + (constants[i] ?? 0) + (block[g] ?? 0)) >>> 0;
      a = d;
      d = c;
      c = b;
      const shift = shifts[(i >> 4) * 4 + (i % 4)] ?? 0;
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  return [a0, b0, c0, d0]
    .map((word) =>
      [0, 8, 16, 24]
        .map((shift) => ((word >>> shift) & 0xff).toString(16).padStart(2, "0"))
        .join("")
    )
    .join("");
}