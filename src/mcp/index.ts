/**
 * MCP server entry point (built as `dist/mcp.js`).
 *
 * Invoked via `npm run mcp` or `node dist/mcp.js` to run the server as a
 * standalone process, or via the CLI `mcp` sub-command (`mirrordl mcp`).
 */

import { startMcpServer } from './server.js';

startMcpServer().catch((err) => {
  const detail = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[mirror-downloader] ERROR: Fatal startup error -- ${detail}\n`);
  process.exit(1);
});
