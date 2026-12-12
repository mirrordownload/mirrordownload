# mirrordl

> **国内 AI 模型下载的终极工具** —— 内置镜像源 + 动态连接管理，CDN 波动也能把速度拉满
>
> **交给 AI Agent 就行：** 你不需要学这个工具怎么用。让 AI Agent 自己 `npm install` 装好、自己 `mirrordl --help` 读文档，然后直接帮你下载。

---

## 简介

### 🤖 你不需要学习这个工具 —— 让 AI Agent 自己来用

这是 mirrordl 最推荐的用法。**你只要说一句“帮我下载这个模型”，剩下的交给 AI Agent。**

Agent 具备终端操作能力时，可以完全自主完成整套流程：

1. 用 npm 安装：`npm install -g mirrordl`
2. 用 `mirrordl --help` 自己读文档、学会所有命令和参数（help 已写成可直接照抄的示例集）
3. 查询仓库、按量化筛选、选择源、断点续传下载、落到 LM Studio / ComfyUI 的正确目录

**你不需要记住任何参数。** 不用记 `--lmstudio`、`--quant`、`--source`、`--threads` 这些标志，也不用关心镜像源怎么选 —— 这些都在 `--help` 里写清楚了，Agent 自己会读、自己会判断。

```bash
# 你只需要对 Agent 说：
#   "用 mirrordl 帮我下载 lmstudio-community/Qwen4-35B-A3B-GGUF 的 Q4_K_M 版本，放到 LM Studio"
#
# Agent 自己会执行：
npm install -g mirrordl
mirrordl --help
mirrordl pull lmstudio-community/Qwen4-35B-A3B-GGUF --quant q4_k_m --lmstudio --source hf-mirror
```

> **给 Agent 的一句话提示词：** 「先用 `npm install -g mirrordl` 安装，再执行 `mirrordl --help` 阅读用法，然后按我的需求下载。」

`--help` 是这套玩法的关键：根命令给出整体工作流和三个源，各子命令带可直接复制的示例和注意事项，Agent 读完就能正确地用，不需要猜。

### 工具本身

mirrordl 是一款专为国内用户打造的 AI 模型高速下载工具。它直接内置 HuggingFace Mirror、ModelScope 等国内镜像源，搭载 **IDM 级并发引擎**：把文件切成 32 MiB 分块、以最多 8 条连接并发下载，并实时监测吞吐量，在 CDN 波动时自动调整。多源并发、断点续传、ComfyUI/LM Studio 一键适配、MCP Server 集成。实测 1000Mbps 带宽跑满 500+ Mbps，是普通单连接下载的 50 倍以上。

---

## 功能亮点（Key Features）

### 🧭 核心能力：动态连接管理

> **国内访问 CDN 经常波动。普通软件一旦波动就降速、干等着，不管它；mirrordl 会实时监测连接质量，动态新建连接，尽可能把速度拉满。**

这是本工具最重要的功能。下载大文件时，普通工具只会开固定数量的连接，CDN 一波动速度就掉下去，恢复全凭运气。mirrordl 内置并发引擎（`@transferx/downloader`），把文件切成分块，单个文件最多以 **8 条连接并发下载**，并持续自我调节：

| 场景 | 引擎行为 |
|------|----------|
| 某条连接变慢 / CDN 波动 | 吞吐量爬山算法实时监测，发现增加连接能提升 ≥5% 速度才加连接，最高到单文件 8 条 |
| 连接错误率升高（>30%） | **立即收缩连接数**，不在坏连接上浪费时间，稍后自动恢复 |
| 连接稳定、速度已达上限 | 维持当前连接数，不浪费资源 |
| 网络恢复 / 换源 | 每 3 秒评估一次，持续寻找"当前最快的连接数" |
| 链路整体很慢 | **自动缩小分块**，避免单个分块超出传输超时预算而被中断 |

**一句话总结：CDN 有多快，就跑到多快；波动来了，自动调整连接补回来。**

> **关于连接数：** 单个文件的并发上限是 8 条（这是底层 HTTP 连接池的硬上限，`--threads` 超过 8 也不会让单个文件开更多连接）。`--threads` 真正控制的是**同时下载多少个文件**。想提高总吞吐，靠的是多文件并行，而不是给单个文件堆连接。

### 全部功能一览

