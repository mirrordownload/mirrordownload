/**
 * MCP resource definitions for the mirror-downloader server.
 *
 * Provides two resources:
 * - `mirror://config`          -- Current configuration (text/markdown).
 * - `mirror://sources/status`  -- Source availability status (application/json).
 */

import { loadConfig } from '../lib/config.js';
import { probeAll, chooseBest } from '../net/probe.js';
import { SourceLabel, SourceKind } from '../lib/types.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A single content block returned by a resource read. */
export interface ResourceContentBlock {
  uri: string;
  text: string;
  mimeType: string;
}

/** Return type of a resource read handler. */
export interface ResourceContent {
  contents: ResourceContentBlock[];
}

/** Definition of an MCP resource, consumable by the server registration loop. */
export interface ResourceDefinition {
  /** Unique resource name exposed over MCP. */
  name: string;
  /** URI scheme for this resource (e.g. "mirror://config"). */
  uri: string;
  /** MIME type of the resource content. */
  mimeType: string;
  /** Handler invoked when the resource is read. */
  handler: (uri: URL) => Promise<ResourceContent>;
}

// ---------------------------------------------------------------------------
// Resource handlers
// ---------------------------------------------------------------------------

/**
 * Read handler for `mirror://config`.
 *
 * Returns the current mirror-downloader configuration as a Markdown table.
 * Sensitive fields (tokens) are shown only as "(set)" / "(not set)".
 */
async function handleConfigRead(uri: URL): Promise<ResourceContent> {
  const config = await loadConfig();

  const sourceLabel = config.source
    ? (SourceLabel[config.source as SourceKind] ?? config.source)
    : 'auto-detect';

  const lines: string[] = [
    '# Mirror Downloader Configuration',
    '',
    '## Current Settings',
    '',
    '| Setting     | Value                       |',
    '|-------------|-----------------------------|',
    `| Threads     | ${config.threads ?? 'default (4)'}                  |`,
    `| Cache Dir   | ${config.cacheDir ?? 'default'}                     |`,
    `| Token       | ${config.token ? '(set)' : '(not set)'}              |`,
    `| Source      | ${sourceLabel.padEnd(27)}|`,
    `| Timeout     | ${config.timeout ?? 'default (30000 ms)'}  |`,
    '',
    '## Configuration File Locations',
    '',
    '- **Windows:** `%APPDATA%/mirror-dl/config.toml`',
    '- **macOS:**   `~/Library/Application Support/mirror-dl/config.toml`',
    '- **Linux:**   `~/.config/mirror-dl/config.toml`',
    '',
    '## Token Resolution Order',
    '',
    '1. CLI argument (explicit `--token` override)',
    '2. Environment variables:',
    '   - Hugging Face: `HF_TOKEN`, `HUGGING_FACE_HUB_TOKEN`',
    '   - ModelScope:   `MS_TOKEN`, `MODELSCOPE_TOKEN`',
    '3. Config file section (`[huggingface]` / `[modelscope]` -> `token = "..."`)',
  ];

  return {
    contents: [
      {
        uri: uri.href,
        text: lines.join('\n'),
        mimeType: 'text/markdown',
      },
    ],
  };
}

/**
 * Read handler for `mirror://sources/status`.
 *
 * Probes all known sources and returns a JSON document containing each
 * source's availability, latency, and the recommended source.
 */
async function handleSourcesStatusRead(uri: URL): Promise<ResourceContent> {
  const results = await probeAll();
  const best = chooseBest(results);

  const status = {
    sources: results.map((r) => ({
      name: r.source,
      label: SourceLabel[r.source as SourceKind] ?? r.source,
      available: r.available,
      latencyMs: r.latencyMs,
      error: r.error ?? null,
    })),
    recommendation: {
      source: best,
      label: SourceLabel[best] ?? best,
    },
  };

  return {
    contents: [
      {
        uri: uri.href,
        text: JSON.stringify(status, null, 2),
        mimeType: 'application/json',
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns an array of MCP resource definitions.
 *
 * Each definition contains the resource name, URI, MIME type, and a read
 * handler. The server can iterate this list to register all resources.
 */
export function getResources(): ResourceDefinition[] {
  return [
    {
      name: 'config',
      uri: 'mirror://config',
      mimeType: 'text/markdown',
      handler: handleConfigRead,
    },
    {
      name: 'sources-status',
      uri: 'mirror://sources/status',
      mimeType: 'application/json',
      handler: handleSourcesStatusRead,
    },
  ];
}

/**
 * Reads an MCP resource by URI.
 *
 * Looks up the resource in the definitions returned by {@link getResources},
 * then invokes its handler. Unknown URIs throw an error.
 *
 * @param uri - The resource URI to read (e.g. `"mirror://config"`).
 * @returns   - The resource content.
 * @throws    - If the URI does not match any known resource.
 */
export async function handleResourceRead(uri: string): Promise<ResourceContent> {
  const url = new URL(uri);
  const resources = getResources();
  const resource = resources.find((r) => r.uri === uri);

  if (!resource) {
    throw new Error(`Unknown resource: ${uri}`);
  }

  return resource.handler(url);
}
