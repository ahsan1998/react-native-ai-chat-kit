import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ChatEngine, ChatEngineOptions } from '../core/ChatEngine';

/**
 * React hook around ChatEngine.
 *
 * Keep `options` stable (define it outside the component or memoize it);
 * the engine is created once per mount.
 */
export function useChat(options: ChatEngineOptions) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const engine = useMemo(() => new ChatEngine(options), []);

  useEffect(() => {
    void engine.init();
    return () => engine.dispose();
  }, [engine]);

  const state = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);

  return {
    ...state,
    send: (text: string) => engine.send(text),
    retry: (id: string) => engine.retry(id),
    stop: () => engine.stop(),
    clear: () => engine.clear(),
    /** Messages to render: hides tool plumbing. */
    visibleMessages: state.messages.filter(
      (m) => m.role === 'user' || (m.role === 'assistant' && m.content.length > 0),
    ),
  };
}
