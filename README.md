# Mirror Downloader

> **解决 AI 模型下载难题的终极工具** —— 让国内用户也能畅享全球 AI 模型资源

## 为什么开发这个工具？

### 核心痛点

#### 😤 痛点一：默认无法访问 HuggingFace

HuggingFace 是全球最大的 AI 模型仓库，但在国内：
- 官网 `huggingface.co` 经常无法访问
- 下载速度极慢，甚至完全超时
- 很多工具声称支持环境变量设置镜像源，实际上内部 hardcode 了官方地址

```bash
# 你以为设了环境变量就完事了？
export HF_ENDPOINT=https://hf-mirror.com

# 结果... 依然下载失败或速度极慢 😭
# Error: connect ETIMEDOUT 185.199.108.133:443
```

#### 🐌 痛点二：LM Studio / ComfyUI 默认下载工具极慢

- **LM Studio**：内置下载器单连接速度，1000Mbps 带宽只能跑到 10-50 Mbps
- **ComfyUI**：模型管理器下载速度同样受限
- 原因：单连接下载 + 无法充分利用带宽

#### 🤷 痛点三：模型存放路径不清晰

- **ComfyUI**：模型需要放在特定子目录（checkpoints/loras/controlnet/vae...）
  - 手动分类费时费力
  - 放错位置软件无法识别
- **LM Studio**：需要放在 `~/.lmstudio/models/` 下
  - 用户不知道这个路径在哪
  - 手动创建目录结构麻烦

## 解决方案

Mirror Downloader 一站式解决以上所有痛点：

| 痛点 | 解决方案 |
|------|----------|
| 无法访问 HuggingFace | 直接使用 HF Mirror / ModelScope 镜像源 |
| 下载速度慢 | 32 并发连接 + 5 文件并行，跑满带宽 |
| 路径不清晰 | `--comfyui` / `--lmstudio` 一键下载到正确位置 |

---

## 功能亮点

### 🚀 极速下载

- **多源并发**：同时从 HuggingFace、HF Mirror、ModelScope 多个源下载
- **分块并行**：大文件自动分块，32 个并发连接同时下载，带宽利用率拉满
- **智能探测**：自动测试各源延迟，选择最快的源
- **实时时速**：终端显示当前下载速度、平均速度、进度百分比和预估剩余时间
- **多文件并行**：默认 5 个文件同时下载，可通过 `--threads` 调整

## 实测数据

### 优化前后对比

| 指标 | 优化前 | 优化后 | 提升 |
|------|--------|--------|------|
| 下载速度 | ~10 Mbps | **500+ Mbps** | **50倍** |
| 并发连接数 | 单连接 | 32 连接 | - |
| 多文件并行 | 无 | 5 个文件 | - |

### 用户实测反馈

> **"用这个工具之前只有 10Mbps 左右的下载速度，用了以后到了 500Mbps。CDN 有多快就能下载多快。"**

实测效果（1000Mbps 带宽）：

```
Peak speed: 78.27 MB/s (656 Mbps)
Average speed: 51.76 MB/s (434 Mbps)
```

### 为什么速度提升这么大？

1. **绕过环境变量陷阱**：很多工具声称支持镜像源，实际上 hardcode 了官方地址。本工具直接从镜像源下载。
2. **多连接并行**：单连接速度有限，32 个连接同时下载可以跑满带宽。
3. **智能源选择**：自动探测各源延迟，选择最快的源。

### 🎨 ComfyUI 深度优化

**一键下载，自动分类到正确目录**

ComfyUI 的模型目录结构复杂，手动分类费时费力。Mirror Downloader 内置了智能分类引擎，支持 **25+ 种模型类型**的自动识别：

| 目录 | 识别关键词 | 说明 |
|------|-----------|------|
| `checkpoints` | sd1, sd2, sdxl, flux | 主模型 |
| `loras` | lora, lycoris | LoRA 适配器 |
| `controlnet` | controlnet | ControlNet 模型 |
| `vae` | vae | VAE 模型 |
| `text_encoders` | t5, gemma, llama | 文本编码器 |
| `clip` | clip, clip_vision | CLIP 模型 |
| `embeddings` | embed, ti_ | 嵌入向量 |
| `upscale_models` | esrgan, 4x, 2x | 放大模型 |
| ... | ... | 还有 17+ 种类型 |

**使用方式：**

```bash
# 下载模型并自动分类到 ComfyUI 目录
mirrordl pull black-forest-labs/FLUX.1-dev --comfyui D:\ComfyUI

# 下载时按量化类型筛选
mirrordl pull lmstudio-community/Llama-3-8B-GGUF --comfyui D:\ComfyUI --quant q4_k_m
```

