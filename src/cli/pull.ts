/**
 * Pull command for mirror-dl.
 *
 * Resolves a repository from an upstream source, filters its file listing,
 * builds a download plan, and executes it. Supports dry-run, file filtering,
 * thread control, and cache symlink creation.
 */

import { Command } from 'commander';
import { loadConfig, mergeConfig } from '../lib/config.js';
import { buildFilter } from '../lib/filter.js';
import { formatBytes, truncatePath, chalk } from '../lib/format.js';
import { getAdapter, autoDetect } from '../adapters/registry.js';
import { resolveToken } from '../net/auth.js';
import { probeAll, chooseBest } from '../net/probe.js';
import { resolveOutputDir } from '../store/paths.js';
import { createCompatLinks } from '../store/links.js';
import {
  RepoType,
  SourceKind,
  SourceLabel,
  type DownloadPlanItem,
  type PullOptions,
  type RemoteFile,
  type ResolvedRepo,
} from '../lib/types.js';
import { addCommonOptions, parseRepoType, parseSourceChoice } from './shared.js';

// ---------------------------------------------------------------------------
// planDisplay
// ---------------------------------------------------------------------------

/**
 * Print a human-readable summary of the download plan.
 */
function displayPlan(plan: DownloadPlanItem[], outputDir: string): void {
  const totalBytes = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);

  console.log(chalk.bold('\n  Download Plan'));
  console.log(`  ${'─'.repeat(60)}`);
  console.log(`  Output:   ${chalk.cyan(outputDir)}`);
  console.log(`  Files:    ${plan.length}`);
  console.log(`  Total:    ${formatBytes(totalBytes)}`);
  console.log(`  ${'─'.repeat(60)}\n`);

  for (const item of plan) {
    const size = item.file.size !== undefined ? formatBytes(item.file.size) : '?';
    const displayPath = truncatePath(item.file.path);
    console.log(`  ${chalk.dim(size.padStart(12))}  ${displayPath}`);
  }

  console.log('');
}

// ---------------------------------------------------------------------------
// pullCommand
// ---------------------------------------------------------------------------

/**
 * Build the `mirror-dl pull` sub-command.
 *
 * This is the primary command for downloading a repository. It:
 *
 * 1. Loads and merges configuration (file config + CLI overrides).
 * 2. Resolves the upstream source (explicit `--source` or auto-detect).
 * 3. Resolves the repository via the appropriate adapter.
 * 4. Filters files based on `--file`, `--include`, `--exclude`.
 * 5. Builds and (optionally) displays the download plan.
 * 6. Executes the plan (unless `--dry-run` is set).
 * 7. Creates cache compatibility symlinks.
 *
 * @returns A configured commander Command.
 *
 * @example
 * ```bash
 * mirror-dl pull meta-llama/Llama-2-7b --model
 * mirror-dl pull bigscience/bloom --source hf-mirror --threads 8
 * mirror-dl pull stabilityai/stable-diffusion --dry-run
 * mirror-dl pull org/repo --file config.json --file tokenizer.json
 * mirror-dl pull org/repo --include "*.json" --exclude "*.bin"
 * ```
 */
