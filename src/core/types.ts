export type Role = 'system' | 'user' | 'assistant' | 'tool';

export type MessageStatus = 'queued' | 'sending' | 'streaming' | 'done' | 'error';

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON string as produced by the model. */
  arguments: string;
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  status: MessageStatus;
  createdAt: number;
  toolCalls?: ToolCall[];
  /** Set on role === 'tool' messages. */
  toolCallId?: string;
  error?: string;
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
}

export interface ToolDefinition<Args = any> {
  name: string;
  description: string;
  parameters: JsonSchema;
  /** Runs on device. Whatever it returns is sent back to the model as JSON. */
  execute: (args: Args) => Promise<unknown> | unknown;
}

/** A single event coming out of a streaming provider. */
export type StreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'done' };

export interface ProviderRequest {
  messages: Message[];
  tools: Pick<ToolDefinition, 'name' | 'description' | 'parameters'>[];
  signal?: AbortSignal;
}

export interface ChatProvider {
  stream(request: ProviderRequest): AsyncIterable<StreamEvent>;
}

export interface StorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface ConnectivityAdapter {
  isOnline(): Promise<boolean> | boolean;
  /** Returns an unsubscribe function. */
  subscribe(listener: (online: boolean) => void): () => void;
}
