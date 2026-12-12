/**
 * CLI entry point for mirrordl.
 *
 * Registers the `probe` and `pull` sub-commands, adds a `--version` flag,
 * and parses `process.argv`. Running `mirrordl` with no sub-command shows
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
  .name('mirrordl')
  .description(
    'Intelligent multi-source downloader for model and dataset repositories',
  )
  .version(getVersion(), '-v, --version', 'output the version number')
  .addHelpText(
    'after',
    `
Quick start:
  $ mirrordl probe                                  # pick the fastest source
  $ mirrordl find <repoId>                          # inspect files and quants
  $ mirrordl pull <repoId> --lmstudio --quant q4_k_m

Sources: Hugging Face, HF Mirror (hf-mirror.com), ModelScope.
Downloads are chunked across parallel range requests with byte-level resume,
and an interrupted run continues from where it stopped when re-run.
`,
  );

// Register sub-commands
program.addCommand(probeCommand());
program.addCommand(pullCommand());
program.addCommand(findCommand());

// Sub-command: runs the MCP stdio server so the documented
// `npx mirrordl mcp` / `mirrordl mcp` invocation works.
program
  .command('mcp')
  .description('Run the MCP stdio server (for MCP clients)')
  .addHelpText(
    'after',
    `
Starts a Model Context Protocol server over stdio so an AI client can call
mirrordl as a tool. Point the client at \`npx mirrordl mcp\` (or the global
\`mirrordl mcp\`) and it gains tools to probe sources, list repository files,
and pull models. The server stays in the foreground and talks JSON-RPC on
stdin/stdout, so it is normally launched by the MCP client, not by hand.
`,
  )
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