| 功能 | 说明 |
|------|------|
| 🧭 **动态连接管理** | 自适应并发引擎，单文件最多 8 条连接，按吞吐量和错误率自动调节 |
| 🚀 **多源并发** | 同时支持 HuggingFace、HF Mirror、ModelScope 三个源 |
| 🔍 **智能源探测** | `probe` 自动测试各源延迟，优先选择最快的源 |
| ⚡ **多文件并行** | 默认 5 个文件同时下载，可通过 `--threads` 调整 |
| 🔄 **断点续传** | 中断后重新运行自动从字节级断点继续，不浪费进度 |
| 🎨 **ComfyUI 深度优化** | 自动识别 25+ 种模型类型，一键下载到正确子目录 |
| 🤖 **LM Studio 适配** | 一键下载到 `~/.lmstudio/models`，开箱即用 |
| 📦 **灵活文件筛选** | 精确路径、glob 模式、量化类型（GGUF 等）筛选 |
| 🔗 **缓存兼容** | 自动创建符号链接，兼容 HF / ModelScope 缓存目录结构 |
| 🤖 **MCP Server 集成** | 内置 MCP Server，Claude Desktop 等 AI 助手可直接调用 |
| 💬 **AI Agent 自助下载** | Agent 自己 `npm install` + 读 `--help` 即可上手，无需人工教 |
| 🔐 **认证支持** | HF Token、ModelScope Token、环境变量、配置文件 |
| 🌐 **代理支持** | HTTP / HTTPS 代理，配合 Clash 等使用 |

### 🚀 极速下载细节

- **分块并行**：大文件自动切成分块，单文件最多 8 条连接并发下载
- **分块随带宽自适应**：分块大小按传输超时预算推导，慢速链路用小分块，不会因单块超时而整体失败
- **吞吐量爬山**：新增连接只有在能带来 ≥5% 速度提升时才被采用，杜绝盲目加连接
- **每块独立重试**：单个分块失败自动指数退避重试，不影响其它分块
- **实时时速**：终端显示当前速度、平均速度、进度百分比和预估剩余时间
- **服务器降级**：不支持 Range 请求的服务器自动降级为单流下载

### 实测数据

| 指标 | 优化前 | 优化后 | 提升 |
|------|--------|--------|------|
| 下载速度 | ~10 Mbps | **500+ Mbps** | **50倍** |
| 单文件并发连接数 | 单连接 | 最多 8 条，动态调节 | - |
| 多文件并行 | 无 | 5 个文件 | - |

> **用户实测反馈：** "用这个工具之前只有 10Mbps 左右的下载速度，用了以后到了 500Mbps。CDN 有多快就能下载多快。"

实测效果（1000Mbps 带宽）：

```
Peak speed: 78.27 MB/s (656 Mbps)
Average speed: 51.76 MB/s (434 Mbps)
```

### 🎨 ComfyUI 深度优化

一键下载，自动分类到正确目录。ComfyUI 的模型目录结构复杂，手动分类费时费力。mirrordl 内置智能分类引擎，支持 **25+ 种模型类型**的自动识别：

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

```bash
# 下载模型并自动分类到 ComfyUI 目录
mirrordl pull black-forest-labs/FLUX.1-dev --comfyui D:\ComfyUI

# 下载时按量化类型筛选
mirrordl pull lmstudio-community/Llama-3-8B-GGUF --comfyui D:\ComfyUI --quant q4_k_m
```

### 🤖 LM Studio 完美适配

```bash
# 下载模型到 ~/.lmstudio/models（默认路径）
mirrordl pull lmstudio-community/DeepSeek-V4-Flash-0731-GGUF --lmstudio

# 下载到自定义 LM Studio 目录
mirrordl pull meta-llama/Llama-2-7b --lmstudio D:\LMStudio

# 下载特定量化版本（支持 repo@quant 简写，与 LM Studio 界面命名一致）
mirrordl pull lmstudio-community/Llama-3-8B-GGUF --lmstudio --quant q4_k_m
mirrordl pull Qwen/Qwen2.5-VL-7B-Instruct-GGUF@q4_k_m --lmstudio

# 多模态模型（Qwen-VL、MiniCPM-V 等）：按量化筛选时会自动带上配套的视觉投影文件
# （mmproj-*.gguf），LM Studio / llama.cpp 的图像识别开箱即用，不会只下载主体
```

---

## 项目状态

- **状态**：开发中（核心功能已完成，处于持续迭代优化阶段）
- **当前版本**：1.0.6
- **支持平台**：Windows / Linux / macOS（需要 Node.js ≥ 18）

