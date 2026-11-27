# react-native-ai-chat-kit

Streaming AI chat for React Native and Expo, with tool calling and an offline message queue.

It's meant for in-app assistants: the user asks a question, the model calls the app's own APIs (for example find slots, book or reschedule a visit), and the answer streams back. Two things matter here that most chat examples ignore:

- **Phones lose signal.** A message typed offline shouldn't vanish; it should wait and go out when the connection is back, even if the app was killed in between.
- **Tool calls need guardrails.** Unknown tools, bad JSON arguments and models that call tools forever all happen in production.

This package handles both, is fully tested, and has no UI opinions.

## Features

- Token streaming from any OpenAI-compatible endpoint (OpenAI, OpenRouter, Groq, vLLM, Ollama, or your own proxy)
- Tool calling with on-device `execute` functions; tool errors are returned to the model instead of crashing the turn
- Loop protection (`maxToolRounds`)
- Offline queue: messages sent while offline are stored and flushed in order when connectivity returns
- Persistence through any storage adapter (AsyncStorage, MMKV); in-flight messages are recovered after an app restart
- Stop / retry
- `useChat` hook built on `useSyncExternalStore`, or use `ChatEngine` directly outside React

## Install

```sh
npm install react-native-ai-chat-kit
```

React Native's built-in `fetch` can't stream response bodies. On Expo SDK 52+ pass `fetch` from `expo/fetch`; on bare React Native use any streaming-capable fetch.

## Usage

```tsx
import { fetch as expoFetch } from 'expo/fetch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createOpenAICompatibleProvider, useChat } from 'react-native-ai-chat-kit';

const options = {
  provider: createOpenAICompatibleProvider({
    baseUrl: 'https://your-backend.example.com/ai/v1', // keep API keys on your server
    model: 'gpt-4o-mini',
    fetch: expoFetch,
  }),
  storage: AsyncStorage,
  connectivity: {
    isOnline: async () => (await NetInfo.fetch()).isConnected ?? false,
    subscribe: (cb) => NetInfo.addEventListener((s) => cb(!!s.isConnected)),
  },
  tools: [
    {
      name: 'find_slots',
      description: 'Find open appointment slots',
      parameters: {
        type: 'object',
        properties: { date: { type: 'string' } },
        required: ['date'],
      },
      execute: async ({ date }) => api.findSlots(date),
    },
  ],
};

function Chat() {
  const { visibleMessages, send, stop, retry, isStreaming, isOnline } = useChat(options);
  // render however you like
}
```

A full screen is in [`example/ChatScreen.tsx`](example/ChatScreen.tsx).

## How the turn loop works

1. The user message is appended with status `queued` and persisted.
2. If online, the engine marks it `sending` and streams an assistant message.
3. If the model asks for tools, each tool runs on device and its result (or error) is appended as a `tool` message, then the model is called again.
4. This repeats until the model answers in plain text or `maxToolRounds` is hit.
5. On failure the user message is marked `error` and can be retried. On abort it's marked `done`.

## Custom providers

Anything that returns an async iterable of `{ type: 'text' | 'tool_call' | 'done' }` events works:

```ts
const provider: ChatProvider = {
  async *stream({ messages, tools, signal }) {
    // call your API, yield events
  },
};
```

## Development

```sh
npm install
npm test
npm run typecheck
```

## License

MIT
