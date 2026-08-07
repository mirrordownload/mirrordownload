/**
 * MCP tool definitions for the mirror-downloader server.
 *
 * Provides three tools:
 * - `mirror_dl_pull`      -- Download a model or dataset repository.
 * - `mirror_dl_probe`     -- Probe download sources for latency and availability.
 * - `mirror_dl_list_files` -- List files in a remote repository.
 */

import { z } from 'zod';
import { SourceKind, RepoType } from '../lib/types.js';
import { probeAll, chooseBest } from '../net/probe.js';
import { resolveToken } from '../net/auth.js';
import { getAdapter, autoDetect } from '../adapters/registry.js';
import { buildFilter } from '../lib/filter.js';
import { formatBytes } from '../lib/format.js';
import { loadConfig } from '../lib/config.js';
import { buildPlan, executePlan } from '../transfer/orchestrator.js';
import { resolveOutputDir } from '../store/paths.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Content block returned by an MCP tool. */
export interface ToolContent {
  type: string;
  text?: string;
  data?: unknown;
}

/** Result type for MCP tool calls. */
export interface McpToolResult {
  content: ToolContent[];
  isError?: boolean;
}

/** Definition of an MCP tool, consumable by the server registration loop. */
export interface ToolDefinition {
  /** Unique tool name exposed over MCP. */
  name: string;
  /** Human-readable description shown in tool listings. */
  description: string;
  /** Zod schema for the tool's input parameters (keyed by param name). */
  schema: Record<string, z.ZodTypeAny>;
  /** Handler invoked when the tool is called. */
  handler: (args: Record<string, unknown>) => Promise<McpToolResult>;
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

/** Schema for `mirror_dl_pull`. */
const pullSchema: Record<string, z.ZodTypeAny> = {
  repoId: z
    .string()
    .describe('Repository identifier, e.g. "meta-llama/Llama-3-8B"'),
  source: z
    .enum(['hf', 'hf-mirror', 'modelscope'])
    .optional()
    .describe('Upstream source to download from (auto-detected if omitted)'),
  repoType: z
    .enum(['model', 'dataset'])
    .optional()
    .describe('Repository type (auto-detected if omitted)'),
  output: z
    .string()
    .optional()
    .describe('Local output directory'),
  files: z
    .array(z.string())
    .optional()
    .describe('Exact file paths to download (overrides include/exclude)'),
  include: z
    .array(z.string())
    .optional()
    .describe('Glob patterns for files to include'),
  exclude: z
    .array(z.string())
    .optional()
    .describe('Glob patterns for files to exclude'),
  token: z
    .string()
    .optional()
    .describe('Authentication token for private repos'),
  threads: z
    .number()
    .optional()
    .describe('Number of concurrent download threads'),
};

/** Schema for `mirror_dl_probe`. */
const probeSchema: Record<string, z.ZodTypeAny> = {
  timeout: z
    .number()
    .optional()
    .describe('Timeout in milliseconds for each probe request (default 5000)'),
  token: z
    .string()
    .optional()
    .describe('Authentication token'),
};

/** Schema for `mirror_dl_list_files`. */
const listFilesSchema: Record<string, z.ZodTypeAny> = {
  repoId: z
    .string()
    .describe('Repository identifier, e.g. "meta-llama/Llama-3-8B"'),
  source: z
    .enum(['hf', 'hf-mirror', 'modelscope'])
    .optional()
    .describe('Upstream source (auto-detected if omitted)'),
  repoType: z
    .enum(['model', 'dataset'])
    .optional()
    .describe('Repository type (auto-detected if omitted)'),
  token: z
    .string()
    .optional()
    .describe('Authentication token'),
};

// ---------------------------------------------------------------------------
// Tool handlers
// ---------------------------------------------------------------------------

/**
 * Resolve the upstream source for a pull / list-files operation.
 *
 * Uses the explicitly provided `source` argument when present, otherwise
 * falls back to the auto-detection heuristic based on the repo identifier.
 */
function resolveSource(
  args: Record<string, unknown>,
): SourceKind {
  if (args.source) {
    return args.source as SourceKind;
  }
  return autoDetect(args.repoId as string);
}

/**
 * Handler for `mirror_dl_pull`.
 *
 * Resolves the source, creates an adapter, resolves the remote repository,
 * filters the file list, builds a download plan, and executes it.
 *
 * @returns A summary of the download operation.
 */
async function handlePull(args: Record<string, unknown>): Promise<McpToolResult> {
  try {
    const config = await loadConfig();

    // Resolve source and token
    const source = resolveSource(args);
    const token =
      resolveToken(source, args.token as string | undefined) ?? config.token;

    // Create adapter and resolve repo
    const adapter = getAdapter(source, { token: token ?? undefined });
    const repoType = (args.repoType as RepoType) ?? RepoType.Model;
    const repo = await adapter.resolve(args.repoId as string, repoType);

    // Build filter and apply
    const filter = buildFilter({
      files: args.files as string[] | undefined,
      include: args.include as string[] | undefined,
      exclude: args.exclude as string[] | undefined,
    });
    const filteredFiles = repo.files.filter(filter);

    if (filteredFiles.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text: `No files matched the filter criteria for ${repo.id}. ` +
              `The repository contains ${repo.files.length} file(s) total.`,
          },
        ],
      };
    }

    // Resolve output directory
    const outputDir =
      (args.output as string | undefined) ??
      resolveOutputDir(repo.id, repo.repoType);

    // Build and execute plan
    const plan = buildPlan(repo, filteredFiles, outputDir);
    const threads = (args.threads as number | undefined) ?? config.threads;
    const result = await executePlan(plan, { threads });

    // Build human-readable summary
    const totalSize = filteredFiles.reduce((sum, f) => sum + (f.size ?? 0), 0);
    const lines: string[] = [
      `Successfully downloaded from ${repo.id}`,
      `  Source      : ${source}`,
      `  Revision    : ${repo.revision}`,
      `  Files       : ${result.downloaded} downloaded, ${result.skipped} skipped (already exist)`,
      `  Total size  : ${formatBytes(totalSize)}`,
      `  Output      : ${outputDir}`,
    ];

    if (result.errors.length > 0) {
      lines.push(`  Errors      : ${result.errors.length}`);
      for (const err of result.errors) {
        lines.push(`    - ${err}`);
      }
    }

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: 'text', text: `Pull failed: ${message}` }],
      isError: true,
    };
  }
}

