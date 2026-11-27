import type { ChatProvider, Message, ProviderRequest, StreamEvent, ToolCall } from '../core/types';
import { SSEParser } from './sse';

type FetchLike = (input: string, init?: any) => Promise<any>;

export interface OpenAICompatibleOptions {
  /** e.g. https://api.openai.com/v1 or your own proxy. Never ship a raw API key in an app. */
  baseUrl: string;
  model: string;
  headers?: Record<string, string>;
  /**
   * React Native's built-in fetch does not expose a streaming body.
   * Pass `fetch` from `expo/fetch` (SDK 52+) or another streaming-capable fetch.
   */
  fetch?: FetchLike;
  temperature?: number;
}

function toWireMessage(m: Message) {
  if (m.role === 'tool') {
    return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  }
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return {
      role: 'assistant',
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.arguments },
      })),
    };
  }
  return { role: m.role, content: m.content };
}

/**
 * Works with any OpenAI-compatible chat completions endpoint
 * (OpenAI, OpenRouter, Groq, Together, vLLM, Ollama, a backend proxy...).
 */
export function createOpenAICompatibleProvider(options: OpenAICompatibleOptions): ChatProvider {
  const doFetch: FetchLike = options.fetch ?? (globalThis.fetch as FetchLike);

  return {
    async *stream({ messages, tools, signal }: ProviderRequest): AsyncIterable<StreamEvent> {
      const response = await doFetch(`${options.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', ...options.headers },
        body: JSON.stringify({
          model: options.model,
          stream: true,
          temperature: options.temperature,
          messages: messages.map(toWireMessage),
          tools: tools.length
            ? tools.map((t) => ({ type: 'function', function: t }))
            : undefined,
        }),
      });

      if (!response.ok) {
        const text = typeof response.text === 'function' ? await response.text() : '';
        throw new Error(`Provider error ${response.status}: ${text.slice(0, 200)}`);
      }
      if (!response.body?.getReader) {
        throw new Error('Streaming body not available. Pass a streaming fetch (e.g. expo/fetch).');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SSEParser();
      // Tool call arguments arrive in fragments keyed by index.
      const partialCalls = new Map<number, ToolCall>();

      const flushToolCalls = function* (): Generator<StreamEvent> {
        for (const call of partialCalls.values()) yield { type: 'tool_call', call };
        partialCalls.clear();
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        for (const data of parser.push(decoder.decode(value, { stream: true }))) {
          if (data === '[DONE]') {
            yield* flushToolCalls();
            yield { type: 'done' };
            return;
          }

          const json = JSON.parse(data);
          const choice = json.choices?.[0];
          const delta = choice?.delta ?? {};

          if (typeof delta.content === 'string' && delta.content.length > 0) {
            yield { type: 'text', delta: delta.content };
          }

          for (const tc of delta.tool_calls ?? []) {
            const existing = partialCalls.get(tc.index) ?? { id: '', name: '', arguments: '' };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.name += tc.function.name;
            if (tc.function?.arguments) existing.arguments += tc.function.arguments;
            partialCalls.set(tc.index, existing);
          }

          if (choice?.finish_reason === 'tool_calls') yield* flushToolCalls();
        }
      }

      yield* flushToolCalls();
      yield { type: 'done' };
    },
  };
}