---

## 技术栈

| 组件 | 用途 |
|------|------|
| TypeScript / Node.js | 开发语言与运行时 |
| `@transferx/downloader` | IDM 级自适应并发下载引擎（分块、断点续传、动态连接管理） |
| `undici` | HTTP 客户端（连接池、Keep-Alive、代理） |
| `commander` | CLI 参数解析 |
| `@modelcontextprotocol/sdk` | MCP Server 集成 |
| `glob` / `zod` | 文件筛选 / 参数校验 |
| `tsup` | TypeScript 构建 |

### 技术架构

```
CLI (mirrordl pull)
    ↓
Adapter Layer (HuggingFace / HF Mirror / ModelScope)
    ↓
Download Orchestrator (并发控制 + 断点续传)
    ↓
TransferX Engine (分块并发引擎，单文件最多 8 连接)
    ↓
HTTP Client (连接池 + 重试 + 代理)
```

---

## 快速开始

### 给 AI Agent 用（推荐）

把下面这段直接交给任何一个能执行命令的 Agent，它就能自己完成安装、学习和下载：

> 用 `npm install -g mirrordl` 安装，然后执行 `mirrordl --help` 阅读用法，再帮我下载我指定的模型。

Agent 的实际动作序列：

```bash
npm install -g mirrordl     # 1. 安装
mirrordl --help             # 2. 读根帮助：命令列表、三个源、快速上手示例
mirrordl pull --help        # 3. 读子命令帮助：全部参数、可复制示例、注意事项
mirrordl find <repoId>      # 4. 确认仓库里有哪些文件和量化版本
mirrordl pull <repoId> --lmstudio --quant q4_k_m --source hf-mirror   # 5. 下载
```

为什么这样就够了：`--help` 不是只列参数名，而是包含**可直接照抄的示例**（LM Studio / ComfyUI / dry-run / 列出量化版本）、**每个选项的真实语义**（比如 `--threads` 实际控制并发文件数、单文件最多 8 连接）、以及**断点续传和跳过已完成文件的规则**。Agent 读完不需要猜，也不需要人来教。

### 安装

```bash
npm install -g mirrordl
```

或直接使用 npx（无需安装）：

```bash
npx mirrordl pull Qwen/Qwen2.5-7B-Instruct --source hf-mirror
```

### 基本用法

```bash
# 下载模型（自动探测并选择最快源）
mirrordl pull Qwen/Qwen2.5-7B-Instruct

# 使用 HF Mirror 下载（国内推荐）
mirrordl pull meta-llama/Llama-2-7b --source hf-mirror

# 下载到指定目录
mirrordl pull Qwen/Qwen2.5-7B-Instruct --output ./models

# 查询模型信息和量化版本
mirrordl find meta-llama/Llama-2-7b

# 预览下载计划（不实际下载）
mirrordl pull Qwen/Qwen2.5-7B-Instruct --dry-run

# 探测各源延迟，选出最快源
mirrordl probe
```

### 配置文件

在以下位置创建 `config.toml`：

- **Windows**: `%APPDATA%/mirrordl/config.toml`
- **Linux**: `~/.config/mirrordl/config.toml`
- **macOS**: `~/Library/Application Support/mirrordl/config.toml`

```toml
# 默认下载源
source = "hf-mirror"

# 并发线程数
threads = 4

# HuggingFace Token（可选）
token = "hf_xxxxx"
```

### MCP：把下载工具交给 AI

mirrordl 原生支持 MCP（Model Context Protocol）。配置一次后，你可以把这个工具直接交给 Claude Desktop 等 AI 客户端，用自然语言完成下载，不需要记住 `pull`、`--source`、`--include` 等命令参数。

例如，你可以直接对 AI 说：

> 帮我从国内速度最快的源下载 `Qwen/Qwen2.5-7B-Instruct`，只下载 GGUF 的 `q4_k_m` 量化版本，保存到 `D:\Models`。

AI 可以调用 mirrordl 的 MCP 工具完成：

- 探测 Hugging Face、HF Mirror、ModelScope 的可用性和延迟
- 解析模型或数据集仓库并列出文件
- 按文件名、glob 模式或量化类型筛选下载内容
- 执行多文件并行、断点续传和低速自动恢复
- 返回下载数量、总大小和输出目录

#### Claude Desktop 配置

