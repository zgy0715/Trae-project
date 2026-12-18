import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findVideoState: vi.fn(), reportProgress: vi.fn() }));
vi.mock("./extension-auth", async (original) => ({
  ...await original<typeof import("./extension-auth")>(),
  findVideoState: mocks.findVideoState,
  reportProgress: mocks.reportProgress,
}));

let auth: Record<string, string> | null;
let listener: (message: unknown, sender: unknown, reply: (data: unknown) => void) => boolean;
const account = (id: string) => ({ apiBaseUrl: "http://127.0.0.1:8000/api/v1", token: `token-${id}`, tokenId: id, clientName: id });

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  auth = account("alice");
  vi.stubGlobal("defineBackground", (setup: () => void) => setup());
  vi.stubGlobal("browser", {
    runtime: { id: "knowflow-test-extension", onMessage: { addListener: (callback: typeof listener) => { listener = callback; } } },
    storage: { local: {
      get: async (key: string) => ({ [key]: auth }),
      remove: async () => { auth = null; },
      set: async (values: Record<string, Record<string, string>>) => { auth = Object.values(values)[0] ?? null; },
    } },
  });
  mocks.findVideoState.mockImplementation(async (current) => ({ videoId: `video-${current.tokenId}` }));
  mocks.reportProgress.mockResolvedValue({ position_seconds: 10 });
  await import("../entrypoints/background");
});

afterEach(() => { vi.unstubAllGlobals(); });

function message(payload: object, sender: { id?: string } = { id: "knowflow-test-extension" }): Promise<Record<string, any>> {
  return new Promise((resolve) => listener({ requestId: "request", ...payload }, sender,
    (data) => resolve(data as Record<string, any>)));
}

it("忽略不是本扩展发来的消息", async () => {
  const handled = await new Promise<boolean>((resolve) => {
    const accepted = listener({ type: "GET_AUTH_STATUS" }, { id: "other-extension" }, () => {});
    resolve(accepted);
  });
  expect(handled).toBe(false);
});

it("同一视频切换账号后，上报使用各自的视频 ID", async () => {
  await message({ type: "REPORT_PROGRESS", videoKey: "bilibili:BV1GJ411x7h7:1", positionSeconds: 10 });
  auth = account("bob");
  await message({ type: "REPORT_PROGRESS", videoKey: "bilibili:BV1GJ411x7h7:1", positionSeconds: 10 });
  expect(mocks.reportProgress.mock.calls.map((args) => args[1])).toEqual(["video-alice", "video-bob"]);
});

it("读取分析遇到撤销令牌后，配对状态立即变为未连接", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    error: { code: "TOKEN_REVOKED", message: "扩展令牌已失效" },
  }), { status: 401 })));
  const result = await message({ type: "GET_LEARNING", videoId: "video-alice" });
  expect(result.ok).toBe(false);
  expect((await message({ type: "GET_AUTH_STATUS" })).data).toEqual({ connected: false });
});

it("旧请求迟到的 401 不能清除新配对的账号", async () => {
  let finish: (value: Response) => void = () => {};
  const request = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
  vi.stubGlobal("fetch", request);
  const pending = message({ type: "GET_LEARNING", videoId: "video-alice" });
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  auth = account("bob");
  finish(new Response(JSON.stringify({ error: { code: "TOKEN_REVOKED" } }), { status: 401 }));
  await pending;
  expect((await message({ type: "GET_AUTH_STATUS" })).data.tokenId).toBe("bob");
});
