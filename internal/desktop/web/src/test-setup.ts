import "@testing-library/jest-dom/vitest";

class MemoryStorage {
  private store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    const normalized = String(key);
    return this.store.has(normalized) ? (this.store.get(normalized) ?? null) : null;
  }

  key(index: number): string | null {
    const idx = Math.trunc(Number(index));
    if (!Number.isFinite(idx) || idx < 0) return null;
    const keys = Array.from(this.store.keys());
    return idx < keys.length ? keys[idx] : null;
  }

  removeItem(key: string): void {
    this.store.delete(String(key));
  }

  setItem(key: string, value: string): void {
    this.store.set(String(key), String(value));
  }
}

function readStorageProp(target: object, prop: "localStorage" | "sessionStorage"): unknown {
  try {
    return (target as Record<string, unknown>)[prop];
  } catch {
    return undefined;
  }
}

function isUsableStorage(candidate: unknown): candidate is Storage {
  if (!candidate || typeof candidate !== "object") return false;
  try {
    const s = candidate as Record<string, unknown>;
    if (
      typeof s.length !== "number" ||
      typeof s.getItem !== "function" ||
      typeof s.setItem !== "function" ||
      typeof s.removeItem !== "function" ||
      typeof s.clear !== "function" ||
      typeof s.key !== "function"
    ) {
      return false;
    }
    const probe = "__apw_storage_probe__";
    const prev = (candidate as Storage).getItem(probe);
    (candidate as Storage).setItem(probe, "1");
    const roundTrip = (candidate as Storage).getItem(probe);
    if (prev === null) {
      (candidate as Storage).removeItem(probe);
    } else {
      (candidate as Storage).setItem(probe, prev);
    }
    return roundTrip === "1";
  } catch {
    return false;
  }
}

function ensureStorage(prop: "localStorage" | "sessionStorage"): void {
  const win = typeof window !== "undefined" ? window : undefined;
  const existingGlobal = readStorageProp(globalThis, prop);
  const existingWindow = win ? readStorageProp(win, prop) : undefined;
  const globalOk = isUsableStorage(existingGlobal);
  const windowOk = win ? isUsableStorage(existingWindow) : false;

  if (globalOk && (!win || windowOk)) {
    return;
  }

  const shared = windowOk
    ? (existingWindow as Storage)
    : globalOk
      ? (existingGlobal as Storage)
      : new MemoryStorage();

  if (!globalOk) {
    Object.defineProperty(globalThis, prop, {
      value: shared,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  }

  if (win && !windowOk) {
    Object.defineProperty(win, prop, {
      value: shared,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  }
}

ensureStorage("localStorage");
ensureStorage("sessionStorage");
