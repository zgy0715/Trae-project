export interface HiddenCardRef {
  cardId: string;
  videoId: string;
  title: string;
  hiddenAt: string;
}

const LEGACY_KEY = "knowflow.hidden-cards.v1";
const STORAGE_PREFIX = "knowflow.hidden-cards.v2:";

function storageKey(ownerId: string): string | null {
  const owner = ownerId.trim();
  return owner ? `${STORAGE_PREFIX}${encodeURIComponent(owner)}` : null;
}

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

function read(ownerId: string): HiddenCardRef[] {
  try {
    const key = storageKey(ownerId);
    if (!key) {
      return [];
    }
    // 旧记录无法证明属于谁，不能迁给下一位登录者；服务端隐藏状态不受影响。
    window.localStorage.removeItem(LEGACY_KEY);
    const raw = window.localStorage.getItem(key);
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

function write(ownerId: string, items: HiddenCardRef[]): void {
  try {
    const key = storageKey(ownerId);
    if (!key) {
      return;
    }
    window.localStorage.removeItem(LEGACY_KEY);
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // 隐私模式或配额不足时静默失败；卡片仍然已隐藏，只是无法在设置页恢复。
  }
}

export function loadHiddenCards(ownerId: string): HiddenCardRef[] {
  return read(ownerId);
}

export function rememberHiddenCard(
  ownerId: string,
  ref: Omit<HiddenCardRef, "hiddenAt">,
): void {
  const items = read(ownerId).filter((item) => item.cardId !== ref.cardId);
  items.unshift({ ...ref, hiddenAt: new Date().toISOString() });
  write(ownerId, items);
}

export function forgetHiddenCard(ownerId: string, cardId: string): void {
  write(ownerId, read(ownerId).filter((item) => item.cardId !== cardId));
}
