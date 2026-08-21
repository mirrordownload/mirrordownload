/**
 * Probe command for mirror-dl.
 *
 * Probes all configured upstream sources, displays latency and availability
 * in a table, and recommends the best source for downloading.
 */

import { Command } from 'commander';
import { probeAll, chooseBest } from '../net/probe.js';
import { SourceLabel, type ProbeResult, type SourceKind } from '../lib/types.js';
import { addCommonOptions, parseSourceChoice } from './shared.js';
import { formatDuration, chalk } from '../lib/format.js';
import { setProxy } from '../net/client.js';

// ---------------------------------------------------------------------------
// Table helpers
// ---------------------------------------------------------------------------

/** Pad a string to a fixed width (right-aligned for numbers). */
function pad(str: string, width: number, align: 'left' | 'right' = 'left'): string {
  if (align === 'right') return str.padStart(width);
  return str.padEnd(width);
}

/** Format a single probe result as a table row. */
function formatRow(result: ProbeResult, recommended: SourceKind): string {
  const label = SourceLabel[result.source];
  const latency =
    result.latencyMs !== null ? formatDuration(result.latencyMs) : '---';
  const status = result.available
    ? chalk.green('  OK  ')
    : chalk.red(' FAIL ');
  const star = result.source === recommended ? chalk.yellow(' <-- best') : '';

  const errorNote = result.error ? chalk.gray(` (${result.error})`) : '';

  return `  ${pad(label, 16)} ${pad(status, 8)} ${pad(latency, 10, 'right')}${errorNote}${star}`;
}

// ---------------------------------------------------------------------------
// probeCommand
// ---------------------------------------------------------------------------

/**
 * Build the `mirror-dl probe` sub-command.
 *
 * Probes all upstream sources (Hugging Face, HF Mirror, ModelScope) and
 * reports latency and availability. The recommended source is highlighted.
 *
 * @returns A configured commander Command.
 *
 * @example
 * ```bash
 * mirror-dl probe
 * mirror-dl probe --source hf
 * mirror-dl probe --token hf_abc123
 * ```
 */
export function probeCommand(): Command {
  const cmd = addCommonOptions(
    new Command('probe')
      .description('Probe upstream sources for latency and availability')
      .option(
        '--timeout <ms>',
        'timeout in milliseconds for each probe request (default 5000)',
        parseInt,
      ),
    { download: false },
  );

  cmd.action(async (opts) => {
    // Configure proxy if provided.
    if (opts.proxy) {
      setProxy(opts.proxy);
      console.log(chalk.dim(`  Using proxy: ${opts.proxy}\n`));
    }

    const token: string | undefined = opts.token;
    const timeout: number | undefined = opts.timeout;

    console.log(chalk.bold('\nProbing upstream sources...\n'));

    const results = await probeAll({ timeout, token });

    // If the user requested a specific source, filter the display.
    const explicitSource = parseSourceChoice(opts.source);
    const displayResults = explicitSource
      ? results.filter((r) => r.source === explicitSource)
      : results;

    const recommended = chooseBest(results);

    // Header
    console.log(
      `  ${pad('Source', 16)} ${pad('Status', 8)} ${pad('Latency', 10, 'right')}`,
    );
    console.log(`  ${'-'.repeat(42)}`);

    // Rows
    for (const result of displayResults) {
      console.log(formatRow(result, recommended));
    }

    // Summary
    const bestLabel = SourceLabel[recommended];
    console.log(
      `\n  ${chalk.bold('Recommended source:')} ${chalk.cyan(bestLabel)}\n`,
    );
  });

  return cmd;
}
