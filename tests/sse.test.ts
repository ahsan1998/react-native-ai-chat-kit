import { describe, expect, it } from 'vitest';
import { SSEParser } from '../src/providers/sse';

describe('SSEParser', () => {
  it('handles events split across chunks', () => {
    const p = new SSEParser();
    expect(p.push('data: {"a"')).toEqual([]);
    expect(p.push(':1}\n\nda')).toEqual(['{"a":1}']);
    expect(p.push('ta: [DONE]\n\n')).toEqual(['[DONE]']);
  });

  it('normalises CRLF and ignores comments', () => {
    const p = new SSEParser();
    expect(p.push(': keep-alive\r\n\r\ndata: x\r\n\r\n')).toEqual(['x']);
  });

  it('joins multi-line data fields', () => {
    const p = new SSEParser();
    expect(p.push('data: line1\ndata: line2\n\n')).toEqual(['line1\nline2']);
  });
});
