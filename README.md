# mirror-downloader

Intelligent multi-source downloader for model and dataset repositories.

Supports **Hugging Face Hub**, **HF Mirror** (hf-mirror.com), and **ModelScope** — with source probing, resumable downloads, chunked transfers, integrity verification, and cache compatibility links.

## Install

```bash
npm install -g mirror-downloader
```

Or use directly with npx (no install needed):

```bash
npx mirror-downloader probe
npx mirror-downloader pull Qwen/Qwen2.5-0.5B-Instruct
```

## CLI Usage

### Probe sources

Check latency and availability of all upstream sources:

```bash
mirror-dl probe
```

### Pull a repository

Download a model:

```bash
mirror-dl pull Qwen/Qwen2.5-0.5B-Instruct
```

Download a dataset:

```bash
mirror-dl pull SwarmSageGuru/Minist --dataset --source hf
```

Select a specific source:

```bash
mirror-dl pull meta-llama/Llama-2-7b --source hf-mirror
```

Download selected files only:

```bash
mirror-dl pull Qwen/Qwen2.5-0.5B-Instruct --file config.json --file tokenizer.json
```

Filter with globs:

```bash
mirror-dl pull Qwen/Qwen2.5-0.5B-Instruct --include "*.safetensors" --exclude "*00002*"
```

Dry run (show plan without downloading):

```bash
mirror-dl pull Qwen/Qwen2.5-0.5B-Instruct --dry-run
```

### All options

```
mirror-dl pull [options] <repoId>

Options:
  -m, --model              treat as a model repository
  -d, --dataset            treat as a dataset repository
  -f, --file <path>        exact file path to download (repeatable)
  --include <pattern>      glob pattern for files to include (repeatable)
  --exclude <pattern>      glob pattern for files to exclude (repeatable)
  --no-symlinks            skip creating cache compatibility symlinks
  --dry-run                display the download plan without downloading
  -t, --token <string>     authentication token for private repos
  -s, --source <kind>      upstream source (hf, hf-mirror, modelscope)
  --threads <n>            number of concurrent download threads
  -o, --output <dir>       local output directory
```

## MCP Server

mirror-downloader includes a built-in MCP (Model Context Protocol) server for AI assistant integration.

### Tools

| Tool | Description |
|------|-------------|
| `mirror_dl_pull` | Download a model or dataset repository |
| `mirror_dl_probe` | Probe sources for latency and availability |
| `mirror_dl_list_files` | List files in a remote repository |

### Resources

| Resource | Description |
|----------|-------------|
| `mirror://config` | Current configuration |
| `mirror://sources/status` | Source availability status |

### Usage with Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mirror-downloader": {
      "command": "npx",
      "args": ["mirror-downloader", "mcp"]
    }
  }
}
```

## Configuration

Create a config file at:
- **Linux**: `~/.config/mirror-dl/config.toml`
- **macOS**: `~/Library/Application Support/mirror-dl/config.toml`
- **Windows**: `%APPDATA%/mirror-dl/config.toml`

Example:

```toml
threads = 4
token = "hf_xxxxx"
source = "hf"
timeout = 10000
```

## Authentication

Tokens are resolved in this order:
1. CLI flag (`--token`)
2. Environment variable (`HF_TOKEN`, `HUGGING_FACE_HUB_TOKEN`, `MS_TOKEN`, `MODELSCOPE_TOKEN`)
3. Config file

## Features

- **Multi-source**: Hugging Face, HF Mirror, ModelScope
- **Auto-detection**: Automatically selects the best source based on latency
- **Resumable**: Interrupted downloads resume from where they left off
- **Chunked transfer**: Large files are downloaded in parallel chunks
- **Integrity verification**: SHA-256 and MD5 checksum verification
- **File filtering**: Download specific files with exact paths or glob patterns
- **Cache links**: Creates compatibility symlinks for HF/ModelScope cache layouts
- **MCP support**: Built-in MCP server for AI assistant integration

## License

MIT
