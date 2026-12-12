# mirrordl

> **国内 AI 模型下载的终极工具** —— 内置镜像源 + 动态连接管理，CDN 波动也能把速度拉满
>
> **支持 MCP：** 不想记命令？把 mirrordl 接入 Claude Desktop 等 AI 客户端，直接告诉 AI“帮我下载这个模型”，AI 就能调用工具完成源探测、文件筛选和断点续传下载。

---

## 简介

mirrordl 是一款专为国内用户打造的 AI 模型高速下载工具。它直接内置 HuggingFace Mirror、ModelScope 等国内镜像源，搭载 **IDM 级自适应并发引擎**：CDN 波动时自动新建连接（8~64 条动态调节），普通工具降速干等，它能把速度拉满。多源并发、断点续传、ComfyUI/LM Studio 一键适配、MCP Server 集成。实测 1000Mbps 带宽跑满 500+ Mbps，是普通单连接下载的 50 倍以上。

---

## 功能亮点（Key Features）

### 🧭 核心能力：动态连接管理

> **国内访问 CDN 经常波动。普通软件一旦波动就降速、干等着，不管它；mirrordl 会实时监测连接质量，动态新建连接，尽可能把速度拉满。**

这是本工具最重要的功能。下载大文件时，普通工具只会开固定数量的连接，CDN 一波动速度就掉下去，恢复全凭运气。mirrordl 内置自适应并发引擎（`@transferx/downloader`），把文件切成 32 MiB 的分块、以 **8~64 条连接并发下载**，并持续自我调节：

| 场景 | 引擎行为 |
|------|----------|
| 某条连接变慢 / CDN 波动 | 吞吐量爬山算法实时监测，发现增加连接能提升 ≥5% 速度，**自动新建连接**，一路加满到上限（64 条） |
| 连接错误率升高（>30%） | **立即收缩连接数**，不在坏连接上浪费时间，稍后自动恢复 |
| 连接稳定、速度已达上限 | 维持当前连接数，不浪费资源 |
| 网络恢复 / 换源 | 每 3 秒评估一次，持续寻找"当前最快的连接数" |

**一句话总结：CDN 有多快，就跑到多快；波动来了，自动加连接补回来。**

### 全部功能一览

| 功能 | 说明 |
|------|------|
| 🧭 **动态连接管理** | 自适应并发引擎，8~64 条连接自动调节，波动不停、提速不止 |
| 🚀 **多源并发** | 同时支持 HuggingFace、HF Mirror、ModelScope 三个源 |
| 🔍 **智能源探测** | `probe` 自动测试各源延迟，优先选择最快的源 |
| ⚡ **多文件并行** | 默认 5 个文件同时下载，可通过 `--threads` 调整 |
| 🔄 **断点续传** | 中断后重新运行自动从字节级断点继续，不浪费进度 |
| 🎨 **ComfyUI 深度优化** | 自动识别 25+ 种模型类型，一键下载到正确子目录 |
| 🤖 **LM Studio 适配** | 一键下载到 `~/.lmstudio/models`，开箱即用 |
| 📦 **灵活文件筛选** | 精确路径、glob 模式、量化类型（GGUF 等）筛选 |
| 🔗 **缓存兼容** | 自动创建符号链接，兼容 HF / ModelScope 缓存目录结构 |
| 🤖 **MCP Server 集成** | 内置 MCP Server，Claude Desktop 等 AI 助手可直接调用 |
| 💬 **AI 自然语言下载** | 配置一次 MCP 后，直接告诉 AI 要下载的模型，无需记忆命令和参数 |
| 🔐 **认证支持** | HF Token、ModelScope Token、环境变量、配置文件 |
| 🌐 **代理支持** | HTTP / HTTPS 代理，配合 Clash 等使用 |

### 🚀 极速下载细节

- **分块并行**：大文件自动切成 32 MiB 分块，8~64 条连接并发下载
- **吞吐量爬山**：新增连接只有在能带来 ≥5% 速度提升时才被采用，杜绝盲目加连接
- **每块独立重试**：单个分块失败自动指数退避重试，不影响其它分块
- **实时时速**：终端显示当前速度、平均速度、进度百分比和预估剩余时间
- **服务器降级**：不支持 Range 请求的服务器自动降级为单流下载

### 实测数据

| 指标 | 优化前 | 优化后 | 提升 |
|------|--------|--------|------|
| 下载速度 | ~10 Mbps | **500+ Mbps** | **50倍** |
| 并发连接数 | 单连接 | 8~64 动态调节 | - |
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
- **当前版本**：1.0.4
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
TransferX Engine (自适应并发引擎，8~64 动态连接)
    ↓
HTTP Client (连接池 + 重试 + 代理)
```

---

## 快速开始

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
不需要你干预。工具的动态连接管理引擎会实时监测吞吐量，发现加连接能提速就自动新建连接（最多 64 条）补回来；如果连接错误率升高则自动收缩，等网络稳定后再恢复。

**Q: 下载到一半断了，需要重新下载吗？**
不需要。重新运行命令即可从字节级断点继续，已下载的分块不会浪费。

**Q: 我的带宽很大，为什么速度还是上不去？**
可能的原因：目标 CDN 本身限速（此时加连接无效，引擎会自动停止加连接）、用了过慢的代理、或者源选择不是最优。可运行 `mirrordl probe` 检查各源延迟，或尝试 `--source hf-mirror` / `--source modelscope`。

**Q: 这个工具和 huggingface-cli 有什么区别？**
huggingface-cli 单连接下载且难以利用镜像源；mirrordl 提供多源、自适应并发、断点续传，并为 ComfyUI / LM Studio 做了路径自动归类，还内置 MCP Server。

**Q: 如何配合代理使用？**
使用 `--proxy http://127.0.0.1:7890` 即可。注意代理本身会成为瓶颈，建议代理带宽大于目标 CDN 带宽。

**Q: 如何让 Claude Desktop 帮我下载模型？**
在 Claude Desktop 配置中添加 MCP Server（见上文"快速开始"），即可通过 `mirrordl_pull` 等工具让 AI 直接执行下载。

---

## 更新日志（Changelog）

### 2026-09-05（最新）

- **修复**：多模态模型按量化筛选时不再丢失配套视觉投影文件 —— 下载 Qwen-VL、MiniCPM-V、Phi-3.5-Vision 等 VLM 的某个量化版本时，自动带上对应的 `mmproj` 视觉文件（多个精度变体只选最优的一个），修复 LM Studio / llama.cpp 下载后无法识别图像的问题
- **新增**：`pull` 支持 `repo@quant` 简写（如 `org/repo@q4_k_m`），与 LM Studio 界面的模型命名一致；显式 `--quant` 参数优先

### 2026-08-15

- **许可变更**：从 MIT 转为 BSL 1.1（商业用户超过 1 万人需付费许可，2030-01-01 后自动转为 Apache 2.0）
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
- **变更日期**：2030-01-01 后自动转为 Apache 2.0

详见 [LICENSE](LICENSE) 文件
