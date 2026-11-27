import type { StorageAdapter } from '../core/types';

/** In-memory storage, handy for tests. In an app, pass AsyncStorage or MMKV instead. */
export function createMemoryStorage(): StorageAdapter & { dump(): Record<string, string> } {
  const data = new Map<string, string>();
  return {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
    dump() {
      return Object.fromEntries(data);
    },
  };
}