将下面内容加入 Claude Desktop 的 MCP 配置文件：

```json
{
  "mcpServers": {
    "mirrordl": {
      "command": "npx",
      "args": ["mirrordl", "mcp"]
    }
  }
}
```

如果你已经全局安装了包，也可以直接使用：

```json
{
  "mcpServers": {
    "mirrordl": {
      "command": "mirrordl",
      "args": ["mcp"]
    }
  }
}
```

配置完成后重启 Claude Desktop，在对话中直接提出下载需求即可。需要私有仓库认证时，将 token 写入本机 `config.toml` 或通过客户端配置传入，不要把 token 写进公开文档或提交到 Git。

---

## API 参考

### `mirrordl pull`

下载模型或数据集仓库。

```
mirrordl pull [options] [repoId]
```

| 参数 | 说明 |
|------|------|
| `-m, --model <MODEL_ID>` | 模型仓库 ID |
| `-d, --dataset <DATASET_ID>` | 数据集仓库 ID |
| `--repo-type <type>` | 仓库类型：model 或 dataset |
| `--revision <rev>` | 指定 revision / 分支 / tag |
| `-f, --file <path>` | 精确下载指定文件（可重复） |
| `--include <pattern>` | glob 模式包含文件（可重复） |
| `--exclude <pattern>` | glob 模式排除文件（可重复） |
| `-q, --quant <type>` | 量化版本筛选（q4_k_m, fp16, awq, gguf）。多模态模型会自动带上配套的视觉投影文件（mmproj），无需手动指定 |
| `--list-quant` | 列出所有可用量化预设 |
| `--link <target>` | 缓存符号链接：hf / modelscope / all |
| `--hf-token <token>` | HuggingFace Token |
| `--modelscope-token <token>` | ModelScope Token |
| `--token <string>` | 私有仓库认证 Token |
| `--no-symlinks` | 跳过创建缓存兼容链接 |
| `--comfyui <root>` | ComfyUI 根目录（自动分类模型） |
| `--lmstudio [root]` | LM Studio 模式（默认 `~/.lmstudio/models`） |
| `--dry-run` | 预览下载计划，不实际下载 |
| `-s, --source <kind>` | 下载源：hf / hf-mirror / modelscope |
| `-t, --threads <n>` | 并发文件数 |
| `-o, --output <dir>` | 输出目录 |
| `--proxy <url>` | HTTP/HTTPS 代理 |
| `-h, --help` | 帮助 |

### `mirrordl find`

查询模型信息和量化版本。

```
mirrordl find [options] [repoId]
```

| 参数 | 说明 |
|------|------|
| `-m, --model <MODEL_ID>` | 模型仓库 ID |
| `-d, --dataset <DATASET_ID>` | 数据集仓库 ID |
| `--repo-type <type>` | 仓库类型：model 或 dataset |
| `--revision <rev>` | 指定 revision / 分支 / tag |
| `--hf-token <token>` | HuggingFace Token |
| `--modelscope-token <token>` | ModelScope Token |
| `--json` | 以 JSON 输出 |
| `--token <string>` | 私有仓库认证 Token |
| `-s, --source <kind>` | 下载源：hf / hf-mirror / modelscope |
| `--proxy <url>` | HTTP/HTTPS 代理 |
| `-h, --help` | 帮助 |

### `mirrordl probe`

探测各源延迟和可用性。

```
mirrordl probe [options]
```

| 参数 | 说明 |
|------|------|
| `--timeout <ms>` | 每个探测请求的超时时间，默认 5000ms |
| `--token <string>` | 私有仓库认证 Token |
| `-s, --source <kind>` | 仅探测指定下载源 |
| `--proxy <url>` | HTTP/HTTPS 代理 |
| `-h, --help` | 帮助 |

### `mirrordl mcp`

启动 MCP stdio Server（供 MCP 客户端调用）。使用 `mirrordl --help` 查看全部命令；分别执行 `mirrordl <command> --help` 查看该命令的完整选项。

### MCP 工具

| 工具 | 说明 |
|------|------|
| `mirrordl_pull` | 下载模型或数据集 |
| `mirrordl_probe` | 探测源延迟和可用性 |
| `mirrordl_list_files` | 列出仓库中的文件 |

---

## 联系方式

📧 **mirrordownload@163.com**

---

## 常见问题（FAQ）

