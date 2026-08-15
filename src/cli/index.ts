/**
 * CLI entry point for mirror-dl.
 *
 * Registers the `probe` and `pull` sub-commands, adds a `--version` flag,
 * and parses `process.argv`. Running `mirror-dl` with no sub-command shows
 * the help text.
 */

import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { probeCommand } from './probe.js';
import { pullCommand } from './pull.js';
import { findCommand } from './find.js';
import { closePool } from '../net/client.js';

// ---------------------------------------------------------------------------
// Version
// ---------------------------------------------------------------------------

/** Resolve the package version from package.json at runtime. */
function getVersion(): string {
  // When compiled, __dirname points to dist/cli/. package.json is two
  // levels up (dist/ -> project root).  For safety we also handle the
  // source layout where the file lives under src/cli/.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, '..', '..', 'package.json'),   // dist/cli/ -> root
    path.join(here, '..', 'package.json'),          // src/cli/  -> root
  ];

  for (const candidate of candidates) {
    try {
      const raw = readFileSync(candidate, 'utf-8');
      const pkg = JSON.parse(raw) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {
      // Continue to next candidate.
    }
  }

  return '0.0.0-dev';
}

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

const program = new Command();

program
  .name('mirror-dl')
  .description(
    'Intelligent multi-source downloader for model and dataset repositories',
  )
  .version(getVersion(), '-v, --version', 'output the version number');

// Register sub-commands
program.addCommand(probeCommand());
program.addCommand(pullCommand());
program.addCommand(findCommand());

// Sub-command: runs the MCP stdio server so the documented
// `npx mirror-downloader mcp` / `mirrordl mcp` invocation works.
program
  .command('mcp')
  .description('Run the MCP stdio server (for MCP clients)')
  .action(async () => {
    const { startMcpServer } = await import('../mcp/server.js');
    await startMcpServer();
  });

// Default action: show help when no sub-command is given.
program.action(() => {
  program.help();
});

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Fatal: ${message}`);
  process.exit(1);
}).finally(() => {
  closePool();
});
