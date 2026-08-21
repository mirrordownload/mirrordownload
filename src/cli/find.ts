/**
 * Find command for mirror-dl.
 *
 * Queries repository information including available files, sizes, and quantization versions.
 */

import { Command } from 'commander';
import { getAdapter, autoDetect } from '../adapters/registry.js';
import { resolveToken } from '../net/auth.js';
import { setProxy } from '../net/client.js';
import { formatBytes, truncatePath, chalk } from '../lib/format.js';
import { addCommonOptions, parseSourceChoice } from './shared.js';
import { RepoType } from '../lib/types.js';

// ---------------------------------------------------------------------------
// findCommand
// ---------------------------------------------------------------------------

/**
 * Build the `mirror-dl find` sub-command.
 *
 * Queries repository information including:
 * - Repository existence and basic info
 * - Available files and their sizes
 * - Quantization versions (for GGUF models)
 *
 * @returns A configured commander Command.
 */
export function findCommand(): Command {
  const cmd = addCommonOptions(
    new Command('find')
      .description('Query repository information and available quantization versions')
      .argument('[repoId]', 'repository identifier (e.g. meta-llama/Llama-2-7b)')
      .option('-m, --model <MODEL_ID>', 'model repository ID')
      .option('-d, --dataset <DATASET_ID>', 'dataset repository ID')
      .option('--repo-type <type>', 'repository type: model or dataset')
      .option('--revision <rev>', 'specific revision / branch / tag')
      .option('--hf-token <token>', 'Hugging Face authentication token')
      .option('--modelscope-token <token>', 'ModelScope authentication token')
      .option('--json', 'output as JSON'),
    { download: false },
  );

  cmd.action(async (repoId: string | undefined, opts) => {
    // ----- 0. Resolve repo ID from --model or --dataset --------------------
    const effectiveRepoId = repoId ?? opts.model ?? opts.dataset;
    if (!effectiveRepoId) {
      console.error(chalk.red('  Error: repository ID is required.'));
      process.exit(1);
    }

    // ----- 0.5. Configure proxy if provided --------------------------------
    if (opts.proxy) {
      setProxy(opts.proxy);
    }

    // ----- 1. Resolve source -----------------------------------------------
    let source = parseSourceChoice(opts.source);

    if (!source) {
      source = autoDetect(effectiveRepoId);
    }

    // ----- 2. Resolve token ------------------------------------------------
    const token = opts.token ?? opts.hfToken ?? opts.modelscopeToken;
    const resolvedToken = resolveToken(source, token);

    // ----- 3. Resolve repository via adapter --------------------------------
    const adapter = getAdapter(source, { token: resolvedToken });

    let repo;
    try {
      console.log(chalk.dim(`  Querying ${effectiveRepoId} from ${source}...\n`));

      repo = await adapter.resolve(
        effectiveRepoId,
        opts.repoType === 'dataset' ? RepoType.Dataset : RepoType.Model,
        opts.revision,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`  ❌ Repository not found or inaccessible: ${message}`));
      process.exit(1);
    }

    // ----- 4. Display results ----------------------------------------------
    if (opts.json) {
      console.log(JSON.stringify(repo, null, 2));
      return;
    }

    // Repository info
    console.log(chalk.bold('  Repository Info'));
    console.log(`  ${'─'.repeat(60)}`);
    console.log(`  ID:       ${chalk.cyan(repo.id)}`);
    console.log(`  Revision: ${chalk.dim(repo.revision)}`);
    console.log(`  Files:    ${repo.files.length}`);
    console.log(`  ${'─'.repeat(60)}\n`);

    // File list
    const totalSize = repo.files.reduce((sum, f) => sum + (f.size ?? 0), 0);
    console.log(chalk.bold('  Files:'));
    console.log('');

    for (const file of repo.files) {
      const size = file.size !== undefined ? formatBytes(file.size).padStart(12) : '?'.padStart(12);
      const displayPath = truncatePath(file.path, 50);
      console.log(`  ${chalk.dim(size)}  ${displayPath}`);
    }

    console.log('');
    console.log(`  Total: ${formatBytes(totalSize)}`);

    // Quantization detection
    const ggufFiles = repo.files.filter(f => f.path.endsWith('.gguf'));
    if (ggufFiles.length > 0) {
      console.log('\n' + chalk.bold('  Detected Quantization Versions:'));
      console.log('');

      const quantPattern = /(?:Q[0-9]+[K_]?(?:[A-Z_]+)?|F16|F32|FP16|FP32|AWQ|GGUF)/i;
      const quants = new Map<string, typeof ggufFiles>();

      for (const file of ggufFiles) {
        const match = file.path.match(quantPattern);
        if (match) {
          const quant = match[0].toUpperCase();
          if (!quants.has(quant)) {
            quants.set(quant, []);
          }
          quants.get(quant)!.push(file);
        }
      }

      if (quants.size > 0) {
        for (const [quant, files] of quants) {
          const totalQuantSize = files.reduce((sum, f) => sum + (f.size ?? 0), 0);
          console.log(`  ${chalk.cyan(quant.padEnd(12))} ${formatBytes(totalQuantSize).padStart(12)}  ${files.length} file(s)`);
        }
        console.log('');
        console.log(chalk.dim('  Use --quant <type> to download specific version'));
      } else {
        console.log(chalk.dim('  No standard quantization patterns detected'));
      }
    }

    console.log('');
  });

  return cmd;
}