### 🤖 LM Studio 完美适配

**一键下载到 LM Studio 模型目录**

```bash
# 下载模型到 ~/.lmstudio/models（默认路径）
mirrordl pull lmstudio-community/DeepSeek-V4-Flash-0731-GGUF --lmstudio

# 下载到自定义 LM Studio 目录
mirrordl pull meta-llama/Llama-2-7b --lmstudio D:\LMStudio

# 下载特定量化版本
mirrordl pull lmstudio-community/Llama-3-8B-GGUF --lmstudio --quant q4_k_m
```

### 🔍 智能源选择

```bash
# 自动探测最快源
mirrordl probe

# 指定源下载
mirrordl pull Qwen/Qwen2.5-7B-Instruct --source hf-mirror
```

### 📦 灵活的文件筛选

```bash
# 只下载配置文件
mirrordl pull meta-llama/Llama-2-7b --file config.json --file tokenizer.json

# 用 glob 模式筛选
mirrordl pull Qwen/Qwen2.5-7B-Instruct --include "*.safetensors" --exclude "*00002*"

# 量化筛选
mirrordl pull lmstudio-community/Llama-3-8B-GGUF --quant q4_k_m
```

### 🔄 断点续传

下载中断？没关系，重新运行命令会自动从断点继续，不浪费已下载的进度。

### 🔗 缓存兼容

自动创建符号链接，兼容 HuggingFace 和 ModelScope 的缓存目录结构，其他工具可以直接识别已下载的模型。

---

## 快速开始

### 安装

```bash
npm install -g mirror-downloader
```

或直接使用 npx：

```bash
npx mirror-downloader pull Qwen/Qwen2.5-7B-Instruct --source hf-mirror
```

### 基本用法

```bash
# 下载模型（自动选择最快源）
mirrordl pull Qwen/Qwen2.5-7B-Instruct

# 使用 HF Mirror 下载
mirrordl pull meta-llama/Llama-2-7b --source hf-mirror

# 下载到指定目录
mirrordl pull Qwen/Qwen2.5-7B-Instruct --output ./models

# 查询模型信息和量化版本
mirrordl find meta-llama/Llama-2-7b

# 预览下载计划
mirrordl pull Qwen/Qwen2.5-7B-Instruct --dry-run
```

---

## 配置文件

在以下位置创建 `config.toml`：

- **Windows**: `%APPDATA%/mirror-dl/config.toml`
- **Linux**: `~/.config/mirror-dl/config.toml`
- **macOS**: `~/Library/Application Support/mirror-dl/config.toml`

```toml
# 默认下载源
source = "hf-mirror"

# 并发线程数
threads = 4

# HuggingFace Token（可选）
token = "hf_xxxxx"
```

---

## MCP Server 集成

Mirror Downloader 内置 MCP Server，可以与 Claude Desktop 等 AI 助手集成：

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

---

## 完整命令参考

```
mirrordl pull [options] <repoId>

Options:
  -m, --model              作为模型仓库处理
  -d, --dataset            作为数据集仓库处理
  -f, --file <path>        指定下载文件（可重复）
  --include <pattern>      包含匹配的文件（glob 模式，可重复）
  --exclude <pattern>      排除匹配的文件（glob 模式，可重复）
  -q, --quant <type>       量化类型筛选（如 q4_k_m, fp16, awq）
  --comfyui <root>         ComfyUI 根目录（自动分类模型）
  --link <target>          缓存兼容链接（hf, modelscope, all）
  --no-symlinks            跳过创建缓存链接
  --dry-run                预览下载计划
  -t, --threads <n>        并发线程数
  -o, --output <dir>       输出目录
  -s, --source <kind>      下载源（hf, hf-mirror, modelscope）
  --hf-token <token>       HuggingFace Token
  --proxy <url>            HTTP/HTTPS 代理
```

---

## 技术架构

```
CLI (mirrordl pull)
    ↓
Adapter Layer (HuggingFace / HF Mirror / ModelScope)
    ↓
Download Orchestrator (并发控制 + 断点续传)
    ↓
TransferX Engine (多连接并行下载)
    ↓
HTTP Client (连接池 + 重试 + 代理)
```

---

## 许可证

BSL 1.1 (Business Source License 1.1)

- **非商业用途**：免费使用（研究、教育、个人项目）
- **商业用途**：用户超过 1 万人需付费购买商业许可
- **变更日期**：2030-01-01 后自动转为 Apache 2.0

详见 [LICENSE](LICENSE) 文件
