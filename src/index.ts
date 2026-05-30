// MCP server entry point.
//
// Claude spawns this file as a subprocess and talks to it over stdio using the
// JSON-RPC MCP protocol. Because stdout is reserved exclusively for protocol
// messages, every diagnostic line MUST be written to stderr — a stray
// console.log to stdout would corrupt the protocol stream.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerReadTools,
  registerWriteTools,
  registerSyncTools,
} from './tools/index.js';

const server = new McpServer({
  name: 'google-drive',
  version: '1.0.0',
});

// Register all 14 tools (4 read + 6 write + 4 sync). Registration is pure
// wiring — no network or credential access happens here, so the server starts
// even without valid Google credentials; auth errors surface per tool call.
registerReadTools(server);
registerWriteTools(server);
registerSyncTools(server);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('Google Drive MCP server running on stdio\n');
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Fatal: ${message}\n`);
  process.exit(1);
});
