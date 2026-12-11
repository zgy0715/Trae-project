const locks = new WeakMap<HTMLElement, { count: number; overflow: string }>();

/** 浏览器原生模态负责背景隔离；共享锁避免嵌套弹层过早恢复滚动。 */
export function beginModalSession(surface: HTMLDialogElement): () => void {
  const doc = surface.ownerDocument;
  const body = doc.body;
  const previous = doc.activeElement as HTMLElement | null;
  surface.showModal();
  const lock = locks.get(body) ?? { count: 0, overflow: body.style.overflow };
  lock.count += 1;
  locks.set(body, lock);
  body.style.overflow = "hidden";
  surface.querySelector<HTMLElement>(
    "[autofocus], input:not(:disabled), textarea:not(:disabled), select:not(:disabled)",
  )?.focus({ preventScroll: true });
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (surface.open) surface.close();
    lock.count -= 1;
    if (lock.count === 0) {
      body.style.overflow = lock.overflow;
      locks.delete(body);
    }
    if (previous?.isConnected && !previous.closest("[inert]")) {
      previous.focus({ preventScroll: true });
    }
  };
}
