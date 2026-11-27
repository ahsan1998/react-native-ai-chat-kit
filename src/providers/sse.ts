/**
 * Minimal Server-Sent Events parser.
 *
 * Feed it raw text chunks as they arrive (they can split anywhere, even in the
 * middle of a line) and it yields the `data:` payload of every complete event.
 */
export class SSEParser {
  private buffer = '';

  push(chunk: string): string[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const events: string[] = [];

    let boundary = this.buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const rawEvent = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 2);

      const data = rawEvent
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');

      if (data.length > 0) events.push(data);
      boundary = this.buffer.indexOf('\n\n');
    }

    return events;
  }
}