**Q: 为什么设置了 HF_ENDPOINT 环境变量，下载还是慢或失败？**
很多工具声称支持镜像源，实际上内部 hardcode 了官方地址，环境变量只对部分功能生效。mirrordl 直接内置 HF Mirror / ModelScope 适配器，从源头绕开这个问题。

**Q: CDN 波动导致速度骤降怎么办？**
不需要你干预。引擎会实时监测吞吐量，发现加连接能提速就加（单文件最多 8 条）补回来；如果连接错误率升高则自动收缩，等网络稳定后再恢复。链路整体很慢时，分块会自动缩小，避免单块超时导致整个下载失败。

**Q: 下载到一半断了，需要重新下载吗？**
不需要。重新运行命令即可从字节级断点继续，已下载的分块不会浪费。

**Q: 我把 `--threads` 调到 64 了，为什么单个文件还是不快？**
因为单个文件的并发上限就是 8 条连接，这是底层 HTTP 连接池的硬上限，调再大也不会给单个文件开更多连接。`--threads` 真正影响的是**同时下载多少个文件**。如果你在下一个分成多个文件的仓库（比如 Q8_0 分成 2 个分片），提高 `--threads` 才有意义；单文件下载时它不起作用。

**Q: 我的带宽很大，为什么速度还是上不去？**
可能的原因：目标 CDN 本身限速（此时加连接无效，引擎会自动停止加连接）、用了过慢的代理、或者源选择不是最优。可运行 `mirrordl probe` 检查各源延迟，或尝试 `--source hf-mirror` / `--source modelscope`。

**Q: 这个工具和 huggingface-cli 有什么区别？**
huggingface-cli 单连接下载且难以利用镜像源；mirrordl 提供多源、分块并发、断点续传，并为 ComfyUI / LM Studio 做了路径自动归类，还内置 MCP Server。

**Q: 如何配合代理使用？**
使用 `--proxy http://127.0.0.1:7890` 即可。注意代理本身会成为瓶颈，建议代理带宽大于目标 CDN 带宽。

**Q: 如何让 AI 帮我下载模型？**
两种方式：① 直接让能执行命令的 Agent 用 CLI（`npm install -g mirrordl` + `mirrordl --help`，见上文"给 AI Agent 用"）；② 如果你的 AI 客户端支持 MCP，把 MCP Server 配置进去（见上文），即可通过 `mirrordl_pull` 等工具让 AI 直接执行下载。

---

## 更新日志（Changelog）

### 1.0.6（最新）

本版修复两个会**静默损坏下载结果或严重拖慢速度**的缺陷，并让默认配置直接跑满带宽 —— 不需要用户调任何参数。

**修复：残缺文件被误判为"已完成"**

- **现象**：下载中断后重新运行，工具报告 `Skipped` 并提示成功，但文件内容其实是残缺的。实测一个 36.77 GiB 的仓库，三个文件的**大小全部正确、SHA-256 全部错误**。
- **根因**：引擎在传输前会用 `ftruncate` 把输出文件**预分配**成完整大小，所以中断后文件大小就已经等于目标值。而跳过逻辑只比较文件大小，于是把预分配的空壳判定为"下载完成"。这会在无任何报错的情况下交付一个损坏的模型。
- **修复方式**：跳过前额外检查续传会话记录 —— 只要存在未完成（running / paused / cancelled / failed）的会话，就不再跳过，强制续传。若会话目录无法读取，则**保守地判定为未完成**（宁可多下一点，也不交付损坏文件）。

**修复：`--threads` 同时限制了单文件连接数，导致带宽用不满**

- **现象**：`--threads 3` 下载三个分片时，实测只建立了 7 条连接，速度约 5 MiB/s，远低于同一个源此前的 118 MiB/s。
- **根因**：`--threads` 被复用成了两个含义 —— 既是"同时下载几个文件"，又被当成"每个文件开几条连接"。于是 3 个文件 × 3 条 = 约 9 条连接，而不是 3 × 8 = 24 条。
- **修复方式**：`--threads` 现在**只**控制并行文件数；每个文件恒定使用满 8 条连接的池。默认并行文件数从 5 提升到 8，**不传任何参数即自动拉满**。

**性能效果**

| 指标 | 修复前 | 修复后 |
|------|--------|--------|
| 实测连接数（3 分片） | 7 | 8（单文件池已满） |
| 实测速度 | 2.5–11 MiB/s | 26.28 MiB/s |

**测试**

