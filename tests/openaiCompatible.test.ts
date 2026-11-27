import { describe, expect, it } from 'vitest';
import { createOpenAICompatibleProvider } from '../src/providers/openaiCompatible';
import type { StreamEvent } from '../src/core/types';

function sseResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { value: encoder.encode(chunks[i++]), done: false } : { value: undefined, done: true },
      }),
    },
  };
}

const line = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;

async function collect(it: AsyncIterable<StreamEvent>) {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('OpenAI-compatible provider', () => {
  it('parses text deltas', async () => {
    let body: any;
    const provider = createOpenAICompatibleProvider({
      baseUrl: 'https://example.test/v1/',
      model: 'test-model',
      fetch: async (_url, init) => {
        body = JSON.parse(init.body);
        return sseResponse([
          line({ choices: [{ delta: { content: 'Hi ' } }] }),
          line({ choices: [{ delta: { content: 'there' } }] }) + 'data: [DONE]\n\n',
        ]);
      },
    });

    const events = await collect(provider.stream({ messages: [], tools: [] }));
    expect(events).toEqual([
      { type: 'text', delta: 'Hi ' },
      { type: 'text', delta: 'there' },
      { type: 'done' },
    ]);
    expect(body).toMatchObject({ model: 'test-model', stream: true });
    expect(body.tools).toBeUndefined();
  });

  it('assembles tool call arguments streamed in fragments', async () => {
    const provider = createOpenAICompatibleProvider({
      baseUrl: 'https://example.test/v1',
      model: 'm',
      fetch: async () =>
        sseResponse([
          line({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_9', function: { name: 'book_job', arguments: '{"da' } }] } }] }),
          line({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'te":"2026-12-01"}' } }] } }] }),
          line({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
          'data: [DONE]\n\n',
        ]),
    });

    const events = await collect(provider.stream({ messages: [], tools: [] }));
    expect(events).toEqual([
      { type: 'tool_call', call: { id: 'call_9', name: 'book_job', arguments: '{"date":"2026-12-01"}' } },
      { type: 'done' },
    ]);
  });

  it('throws a readable error on HTTP failure', async () => {
    const provider = createOpenAICompatibleProvider({
      baseUrl: 'https://example.test/v1',
      model: 'm',
      fetch: async () => ({ ok: false, status: 401, text: async () => 'invalid key' }),
    });
    await expect(collect(provider.stream({ messages: [], tools: [] }))).rejects.toThrow('Provider error 401: invalid key');
  });
});