export function pullCommand(): Command {
  const cmd = addCommonOptions(
    new Command('pull')
      .description('Download a model or dataset repository')
      .argument('<repoId>', 'repository identifier (e.g. meta-llama/Llama-2-7b)')
      .option('-m, --model', 'treat as a model repository')
      .option('-d, --dataset', 'treat as a dataset repository')
      .option('-f, --file <path>', 'exact file path to download (repeatable)', collectFiles)
      .option('--include <pattern>', 'glob pattern for files to include (repeatable)', collectArray)
      .option('--exclude <pattern>', 'glob pattern for files to exclude (repeatable)', collectArray)
      .option('--no-symlinks', 'skip creating cache compatibility symlinks')
      .option('--dry-run', 'display the download plan without downloading'),
  );

  cmd.action(async (repoId: string, opts) => {
    // ----- 1. Load & merge config ------------------------------------------
    const fileConfig = await loadConfig();
    const cliOpts: PullOptions = {
      repoId,
      source: parseSourceChoice(opts.source),
      repoType: parseRepoType({ model: opts.model, dataset: opts.dataset }),
      output: opts.output,
      files: opts.file,
      include: opts.include,
      exclude: opts.exclude,
      token: opts.token,
      threads: opts.threads,
      noSymlinks: opts.noSymlinks,
      dryRun: opts.dryRun,
    };

    const config = mergeConfig(fileConfig, cliOpts);

    // ----- 2. Resolve source -----------------------------------------------
    let source = cliOpts.source ?? config.source;

    if (!source) {
      console.log(chalk.dim('  Auto-detecting source...'));
      source = autoDetect(repoId);
      console.log(chalk.dim(`  Detected source: ${SourceLabel[source]}\n`));
    }

    // ----- 3. Resolve token ------------------------------------------------
    const token = resolveToken(source, cliOpts.token ?? config.token);

    // ----- 4. Probe & choose best source -----------------------------------
    console.log(chalk.bold('  Probing sources...'));
    const probeResults = await probeAll({ token });
    const bestSource = chooseBest(probeResults);
    const effectiveSource = source ?? bestSource;

    console.log(chalk.cyan(`  Using source: ${SourceLabel[effectiveSource]}\n`));

    // ----- 5. Resolve repository via adapter --------------------------------
    const adapter = getAdapter(effectiveSource, { token });

    let repo: ResolvedRepo;
    try {
      repo = await adapter.resolve(
        repoId,
        cliOpts.repoType ?? RepoType.Model,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`  Failed to resolve repository: ${message}`));
      process.exit(1);
    }

    console.log(
      chalk.bold(`  Repository: `) + chalk.cyan(repo.id) +
      chalk.dim(` @ ${repo.revision}`) +
      chalk.dim(` (${repo.files.length} files)`),
    );

    // ----- 6. Filter files -------------------------------------------------
    const filter = buildFilter({
      files: cliOpts.files,
      include: cliOpts.include,
      exclude: cliOpts.exclude,
    });

    // Quick check: count matching files for a useful message.
    const matchedCount = repo.files.filter(filter).length;
    if (matchedCount === 0) {
      console.log(chalk.yellow('\n  No files matched the given filters.'));
      process.exit(0);
    }

    // ----- 7. Build download plan ------------------------------------------
    const outputDir = resolveOutputDir(
      repo.id,
      effectiveSource,
      cliOpts.output,
    );

    const { buildPlan, executePlan } = await import('../transfer/orchestrator.js');
    const plan: DownloadPlanItem[] = await buildPlan(repo, outputDir, filter);

    // ----- 8. Display plan -------------------------------------------------
    displayPlan(plan, outputDir);

    // ----- 9. Execute (or dry-run) -----------------------------------------
    if (cliOpts.dryRun) {
      console.log(chalk.yellow('  Dry run — no files downloaded.\n'));
      return;
    }

    console.log(chalk.bold('  Downloading...\n'));

    const result = await executePlan(plan, adapter, repo, {
      threads: cliOpts.threads ?? config.threads,
      onFileStart: (item, index, total) => {
        const pct = Math.round(((index + 1) / total) * 100);
        console.log(
          chalk.dim(`  [${index + 1}/${total}] ${pct}% `) +
          truncatePath(item.file.path),
        );
      },
    });

    console.log(
      chalk.bold('\n  Summary: ') +
      `${chalk.green(`${result.downloaded} downloaded`)}  ` +
      `${chalk.dim(`${result.skipped} skipped`)}  ` +
      `${(result.failed > 0 ? chalk.red : chalk.dim)(`${result.failed} failed`)}`,
    );

    // ----- 10. Create compatibility symlinks --------------------------------
    await createCompatLinks(outputDir, repo, { noSymlinks: cliOpts.noSymlinks });

    console.log(chalk.green('\n  Done!\n'));
  });

  return cmd;
}

// ---------------------------------------------------------------------------
// Commander value collectors
// ---------------------------------------------------------------------------

/**
 * Collector for repeatable `--file` options.
 * Commander calls this once per occurrence; we accumulate into an array.
 */
function collectFiles(value: string, prev: string[]): string[] {
  return [...prev, value];
}

/**
 * Collector for repeatable `--include` / `--exclude` options.
 */
function collectArray(value: string, prev: string[]): string[] {
  return [...prev, value];
}
