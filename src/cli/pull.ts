/**
 * Pull command for mirrordl.
 *
 * Resolves a repository from an upstream source, filters its file listing,
 * builds a download plan, and executes it. Supports dry-run, file filtering,
 * thread control, and cache symlink creation.
 */

import { Command } from 'commander';
import { loadConfig, mergeConfig } from '../lib/config.js';
import { buildFilter } from '../lib/filter.js';
import { formatBytes, formatSpeed, truncatePath, chalk } from '../lib/format.js';
import {
  DownloadProgressAggregator,
  formatDownloadPlanSummary,
} from '../transfer/progress.js';
import { getAdapter, autoDetect } from '../adapters/registry.js';
import { resolveToken, authHeaders } from '../net/auth.js';
import { probeAll, chooseBest } from '../net/probe.js';
import { setProxy } from '../net/client.js';
import { classifyModelFile, getComfyuiModelDir } from '../lib/comfyui.js';
import { getLmstudioModelDir } from '../lib/lmstudio.js';
import { buildQuantSelection, listQuantPresets, QUANT_PRESETS } from '../lib/quant.js';
import { resolveOutputDir } from '../store/paths.js';
import { createCompatLinks } from '../store/links.js';
import {
  RepoType,
  SourceKind,
  SourceLabel,
  type DownloadPlanItem,
  type PullOptions,
  type ResolvedRepo,
} from '../lib/types.js';
import { addCommonOptions, parseSourceChoice } from './shared.js';
import type { DownloadProgressInfo } from '../transfer/worker.js';

// ---------------------------------------------------------------------------
// planDisplay
// ---------------------------------------------------------------------------

/**
 * Print a human-readable summary of the download plan.
 */
function displayPlan(plan: DownloadPlanItem[], outputDir: string): void {
  const totalBytes = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);

  console.log(chalk.bold(`\n  ${formatDownloadPlanSummary(plan.length, totalBytes, outputDir)}`));

  for (const item of plan) {
    const size = item.file.size !== undefined ? formatBytes(item.file.size) : '?';
    console.log(`  ${chalk.dim(size)} ${truncatePath(item.file.path)}`);
  }

  console.log('');
}

// ---------------------------------------------------------------------------
// progressDisplay
// ---------------------------------------------------------------------------

/**
 * Create a progress display that shows real-time download speed.
 * Updates every 2 seconds with current speed and average speed.
 */
function createProgressDisplay(totalSize: number) {
  const aggregate = new DownloadProgressAggregator(totalSize, performance.now());

  return {
    setFileInfo(_index: number, _total: number) {
      // Kept for the command callback contract; the aggregate is plan-wide.
    },

    update(info: DownloadProgressInfo) {
      const snapshot = aggregate.update(info.filePath, info, performance.now());
      const percent = snapshot.percent === null ? '?' : `${snapshot.percent.toFixed(1)}%`;
      const progressParts = [
        chalk.cyan(percent),
        chalk.green(formatSpeed(snapshot.speed)),
        `${formatBytes(snapshot.downloadedBytes)} / ${formatBytes(totalSize)}`,
      ];

      if (snapshot.etaSeconds !== null && snapshot.etaSeconds > 0) {
        progressParts.push(chalk.dim(`ETA ${snapshot.etaSeconds}s`));
      }

      process.stdout.write(`\r${progressParts.join(' | ')}`);
    },

    complete(item: DownloadPlanItem, status: 'downloaded' | 'skipped' | 'failed' | 'cancelled') {
      const snapshot = aggregate.complete(item.file.path, item.file.size ?? 0, status);
      if (status !== 'failed' && status !== 'cancelled') {
        process.stdout.write(`\r  ${chalk.green(status === 'skipped' ? 'Skipped' : 'Done')} ${truncatePath(item.file.path)} (${formatBytes(snapshot.downloadedBytes)}/${formatBytes(totalSize)})\n`);
      }
    },

    finish() {
      process.stdout.write('\n');
    },
  };
}

// ---------------------------------------------------------------------------
// pullCommand
// ---------------------------------------------------------------------------

