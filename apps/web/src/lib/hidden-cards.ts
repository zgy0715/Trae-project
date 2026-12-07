export interface HiddenCardRef {
  cardId: string;
  videoId: string;
  title: string;
  hiddenAt: string;
}

const STORAGE_KEY = "knowflow.hidden-cards.v1";

function isRef(value: unknown): value is HiddenCardRef {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.cardId === "string" &&
    typeof candidate.videoId === "string" &&
    typeof candidate.title === "string" &&
    typeof candidate.hiddenAt === "string"
  );
}

function read(): HiddenCardRef[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isRef);
  } catch {
    return [];
  }
}

function write(items: HiddenCardRef[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // 隐私模式或配额不足时静默失败；卡片仍然已隐藏，只是无法在设置页恢复。
  }
}

export function loadHiddenCards(): HiddenCardRef[] {
  return read();
}

export function rememberHiddenCard(ref: Omit<HiddenCardRef, "hiddenAt">): void {
  const items = read().filter((item) => item.cardId !== ref.cardId);
  items.unshift({ ...ref, hiddenAt: new Date().toISOString() });
  write(items);
}

export function forgetHiddenCard(cardId: string): void {
  write(read().filter((item) => item.cardId !== cardId));
}
