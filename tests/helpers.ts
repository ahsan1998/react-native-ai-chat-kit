import type { ChatProvider, ConnectivityAdapter, ProviderRequest, StreamEvent } from '../src/core/types';

/** Provider that replays scripted turns and records what it was asked. */
export function scriptedProvider(turns: StreamEvent[][]) {
  const requests: ProviderRequest[] = [];
  let i = 0;
  const provider: ChatProvider = {
    async *stream(request) {
      requests.push(request);
      const events = turns[i++] ?? [{ type: 'done' }];
      for (const e of events) {
        if (request.signal?.aborted) throw new Error('aborted');
        yield e;
      }
    },
  };
  return { provider, requests };
}

export function fakeConnectivity(initial: boolean) {
  let online = initial;
  const listeners = new Set<(o: boolean) => void>();
  const adapter: ConnectivityAdapter = {
    isOnline: () => online,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return {
    adapter,
    set(value: boolean) {
      online = value;
      listeners.forEach((l) => l(value));
    },
  };
}

export const flush = () => new Promise((r) => setTimeout(r, 0));

export function idSequence() {
  let n = 0;
  return () => `id${++n}`;
}