/**
 * Build the `mirrordl pull` sub-command.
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
 * mirrordl pull meta-llama/Llama-2-7b --model
 * mirrordl pull bigscience/bloom --source hf-mirror --threads 8
 * mirrordl pull stabilityai/stable-diffusion --dry-run
 * mirrordl pull org/repo --file config.json --file tokenizer.json
 * mirrordl pull org/repo --include "*.json" --exclude "*.bin"
 * ```
 */
export function pullCommand(): Command {
  const cmd = addCommonOptions(
    new Command('pull')
      .description('Download a model or dataset repository')
      .argument('[repoId]', 'repository identifier, optionally with "@quant" suffix to select a quantization (e.g. meta-llama/Llama-2-7b or org/repo@q4_k_m)')
      .option('-m, --model <MODEL_ID>', 'model repository ID')
      .option('-d, --dataset <DATASET_ID>', 'dataset repository ID')
      .option('--repo-type <type>', 'repository type: model or dataset')
      .option('--revision <rev>', 'specific revision / branch / tag')
      .option('-f, --file <path>', 'exact file path to download (repeatable)', collectFiles, [])
      .option('--include <pattern>', 'glob pattern for files to include (repeatable)', collectArray, [])
      .option('--exclude <pattern>', 'glob pattern for files to exclude (repeatable)', collectArray, [])
      .option('-q, --quant <type>', 'download specific quantization version (e.g. q4_k_m, fp16, awq, gguf)')
      .option('--list-quant', 'list all available quantization presets')
      .option('--link <target>', 'cache symlink target: hf, modelscope, or all')
      .option('--hf-token <token>', 'Hugging Face authentication token')
      .option('--modelscope-token <token>', 'ModelScope authentication token')
      .option('--no-symlinks', 'skip creating cache compatibility symlinks')
      .option('--comfyui <root>', 'ComfyUI root directory - auto-routes files to correct model subdirs')
      .option('--lmstudio [root]', 'LM Studio mode - downloads to ~/.lmstudio/models by default')
      .option('--dry-run', 'display the download plan without downloading'),
  )
    .addHelpText(
      'after',
      `
Examples:
  # Download to LM Studio (~/.lmstudio/models), newest recommended quant
  $ mirrordl pull Qwen/Qwen2.5-VL-7B-Instruct-GGUF@q4_k_m --lmstudio --source hf-mirror

  # Only list what a quant selection would pull, without downloading anything
  $ mirrordl pull lmstudio-community/Llama-3-8B-GGUF --quant q8_0 --lmstudio --dry-run

  # ComfyUI: files are routed into the correct model subdirectories automatically
  $ mirrordl pull black-forest-labs/FLUX.1-dev --comfyui D:\\ComfyUI --include "*.safetensors"

  # See which quantization tags a repository offers before choosing one
  $ mirrordl pull --list-quant

Notes:
  - The repoId can carry a quant suffix (repo@q4_k_m); an explicit --quant wins.
  - Multimodal (vision) models automatically include their companion mmproj file.
  - Interrupted downloads resume from the byte level; just re-run the same command.
  - Existing files whose size already matches are skipped, so re-running is safe.
`
    );

  cmd.action(async (repoId: string | undefined, opts) => {
    // ----- Handle --list-quant first (no repo ID needed) -------------------
    if (opts.listQuant) {
      const presets = listQuantPresets();
      console.log(chalk.bold('\n  Available quantization presets:\n'));
      console.log(`  ${chalk.dim('Key'.padEnd(16))} ${chalk.dim('Name'.padEnd(14))} Description`);
      console.log(`  ${'-'.repeat(70)}`);
      for (const p of presets) {
        console.log(`  ${chalk.cyan(p.key.padEnd(16))} ${p.name.padEnd(14)} ${chalk.dim(p.description)}`);
      }
      console.log('');
      return;
    }

    // ----- 0. Resolve repo ID from --model or --dataset --------------------
    let effectiveRepoId = repoId ?? opts.model ?? opts.dataset;
    if (!effectiveRepoId) {
      console.error(chalk.red('  Error: repository ID is required. Provide it as an argument or use --model / --dataset.'));
      process.exit(1);
    }

    // ----- 0.4. Support the "repo@quant" shorthand ------------------------
    // LM Studio displays models like "qwen3-27b @ q4_k_m". Let users pass that
    // verbatim: if the text after the last "@" is a known quant preset, strip it
    // from the repo ID and use it as the quantization selection.
    let shorthandQuant: string | undefined;
    const atIdx = effectiveRepoId.lastIndexOf('@');
    if (atIdx > 0) {
      const maybeQuant = effectiveRepoId.slice(atIdx + 1);
      if (QUANT_PRESETS[maybeQuant.toLowerCase()]) {
        effectiveRepoId = effectiveRepoId.slice(0, atIdx);
        shorthandQuant = maybeQuant;
      }
    }

    // An explicit --quant flag always wins over the "@quant" shorthand.
    const quant = opts.quant ?? shorthandQuant;

    // ----- 0.5. Configure proxy if provided --------------------------------
    if (opts.proxy) {
      setProxy(opts.proxy);
      console.log(chalk.dim(`  Using proxy: ${opts.proxy}`));
    }

    // ----- 1. Load & merge config ------------------------------------------
    const fileConfig = await loadConfig();

    // Resolve repo type from --repo-type, --model, or --dataset flags.
    let repoType: RepoType | undefined;
    if (opts.repoType === 'model' || opts.repoType === 'Model') {
      repoType = RepoType.Model;
    } else if (opts.repoType === 'dataset' || opts.repoType === 'Dataset') {
      repoType = RepoType.Dataset;
    } else if (opts.model) {
      repoType = RepoType.Model;
    } else if (opts.dataset) {
      repoType = RepoType.Dataset;
    }

    // Resolve token from --hf-token or --modelscope-token.
    const token = opts.hfToken ?? opts.modelscopeToken ?? opts.token;

    const cliOpts: PullOptions = {
      repoId: effectiveRepoId,
      source: parseSourceChoice(opts.source),
      repoType,
      output: opts.output,
      files: opts.file,
      include: opts.include,
      exclude: opts.exclude,
      token,
      threads: opts.threads,
      // commander's --no-symlinks sets opts.symlinks to false (default true).
      noSymlinks: opts.symlinks === false,
      dryRun: opts.dryRun,
    };

    const config = mergeConfig(fileConfig, cliOpts);

    // ----- 2. Resolve source -----------------------------------------------
    let source = cliOpts.source ?? config.source;

    if (!source) {
      console.log(chalk.dim('  Auto-detecting source...'));
      source = autoDetect(effectiveRepoId);
      console.log(chalk.dim(`  Detected source: ${SourceLabel[source]}\n`));
    }

    // ----- 3. Resolve token ------------------------------------------------
    const resolvedToken = resolveToken(source, cliOpts.token ?? config.token);
    const headers = authHeaders(resolvedToken);

    // ----- 4. Probe & choose best source -----------------------------------
    console.log(chalk.bold('  Probing sources...'));
    const probeResults = await probeAll({ token: resolvedToken });
    const bestSource = chooseBest(probeResults);
    const effectiveSource = source ?? bestSource;

    console.log(chalk.cyan(`  Using source: ${SourceLabel[effectiveSource]}\n`));

    // ----- 5. Resolve repository via adapter --------------------------------
    const adapter = getAdapter(effectiveSource, { token: resolvedToken });

    let repo: ResolvedRepo;
    try {
      repo = await adapter.resolve(
        effectiveRepoId,
        cliOpts.repoType ?? RepoType.Model,
        opts.revision,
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
    const baseFilter = buildFilter({
      files: cliOpts.files,
      include: cliOpts.include,
      exclude: cliOpts.exclude,
    });

    // Combine the base filter with the quant selection if specified. For
    // multimodal (VLM) models this also auto-includes the companion vision
    // file (e.g. mmproj-*.gguf), whose name carries no matching quant tag —
    // without it image recognition in LM Studio / llama.cpp would silently
    // break even though the main model downloaded fine.
    const { filter, companions } = buildQuantSelection(repo.files, baseFilter, quant);

    if (quant) {
      console.log(chalk.dim(`  Quantization filter: ${quant.toUpperCase()}`));
      for (const companion of companions) {
        console.log(chalk.cyan(`  + Vision model companion (auto-included): `) + chalk.dim(companion.path));
      }
      console.log('');
    }

    // ----- 7. Build download plan ------------------------------------------
    const comfyuiRoot = opts.comfyui;
    const lmstudioRoot = opts.lmstudio;

    if (comfyuiRoot) {
      // ComfyUI mode: classify each file and route to correct subdirectory
      console.log(chalk.bold('  ComfyUI mode:') + chalk.cyan(` ${comfyuiRoot}\n`));

      const { buildPlan, executePlan } = await import('../transfer/orchestrator.js');

      // Group files by their ComfyUI classification
      const fileGroups = new Map<string, typeof repo.files>();
      for (const file of repo.files) {
        if (!filter(file)) continue;
        const subdir = classifyModelFile(file.path, repo.id);
        if (!fileGroups.has(subdir)) {
          fileGroups.set(subdir, []);
        }
        fileGroups.get(subdir)!.push(file);
      }

      if (fileGroups.size === 0) {
        console.log(chalk.yellow('\n  No files matched the given filters.'));
        process.exit(0);
      }

      // Display classification summary
      console.log(chalk.bold('  File Classification:'));
      for (const [subdir, files] of fileGroups) {
        const dirPath = getComfyuiModelDir(comfyuiRoot, subdir);
        console.log(chalk.dim(`    ${subdir}/`) + chalk.cyan(` → ${dirPath}`));
        for (const f of files) {
          console.log(chalk.dim(`      ${f.path}`));
        }
      }
      console.log('');

      // Dry-run: the classification summary above is the plan; stop here.
      if (cliOpts.dryRun) {
        console.log(chalk.yellow('  Dry run — no files downloaded.\n'));
        return;
      }

      // Build and execute plans per subdirectory
      let totalDownloaded = 0;
      let totalSkipped = 0;
      let totalFailed = 0;

      for (const [subdir, files] of fileGroups) {
        const outputDir = getComfyuiModelDir(comfyuiRoot, subdir);
        const subRepo = { ...repo, files };
        const plan = await buildPlan(subRepo, outputDir, () => true);

        if (plan.length === 0) continue;

        console.log(chalk.bold(`  Downloading to ${subdir}/...\n`));

        // Calculate total size for progress display
        const totalSize = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);
        const progressDisplay = createProgressDisplay(totalSize);

        const result = await executePlan(plan, adapter, subRepo, {
          threads: cliOpts.threads ?? config.threads,
          headers,
          onFileStart: (item, index, total) => {
            const pct = Math.round(((index + 1) / total) * 100);
            console.log(
              chalk.dim(`  [${index + 1}/${total}] ${pct}% `) +
              truncatePath(item.file.path),
            );
            progressDisplay.setFileInfo(index, total);
          },
          onProgress: (info) => {
            progressDisplay.update(info);
          },
          onFileComplete: (item, _index, _total, status) => {
            progressDisplay.complete(item, status);
          },
        });

        progressDisplay.finish();

        totalDownloaded += result.downloaded;
        totalSkipped += result.skipped;
        totalFailed += result.failed;
      }

      console.log(
        chalk.bold('\n  Summary: ') +
        `${chalk.green(`${totalDownloaded} downloaded`)}  ` +
        `${chalk.dim(`${totalSkipped} skipped`)}  ` +
        `${(totalFailed > 0 ? chalk.red : chalk.dim)(`${totalFailed} failed`)}`,
      );

    } else if (lmstudioRoot !== undefined) {
      // LM Studio mode: download to ~/.lmstudio/models/<repoId> or custom root
      const lmstudioModelDir = lmstudioRoot === true
        ? getLmstudioModelDir(effectiveRepoId)
        : getLmstudioModelDir(effectiveRepoId, lmstudioRoot);

      console.log(chalk.bold('  LM Studio mode:') + chalk.cyan(` ${lmstudioModelDir}\n`));

      const { buildPlan, executePlan } = await import('../transfer/orchestrator.js');
      const plan: DownloadPlanItem[] = await buildPlan(repo, lmstudioModelDir, filter);

      if (plan.length === 0) {
        console.log(chalk.yellow('\n  No files matched the given filters.'));
        process.exit(0);
      }

      // Display plan
      displayPlan(plan, lmstudioModelDir);

      if (cliOpts.dryRun) {
        console.log(chalk.yellow('  Dry run — no files downloaded.\n'));
        return;
      }

      console.log(chalk.bold('  Downloading...\n'));

      // Calculate total size for progress display
      const totalSize = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);
      const progressDisplay = createProgressDisplay(totalSize);

      const result = await executePlan(plan, adapter, repo, {
        threads: cliOpts.threads ?? config.threads,
        headers,
        onFileStart: (item, index, total) => {
          const pct = Math.round(((index + 1) / total) * 100);
          console.log(
            chalk.dim(`  [${index + 1}/${total}] ${pct}% `) +
            truncatePath(item.file.path),
          );
          progressDisplay.setFileInfo(index, total);
        },
        onProgress: (info) => {
          progressDisplay.update(info);
        },
        onFileComplete: (item, _index, _total, status) => {
          progressDisplay.complete(item, status);
        },
      });

      progressDisplay.finish();

      console.log(
        chalk.bold('\n  Summary: ') +
        `${chalk.green(`${result.downloaded} downloaded`)}  ` +
        `${chalk.dim(`${result.skipped} skipped`)}  ` +
        `${(result.failed > 0 ? chalk.red : chalk.dim)(`${result.failed} failed`)}`,
      );

    } else {
      // Standard mode: single output directory
      const outputDir = resolveOutputDir(
        repo.id,
        effectiveSource,
        cliOpts.output,
      );

      // Quick check: count matching files for a useful message.
      const matchedCount = repo.files.filter(filter).length;
      if (matchedCount === 0) {
        console.log(chalk.yellow('\n  No files matched the given filters.'));
        process.exit(0);
      }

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

      // Calculate total size for progress display
      const totalSize = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);
      const progressDisplay = createProgressDisplay(totalSize);

      const result = await executePlan(plan, adapter, repo, {
        threads: cliOpts.threads ?? config.threads,
        headers,
        onFileStart: (item, index, total) => {
          const pct = Math.round(((index + 1) / total) * 100);
          console.log(
            chalk.dim(`  [${index + 1}/${total}] ${pct}% `) +
            truncatePath(item.file.path),
          );
          progressDisplay.setFileInfo(index, total);
        },
        onProgress: (info) => {
          progressDisplay.update(info);
        },
        onFileComplete: (item, _index, _total, status) => {
          progressDisplay.complete(item, status);
        },
      });

      progressDisplay.finish();

      console.log(
        chalk.bold('\n  Summary: ') +
        `${chalk.green(`${result.downloaded} downloaded`)}  ` +
        `${chalk.dim(`${result.skipped} skipped`)}  ` +
        `${(result.failed > 0 ? chalk.red : chalk.dim)(`${result.failed} failed`)}`,
      );

      // ----- 10. Create compatibility symlinks --------------------------------
      // Handle --link option: create symlinks for specific target(s).
      const noSymlinks = cliOpts.noSymlinks || opts.link === 'none';
      if (opts.link && opts.link !== 'none') {
        const linkTarget = opts.link;
        if (linkTarget === 'hf' || linkTarget === 'modelscope' || linkTarget === 'all') {
          await createCompatLinks(outputDir, repo, {
            noSymlinks: false,
            linkTarget,
          });
        } else {
          console.log(chalk.yellow(`  Unknown link target: ${linkTarget}. Use hf, modelscope, or all.`));
        }
      } else {
        await createCompatLinks(outputDir, repo, { noSymlinks });
      }
    }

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
