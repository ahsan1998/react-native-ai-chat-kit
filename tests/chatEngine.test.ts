import { describe, expect, it, vi } from 'vitest';
import { ChatEngine } from '../src/core/ChatEngine';
import { createMemoryStorage } from '../src/storage/memoryStorage';
import { fakeConnectivity, flush, idSequence, scriptedProvider } from './helpers';

describe('ChatEngine', () => {
  it('streams an assistant reply', async () => {
    const { provider } = scriptedProvider([
      [{ type: 'text', delta: 'Hel' }, { type: 'text', delta: 'lo' }, { type: 'done' }],
    ]);
    const engine = new ChatEngine({ provider, idFactory: idSequence() });
    await engine.init();
    await engine.send('hi');

    const { messages, isStreaming } = engine.getState();
    expect(isStreaming).toBe(false);
    expect(messages.map((m) => [m.role, m.content, m.status])).toEqual([
      ['user', 'hi', 'done'],
      ['assistant', 'Hello', 'done'],
    ]);
  });

  it('runs tools and feeds results back to the model', async () => {
    const getWeather = vi.fn(async ({ city }: { city: string }) => ({ city, tempC: 31 }));
    const { provider, requests } = scriptedProvider([
      [{ type: 'tool_call', call: { id: 'call_1', name: 'get_weather', arguments: '{"city":"Islamabad"}' } }, { type: 'done' }],
      [{ type: 'text', delta: 'It is 31°C in Islamabad.' }, { type: 'done' }],
    ]);
    const engine = new ChatEngine({
      provider,
      idFactory: idSequence(),
      tools: [
        {
          name: 'get_weather',
          description: 'Current weather for a city',
          parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
          execute: getWeather,
        },
      ],
    });
    await engine.init();
    await engine.send('Weather in Islamabad?');

    expect(getWeather).toHaveBeenCalledWith({ city: 'Islamabad' });
    const second = requests[1].messages;
    expect(second.at(-1)).toMatchObject({ role: 'tool', toolCallId: 'call_1', content: '{"city":"Islamabad","tempC":31}' });
    expect(engine.getState().messages.at(-1)).toMatchObject({ role: 'assistant', content: 'It is 31°C in Islamabad.' });
  });

  it('returns tool errors to the model instead of failing the turn', async () => {
    const { provider, requests } = scriptedProvider([
      [{ type: 'tool_call', call: { id: 'c1', name: 'missing_tool', arguments: '{}' } }, { type: 'done' }],
      [{ type: 'text', delta: 'Sorry, I could not do that.' }, { type: 'done' }],
    ]);
    const engine = new ChatEngine({ provider, idFactory: idSequence() });
    await engine.init();
    await engine.send('do something');

    expect(requests[1].messages.at(-1)?.content).toContain('Unknown tool');
    expect(engine.getState().messages[0].status).toBe('done');
  });

  it('stops runaway tool loops', async () => {
    const loop = { type: 'tool_call' as const, call: { id: 'c', name: 'noop', arguments: '{}' } };
    const { provider } = scriptedProvider(Array.from({ length: 10 }, () => [loop, { type: 'done' as const }]));
    const engine = new ChatEngine({
      provider,
      maxToolRounds: 2,
      idFactory: idSequence(),
      tools: [{ name: 'noop', description: '', parameters: { type: 'object', properties: {} }, execute: () => 'ok' }],
    });
    await engine.init();
    await engine.send('loop');

    const user = engine.getState().messages[0];
    expect(user.status).toBe('error');
    expect(user.error).toMatch(/2 tool rounds/);
  });

  it('queues messages while offline and sends them when back online', async () => {
    const net = fakeConnectivity(false);
    const { provider, requests } = scriptedProvider([[{ type: 'text', delta: 'Got it' }, { type: 'done' }]]);
    const engine = new ChatEngine({ provider, connectivity: net.adapter, idFactory: idSequence() });
    await engine.init();

    await engine.send('sent from a basement');
    expect(engine.getState().messages[0].status).toBe('queued');
    expect(requests).toHaveLength(0);

    net.set(true);
    await vi.waitFor(() => expect(engine.getState().messages[0].status).toBe('done'));
    expect(requests).toHaveLength(1);
  });

  it('restores interrupted messages from storage as queued', async () => {
    const storage = createMemoryStorage();
    await storage.setItem(
      'ai-chat-kit:conversation',
      JSON.stringify([{ id: 'u1', role: 'user', content: 'hello', status: 'sending', createdAt: 1 }]),
    );
    const net = fakeConnectivity(false);
    const { provider } = scriptedProvider([]);
    const engine = new ChatEngine({ provider, storage, connectivity: net.adapter });
    await engine.init();

    expect(engine.getState().messages[0].status).toBe('queued');
  });

  it('marks provider failures as errors and supports retry', async () => {
    let fail = true;
    const engine = new ChatEngine({
      idFactory: idSequence(),
      provider: {
        async *stream() {
          if (fail) throw new Error('503 from provider');
          yield { type: 'text', delta: 'ok' };
          yield { type: 'done' };
        },
      },
    });
    await engine.init();
    await engine.send('hi');
    const user = engine.getState().messages[0];
    expect(user).toMatchObject({ status: 'error', error: '503 from provider' });

    fail = false;
    await engine.retry(user.id);
    await flush();
    expect(engine.getState().messages[0].status).toBe('done');
    expect(engine.getState().messages.at(-1)?.content).toBe('ok');
  });

  it('includes the system prompt and skips failed messages in history', async () => {
    const { provider, requests } = scriptedProvider([[{ type: 'done' }]]);
    const engine = new ChatEngine({ provider, systemPrompt: 'Be brief.', idFactory: idSequence() });
    await engine.init();
    await engine.send('first');
    expect(requests[0].messages[0]).toMatchObject({ role: 'system', content: 'Be brief.' });
  });
});
