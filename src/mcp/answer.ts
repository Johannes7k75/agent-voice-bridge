import type { CallToolResult } from '@modelcontextprotocol/server';

/** The answer of a tool, readable for every client. */
export function answer(value: object): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

export function failure(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}
