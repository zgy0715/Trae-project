export interface WebUser {
  id: string;
  username: string;
  created_at: string;
}

export interface ExtensionTokenInfo {
  token_id: string;
  client_name: string;
  extension_version: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface PairingCode {
  code: string;
  expires_at: string;
}

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const item = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : null;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T | undefined> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (method !== "GET" && method !== "HEAD") {
    const csrf = readCookie("knowflow_csrf");
    if (csrf) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  const response = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: "same-origin",
  });
  if (response.status === 204) {
    if (!response.ok) {
      throw new ApiRequestError("HTTP_ERROR", `HTTP ${response.status}`, response.status);
    }
    return undefined;
  }

  const body = (await response.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } }
    | null;
  if (!response.ok) {
    throw new ApiRequestError(
      body?.error?.code ?? "HTTP_ERROR",
      body?.error?.message ?? `HTTP ${response.status}`,
      response.status,
    );
  }
  return body?.data;
}

export function login(username: string, password: string) {
  return request<{ user: WebUser; csrf_token: string }>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export function fetchMe() {
  return request<{ user: WebUser; auth_kind: string }>("/api/v1/auth/me");
}

export function logout() {
  return request<void>("/api/v1/auth/logout", { method: "POST" });
}

export function createPairingCode() {
  return request<PairingCode>("/api/v1/extension/pairing-codes", {
    method: "POST",
  });
}

export function listExtensionTokens() {
  return request<ExtensionTokenInfo[]>("/api/v1/extension/tokens");
}

export function revokeExtensionToken(tokenId: string) {
  return request<void>(`/api/v1/extension/tokens/${encodeURIComponent(tokenId)}`, {
    method: "DELETE",
  });
}