- 新增回归守卫：残缺文件不得被跳过（并断言重下后字节正确）、`--threads` 不得限制单文件连接数（实测启动瞬间并发流数）、`--threads` 默认值。总计 33 项测试全部通过。
- 两个新测试都经过反向验证：在修复前的代码上会失败并给出准确诊断，确认它们真正锁住了缺陷。

### 1.0.5

本版主要修复一个**在大文件慢速链路下会导致下载中断**的传输缺陷，并把 CLI 帮助补全到"Agent 读完就能用"的程度。

**修复：慢速链路下大文件下载被中断**

- **现象**：下载大文件（如 33 GiB 的 GGUF）时，若 CDN 波动导致速度骤降，会看到 `This operation was aborted` 并中断。此时文件已被预分配成完整大小，重跑会被误判为"已完成"而直接跳过，得到一个内容不完整的文件。
- **根因一**：分块大小与传输超时是硬编码死配比（32 MiB 分块 / 120 秒超时）。这意味着单连接必须持续 ≥273 KiB/s 才能传完一个分块；实测崩溃时降到了约 159 KiB/s，单个分块需要 206 秒，**结构性必然失败**。
- **根因二**：并发数（`--threads`）可以远超底层连接池的真实上限 8 条，多出来的分块只是在排队，而排队时间**照样计入**分块的传输超时预算。
- **修复方式**：① 分块大小改为按超时预算推导（120 秒预算对应 7 MiB 分块），把最低可持续速度从 273 KiB/s 降到 60 KiB/s，慢速链路自动用小分块而不是整体失败；② 并发数钳制到真实的 8 条连接上限，不再让分块无效排队。
- **附带改进**：裸的 `This operation was aborted` 现在会被改写成可操作的超时说明（`TransferTimeoutError`），不再是难以定位的 `unknown` 类别。

**文档：面向 AI Agent 自助使用**

- README 简介新增专门小节，说明"不需要学习这个工具"：让 Agent 自己 `npm install -g mirrordl`、自己 `mirrordl --help` 读文档，然后直接下载。
- `--help` 全面补全：根命令新增 Quick start 与三个源的说明；`pull` 新增可复制示例（LM Studio / ComfyUI / dry-run / `--list-quant`）和 Notes（断点续传、跳过已完成、`repo@quant` 简写、视觉模型自动带 mmproj）；`--threads` 明确标注单文件最多 8 连接的硬上限；`mcp` 说明其由 MCP 客户端拉起。
- README 中所有"8~64 条连接动态调节"的表述已修正为真实行为（单文件最多 8 条，`--threads` 实际控制并发文件数），并补充 FAQ 说明。

**测试**

- 新增 4 项回归守卫（并发钳制、分块/超时配比、慢速链路分块收缩）与 4 项 help 完整性断言，总计 30 项测试全部通过。

### 2026-09-05

- **修复**：多模态模型按量化筛选时不再丢失配套视觉投影文件 —— 下载 Qwen-VL、MiniCPM-V、Phi-3.5-Vision 等 VLM 的某个量化版本时，自动带上对应的 `mmproj` 视觉文件（多个精度变体只选最优的一个），修复 LM Studio / llama.cpp 下载后无法识别图像的问题
- **新增**：`pull` 支持 `repo@quant` 简写（如 `org/repo@q4_k_m`），与 LM Studio 界面的模型命名一致；显式 `--quant` 参数优先

### 2026-08-15

- **许可变更**：从 MIT 转为 BSL 1.1（商业用户超过 1 万人需付费许可，2035-01-01 后自动转为 Apache 2.0）
- **文档完善**：README / 官网首页补充"动态连接管理"核心功能说明

### 历史更新

- `feat` 新增 `find` 命令，可查询模型信息和量化版本
- `feat` 新增 LM Studio 支持（`--lmstudio` 选项）
- `feat` 新增实时下载速度显示，优化下载性能
- `feat` 默认并行下载文件数提升到 5，并补充实测数据
- `docs` 官网首页重排版，新增 4 大痛点和完整命令参考
- `fix` 修复代码块换行 / 缩进显示问题

---

## 许可证

BSL 1.1 (Business Source License 1.1)

- **非商业用途**：免费使用（研究、教育、个人项目）
- **商业用途**：用户超过 1 万人需付费购买商业许可
- **变更日期**：2035-01-01 后自动转为 Apache 2.0

详见 [LICENSE](LICENSE) 文件