/**
 * Handler for `mirror_dl_probe`.
 *
 * Probes all known sources for availability and latency, then selects the
 * best one using the built-in strategy (prefer HF if fast, otherwise lowest
 * latency).
 *
 * @returns A human-readable report of probe results with a recommendation.
 */
async function handleProbe(args: Record<string, unknown>): Promise<McpToolResult> {
  try {
    const results = await probeAll({
      timeout: args.timeout as number | undefined,
      token: args.token as string | undefined,
    });

    const best = chooseBest(results);

    const lines: string[] = ['Source probe results:', ''];

    for (const r of results) {
      const status = r.available ? 'available' : 'UNAVAILABLE';
      const latency = r.latencyMs !== null ? `${r.latencyMs} ms` : 'N/A';
      const errorNote = r.error ? ` -- ${r.error}` : '';
      lines.push(`  ${r.source.padEnd(12)} ${status.padEnd(12)} latency ${latency}${errorNote}`);
    }

    lines.push('');
    lines.push(`Recommended source: ${best}`);

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: 'text', text: `Probe failed: ${message}` }],
      isError: true,
    };
  }
}

/**
 * Handler for `mirror_dl_list_files`.
 *
 * Resolves the remote repository and returns every file with its size.
 *
 * @returns A file listing with metadata.
 */
async function handleListFiles(args: Record<string, unknown>): Promise<McpToolResult> {
  try {
    // Resolve source and token
    const source = resolveSource(args);
    const token = resolveToken(source, args.token as string | undefined);

    // Create adapter and resolve repo
    const adapter = getAdapter(source, { token });
    const repoType = (args.repoType as RepoType) ?? RepoType.Model;
    const repo = await adapter.resolve(args.repoId as string, repoType);

    // List files
    const files = await adapter.listFiles(repo);

    // Compute total size
    const totalSize = files.reduce((sum, f) => sum + (f.size ?? 0), 0);

    // Build file listing
    const header = [
      `Repository : ${repo.id}`,
      `Source     : ${source}`,
      `Revision   : ${repo.revision}`,
      `Files      : ${files.length}`,
      `Total size : ${formatBytes(totalSize)}`,
      '',
    ].join('\n');

    const fileList = files
      .map((f) => {
        const size = f.size !== undefined ? formatBytes(f.size) : 'unknown';
        const lfs = f.lfs ? ' [LFS]' : '';
        return `  ${f.path}  (${size})${lfs}`;
      })
      .join('\n');

    return {
      content: [{ type: 'text', text: header + fileList }],
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: 'text', text: `List files failed: ${message}` }],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns an array of MCP tool definitions.
 *
 * Each definition contains the tool name, description, input schema, and
 * handler function. The server can iterate this list to register all tools.
 */
export function getTools(): ToolDefinition[] {
  return [
    {
      name: 'mirror_dl_pull',
      description:
        'Download a model or dataset repository from Hugging Face, HF Mirror, or ModelScope',
      schema: pullSchema,
      handler: handlePull,
    },
    {
      name: 'mirror_dl_probe',
      description:
        'Probe all download sources for latency and availability, and return a recommendation',
      schema: probeSchema,
      handler: handleProbe,
    },
    {
      name: 'mirror_dl_list_files',
      description:
        'List all files in a remote repository with their sizes',
      schema: listFilesSchema,
      handler: handleListFiles,
    },
  ];
}

/**
 * Dispatches an MCP tool call by name.
 *
 * Looks up the tool in the definitions returned by {@link getTools}, then
 * invokes its handler. Unknown tool names and handler errors are caught and
 * returned as error content rather than thrown.
 *
 * @param name - The tool name to invoke.
 * @param args - Arguments to pass to the tool handler.
 * @returns    - An {@link McpToolResult} suitable for returning over MCP.
 */
export async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const tools = getTools();
  const tool = tools.find((t) => t.name === name);

  if (!tool) {
    return {
      content: [{ type: 'text', text: `Unknown tool: ${name}` }],
      isError: true,
    };
  }

  try {
    return await tool.handler(args);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: 'text', text: `Error in ${name}: ${message}` }],
      isError: true,
    };
  }
}
