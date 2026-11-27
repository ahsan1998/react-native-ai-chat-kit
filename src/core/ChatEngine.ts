import type {
  ChatProvider,
  ConnectivityAdapter,
  Message,
  StorageAdapter,
  ToolCall,
  ToolDefinition,
} from './types';

export interface ChatEngineOptions {
  provider: ChatProvider;
  tools?: ToolDefinition[];
  systemPrompt?: string;
  /** Persist the conversation (and unsent messages) between app launches. */
  storage?: StorageAdapter;
  storageKey?: string;
  /** When offline, new messages are queued and sent once connectivity returns. */
  connectivity?: ConnectivityAdapter;
  /** Stops runaway tool loops. Default 5. */
  maxToolRounds?: number;
  idFactory?: () => string;
  now?: () => number;
}

export interface ChatState {
  messages: Message[];
  isStreaming: boolean;
  isOnline: boolean;
}

type Listener = () => void;

const defaultId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class ChatEngine {
  private state: ChatState = { messages: [], isStreaming: false, isOnline: true };
  private listeners = new Set<Listener>();
  private abort?: AbortController;
  private flushing = false;
  private unsubscribeConnectivity?: () => void;
  private readonly tools: Map<string, ToolDefinition>;
  private readonly storageKey: string;
  private readonly maxToolRounds: number;
  private readonly id: () => string;
  private readonly now: () => number;

  constructor(private readonly options: ChatEngineOptions) {
    this.tools = new Map((options.tools ?? []).map((t) => [t.name, t]));
    this.storageKey = options.storageKey ?? 'ai-chat-kit:conversation';
    this.maxToolRounds = options.maxToolRounds ?? 5;
    this.id = options.idFactory ?? defaultId;
    this.now = options.now ?? Date.now;
  }

  /** Loads persisted messages and starts listening for connectivity changes. */
  async init(): Promise<void> {
    const { storage, connectivity } = this.options;

    if (storage) {
      const raw = await storage.getItem(this.storageKey);
      if (raw) {
        const saved: Message[] = JSON.parse(raw);
        // Anything that was mid-flight when the app was killed goes back to the queue.
        const restored = saved.map((m) =>
          m.status === 'sending' || m.status === 'streaming'
            ? { ...m, status: m.role === 'user' ? ('queued' as const) : ('error' as const) }
            : m,
        );
        this.setState({ messages: restored });
      }
    }

    if (connectivity) {
      this.setState({ isOnline: await connectivity.isOnline() });
      this.unsubscribeConnectivity = connectivity.subscribe((online) => {
        this.setState({ isOnline: online });
        if (online) void this.flushQueue();
      });
    }

    if (this.state.isOnline) await this.flushQueue();
  }

  dispose(): void {
    this.abort?.abort();
    this.unsubscribeConnectivity?.();
    this.listeners.clear();
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): ChatState => this.state;

  async send(text: string): Promise<void> {
    const content = text.trim();
    if (!content) return;

    const message: Message = {
      id: this.id(),
      role: 'user',
      content,
      status: 'queued',
      createdAt: this.now(),
    };
    this.appendMessage(message);
    await this.persist();

    if (this.state.isOnline) await this.flushQueue();
  }

  /** Re-queues a failed user message. */
  async retry(messageId: string): Promise<void> {
    this.updateMessage(messageId, { status: 'queued', error: undefined });
    await this.persist();
    if (this.state.isOnline) await this.flushQueue();
  }

  stop(): void {
    this.abort?.abort();
  }

  async clear(): Promise<void> {
    this.stop();
    this.setState({ messages: [] });
    await this.options.storage?.removeItem(this.storageKey);
  }

  // ---------------------------------------------------------------------------

  private async flushQueue(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      let next = this.state.messages.find((m) => m.role === 'user' && m.status === 'queued');
      while (next && this.state.isOnline) {
        await this.runTurn(next.id);
        next = this.state.messages.find((m) => m.role === 'user' && m.status === 'queued');
      }
    } finally {
      this.flushing = false;
    }
  }

  private async runTurn(userMessageId: string): Promise<void> {
    this.updateMessage(userMessageId, { status: 'sending' });
    this.abort = new AbortController();
    this.setState({ isStreaming: true });

    try {
      for (let round = 0; round <= this.maxToolRounds; round++) {
        const toolCalls = await this.streamAssistantReply();
        if (toolCalls.length === 0) break;
        if (round === this.maxToolRounds) {
          throw new Error(`Stopped after ${this.maxToolRounds} tool rounds`);
        }
        await this.runTools(toolCalls);
      }
      this.updateMessage(userMessageId, { status: 'done' });
    } catch (err) {
      const aborted = this.abort?.signal.aborted;
      this.updateMessage(userMessageId, {
        status: aborted ? 'done' : 'error',
        error: aborted ? undefined : (err as Error).message,
      });
      // Mark any assistant message still streaming as finished or failed.
      for (const m of this.state.messages) {
        if (m.role === 'assistant' && m.status === 'streaming') {
          this.updateMessage(m.id, { status: aborted ? 'done' : 'error' });
        }
      }
    } finally {
      this.setState({ isStreaming: false });
      await this.persist();
    }
  }

  /** Streams one assistant message. Returns any tool calls the model asked for. */
  private async streamAssistantReply(): Promise<ToolCall[]> {
    const assistant: Message = {
      id: this.id(),
      role: 'assistant',
      content: '',
      status: 'streaming',
      createdAt: this.now(),
    };
    const history = this.buildHistory();
    this.appendMessage(assistant);

    const toolCalls: ToolCall[] = [];
    const stream = this.options.provider.stream({
      messages: history,
      tools: [...this.tools.values()].map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      })),
      signal: this.abort?.signal,
    });

    for await (const event of stream) {
      if (event.type === 'text') {
        const current = this.state.messages.find((m) => m.id === assistant.id);
        this.updateMessage(assistant.id, { content: (current?.content ?? '') + event.delta });
      } else if (event.type === 'tool_call') {
        toolCalls.push(event.call);
      }
    }

    this.updateMessage(assistant.id, {
      status: 'done',
      toolCalls: toolCalls.length ? toolCalls : undefined,
    });
    return toolCalls;
  }

  private async runTools(calls: ToolCall[]): Promise<void> {
    for (const call of calls) {
      const tool = this.tools.get(call.name);
      let result: unknown;
      try {
        if (!tool) throw new Error(`Unknown tool: ${call.name}`);
        const args = call.arguments ? JSON.parse(call.arguments) : {};
        result = await tool.execute(args);
      } catch (err) {
        // Errors go back to the model so it can recover instead of crashing the turn.
        result = { error: (err as Error).message };
      }

      this.appendMessage({
        id: this.id(),
        role: 'tool',
        toolCallId: call.id,
        content: JSON.stringify(result ?? null),
        status: 'done',
        createdAt: this.now(),
      });
    }
  }

  private buildHistory(): Message[] {
    const history = this.state.messages.filter(
      (m) => m.status !== 'error' && m.status !== 'queued' && !(m.role === 'assistant' && !m.content && !m.toolCalls),
    );
    if (!this.options.systemPrompt) return history;
    return [
      {
        id: 'system',
        role: 'system',
        content: this.options.systemPrompt,
        status: 'done',
        createdAt: 0,
      },
      ...history,
    ];
  }

  private appendMessage(message: Message): void {
    this.setState({ messages: [...this.state.messages, message] });
  }

  private updateMessage(id: string, patch: Partial<Message>): void {
    this.setState({
      messages: this.state.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });
  }

  private setState(patch: Partial<ChatState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private async persist(): Promise<void> {
    await this.options.storage?.setItem(this.storageKey, JSON.stringify(this.state.messages));
  }
}
