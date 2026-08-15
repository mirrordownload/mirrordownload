/**
 * MCP server bootstrap for mirror-downloader.
 *
 * Creates the MCP server, registers all tools and resources from the
 * companion modules, and connects to the stdio transport.
 *
 * `startMcpServer` is exported so both the standalone entry (`src/mcp/index.ts`,
 * built as `dist/mcp.js` and invoked via `npm run mcp`) and the CLI `mcp`
 * sub-command can launch the server without side effects on import.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { getTools } from './tools.js';
import { getResources } from './resources.js';

// ---------------------------------------------------------------------------
// Version
// ---------------------------------------------------------------------------

/** Read the package version from the nearest package.json. */
function readVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgPath = join(here, '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const VERSION = readVersion();

// ---------------------------------------------------------------------------
// Logging helpers (stderr only -- stdout is reserved for MCP protocol)
// ---------------------------------------------------------------------------

function log(msg: string): void {
  process.stderr.write(`[mirror-downloader] ${msg}\n`);
}

function logError(msg: string, err?: unknown): void {
  const detail = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[mirror-downloader] ERROR: ${msg}${err ? ` -- ${detail}` : ''}\n`);
}

// ---------------------------------------------------------------------------
// Server bootstrap
// ---------------------------------------------------------------------------

/**
 * Start the MCP server: register every tool and resource, then connect to the
 * stdio transport. Resolves once connected; the process stays alive on stdio.
 */
export async function startMcpServer(): Promise<void> {
  log(`Starting MCP server v${VERSION}`);

  // --- Create server -------------------------------------------------------

  const server = new McpServer({
    name: 'mirror-downloader',
    version: VERSION,
  });

  // --- Register tools ------------------------------------------------------

  const tools = getTools();
  for (const tool of tools) {
    server.tool(
      tool.name,
      tool.description,
      tool.schema,
      async (args) => {
        const result = await tool.handler(args as Record<string, unknown>);
        return result as never;
      },
    );
    log(`Registered tool: ${tool.name}`);
  }

  // --- Register resources --------------------------------------------------

  const resources = getResources();
  for (const resource of resources) {
    server.resource(
      resource.name,
      resource.uri,
      { mimeType: resource.mimeType },
      async (uri) => {
        const result = await resource.handler(uri);
        return result as never;
      },
    );
    log(`Registered resource: ${resource.name} (${resource.uri})`);
  }

  // --- Connect to stdio transport ------------------------------------------

  const transport = new StdioServerTransport();
  await server.connect(transport);

  log('MCP server ready -- listening on stdio');
}
