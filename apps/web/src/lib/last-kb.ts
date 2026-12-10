const STORAGE_KEY = "knowflow.lastKbId";

export function readLastKbId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeLastKbId(id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // 存储被禁用时只影响下次进入的默认范围。
  }
}
