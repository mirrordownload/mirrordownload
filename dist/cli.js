#!/usr/bin/env node
import { ProxyAgent, Pool } from 'undici';
import { readFileSync, existsSync } from 'fs';
import path6, { join, dirname } from 'path';
import os2, { homedir } from 'os';
import chalk from 'chalk';
import fs2, { stat, mkdir } from 'fs/promises';
import toml from 'toml';
import { ResumeStore, DownloadTask, DownloadEngine } from '@transferx/downloader';
import { createHash } from 'crypto';
import { z } from 'zod';
import { fileURLToPath } from 'url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Command } from 'commander';

var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/lib/types.ts
var SourceLabel;
var init_types = __esm({
  "src/lib/types.ts"() {
    SourceLabel = {
      ["hf" /* Hf */]: "Hugging Face",
      ["hf-mirror" /* HfMirror */]: "HF Mirror",
      ["modelscope" /* ModelScope */]: "ModelScope"
    };
  }
});
function setProxy(proxyUrl) {
  globalProxyUrl = proxyUrl;
  for (const pool of pools.values()) {
    pool.close();
  }
  pools.clear();
  closeProxyAgent();
}
function getProxy() {
  return globalProxyUrl;
}
function proxyFetch(input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  return fetch(input, {
    ...init,
    dispatcher: getPool(url)
  });
}
function closeProxyAgent() {
  if (proxyAgent) {
    proxyAgent.close();
    proxyAgent = void 0;
  }
}
function getPool(url) {
  if (globalProxyUrl) {
    if (!proxyAgent) {
      proxyAgent = new ProxyAgent({
        uri: globalProxyUrl,
        connect: { timeout: 1e4 }
      });
    }
    return proxyAgent;
  }
  const origin = new URL(url).origin;
  let pool = pools.get(origin);
  if (!pool) {
    pool = new Pool(origin, {
      keepAliveTimeout: 3e4,
      keepAliveMaxTimeout: 6e4,
      connections: 16,
      pipelining: 1,
      headersTimeout: 3e4
    });
    pools.set(origin, pool);
  }
  return pool;
}
function backoffDelay(attempt) {
  return BACKOFF_BASE_MS * 2 ** attempt + Math.random() * 200;
}
function isRetryable(status) {
  return status === 429 || status >= 500;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function mirrorFetch(url, opts) {
  const maxRetries = opts?.maxRetries ?? DEFAULT_MAX_RETRIES;
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts?.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    if (opts?.signal) {
      opts.signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const dispatcher = getPool(url);
      const response = await fetch(url, {
        method: opts?.method ?? "GET",
        headers: opts?.headers,
        signal: controller.signal,
        dispatcher
      });
      if (response.ok || !isRetryable(response.status)) {
        return response;
      }
      if (attempt < maxRetries) {
        const retryAfter = response.headers.get("Retry-After");
        const waitMs = retryAfter ? Number(retryAfter) * 1e3 : backoffDelay(attempt);
        await sleep(waitMs);
        continue;
      }
      return response;
    } catch (err) {
      lastError = err;
      if (err instanceof DOMException && err.name === "AbortError" && opts?.signal?.aborted) {
        throw err;
      }
      if (attempt < maxRetries) {
        await sleep(backoffDelay(attempt));
        continue;
      }
    } finally {
      clearTimeout(timeoutId);
      opts?.signal?.removeEventListener("abort", onAbort);
    }
  }
  throw lastError ?? new Error(`Failed to fetch ${url} after ${maxRetries + 1} attempts`);
}
async function headRequest(url, opts) {
  const res = await mirrorFetch(url, {
    method: "HEAD",
    headers: opts?.headers,
    signal: opts?.signal
  });
  const cl = res.headers.get("Content-Length");
  const ar = res.headers.get("Accept-Ranges");
  const ct = res.headers.get("Content-Type");
  return {
    status: res.status,
    contentLength: cl ? Number(cl) : void 0,
    acceptRanges: ar === "bytes",
    contentType: ct ?? void 0
  };
}
function closePool() {
  for (const pool of pools.values()) {
    pool.close();
  }
  pools.clear();
  closeProxyAgent();
}
var DEFAULT_TIMEOUT_MS, DEFAULT_MAX_RETRIES, BACKOFF_BASE_MS, globalProxyUrl, proxyAgent, pools;
var init_client = __esm({
  "src/net/client.ts"() {
    DEFAULT_TIMEOUT_MS = 3e4;
    DEFAULT_MAX_RETRIES = 3;
    BACKOFF_BASE_MS = 500;
    pools = /* @__PURE__ */ new Map();
  }
});
function loadConfigFile() {
  if (cachedConfig !== null) return cachedConfig;
  const configPath = join(homedir(), ".mirrordl", "config.toml");
  if (!existsSync(configPath)) {
    cachedConfig = {};
    return cachedConfig;
  }
  try {
    const raw = readFileSync(configPath, "utf-8");
    const config = {};
    let currentSection = null;
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const sectionMatch = trimmed.match(/^\[([^\]]+)\]$/);
      if (sectionMatch) {
        currentSection = sectionMatch[1];
        continue;
      }
      const kvMatch = trimmed.match(/^(\w+)\s*=\s*"([^"]*)"$/);
      if (kvMatch && currentSection) {
        const key = kvMatch[1];
        const value = kvMatch[2];
        if (currentSection === "huggingface" && key === "token") {
          config.huggingface = value;
        } else if (currentSection === "modelscope" && key === "token") {
          config.modelscope = value;
        }
      }
    }
    cachedConfig = config;
  } catch {
    cachedConfig = {};
  }
  return cachedConfig;
}
function resolveToken(source, cliToken) {
  if (cliToken) return cliToken;
  const envVars = ENV_MAP[source];
  for (const envVar of envVars) {
    const val = process.env[envVar];
    if (val) return val;
  }
  const config = loadConfigFile();
  const configKey = CONFIG_KEY_MAP[source];
  return config[configKey];
}
function authHeaders(token) {
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}
function msAuthHeaders(token) {
  const headers = {
    "Content-Type": "application/json",
    "X-Request-Id": crypto.randomUUID()
  };
  if (token) {
    headers["X-ModelScope-Token"] = token;
  }
  return headers;
}
var ENV_MAP, CONFIG_KEY_MAP, cachedConfig;
var init_auth = __esm({
  "src/net/auth.ts"() {
    init_types();
    ENV_MAP = {
      ["hf" /* Hf */]: ["HF_TOKEN", "HUGGING_FACE_HUB_TOKEN"],
      ["hf-mirror" /* HfMirror */]: ["HF_TOKEN", "HUGGING_FACE_HUB_TOKEN"],
      ["modelscope" /* ModelScope */]: ["MS_TOKEN", "MODELSCOPE_TOKEN"]
    };
    CONFIG_KEY_MAP = {
      ["hf" /* Hf */]: "huggingface",
      ["hf-mirror" /* HfMirror */]: "huggingface",
      ["modelscope" /* ModelScope */]: "modelscope"
    };
    cachedConfig = null;
  }
});

// src/net/probe.ts
async function probeSource(kind, opts) {
  const url = PROBE_URLS[kind];
  const controller = new AbortController();
  const timeoutMs = opts?.timeout ?? 5e3;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const start = performance.now();
    const result = await headRequest(url, {
      headers: authHeaders(opts?.token),
      signal: controller.signal
    });
    const latencyMs = Math.round(performance.now() - start);
    return {
      source: kind,
      latencyMs,
      available: result.status >= 200 && result.status < 400
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      source: kind,
      latencyMs: null,
      available: false,
      error: message
    };
  } finally {
    clearTimeout(timer);
  }
}
async function probeAll(opts) {
  return Promise.all(ALL_SOURCES.map((kind) => probeSource(kind, opts)));
}
function chooseBest(results) {
  const available = results.filter((r) => r.available);
  if (available.length === 0) return "hf" /* Hf */;
  const hf = available.find((r) => r.source === "hf" /* Hf */);
  if (hf && hf.latencyMs !== null && hf.latencyMs <= HF_PREFER_THRESHOLD_MS) {
    return "hf" /* Hf */;
  }
  const withLatency = available.filter((r) => r.latencyMs !== null);
  if (withLatency.length === 0) return "hf" /* Hf */;
  withLatency.sort((a, b) => a.latencyMs - b.latencyMs);
  return withLatency[0].source;
}
var PROBE_URLS, HF_PREFER_THRESHOLD_MS, ALL_SOURCES;
var init_probe = __esm({
  "src/net/probe.ts"() {
    init_types();
    init_client();
    init_auth();
    PROBE_URLS = {
      ["hf" /* Hf */]: "https://huggingface.co",
      ["hf-mirror" /* HfMirror */]: "https://hf-mirror.com",
      ["modelscope" /* ModelScope */]: "https://modelscope.cn"
    };
    HF_PREFER_THRESHOLD_MS = 200;
    ALL_SOURCES = [
      "hf" /* Hf */,
      "hf-mirror" /* HfMirror */,
      "modelscope" /* ModelScope */
    ];
  }
});
function formatBytes(bytes) {
  if (bytes < 0) {
    return `-${formatBytes(-bytes)}`;
  }
  if (bytes === 0) {
    return "0 B";
  }
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    BYTE_UNITS.length - 1
  );
  const value = bytes / 1024 ** exponent;
  const unit = BYTE_UNITS[exponent];
  if (exponent === 0) {
    return `${bytes} ${unit}`;
  }
  return `${value.toFixed(2)} ${unit}`;
}
function formatDuration(ms) {
  if (ms < 0) {
    return `-${formatDuration(-ms)}`;
  }
  if (ms === 0) {
    return "0ms";
  }
  const parts = [];
  const totalSeconds = Math.floor(ms / 1e3);
  const remainingMs = ms % 1e3;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds % 3600 / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    parts.push(`${hours}h`);
  }
  if (minutes > 0) {
    parts.push(`${minutes}m`);
  }
  if (seconds > 0) {
    parts.push(`${seconds}s`);
  }
  if (parts.length === 0 || parts.length === 1 && parts[0] === "0s") {
    return `${remainingMs}ms`;
  }
  return parts.join(" ");
}
function truncatePath(p, maxLen = DEFAULT_MAX_LEN) {
  if (p.length <= maxLen) {
    return p;
  }
  const available = maxLen - 1;
  const tailLen = Math.min(available, Math.floor(available * 0.7));
  const headLen = available - tailLen;
  const head = p.slice(0, headLen);
  const tail = p.slice(p.length - tailLen);
  return `${head}\u2026${tail}`;
}
function formatSpeed(bytesPerSecond) {
  if (bytesPerSecond < 0) {
    return `-${formatSpeed(-bytesPerSecond)}`;
  }
  if (bytesPerSecond === 0) {
    return "0 B/s";
  }
  const exponent = Math.min(
    Math.floor(Math.log(bytesPerSecond) / Math.log(1024)),
    BYTE_UNITS.length - 1
  );
  const value = bytesPerSecond / 1024 ** exponent;
  const unit = BYTE_UNITS[exponent];
  return `${value.toFixed(2)} ${unit}/s`;
}
var BYTE_UNITS, DEFAULT_MAX_LEN;
var init_format = __esm({
  "src/lib/format.ts"() {
    BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];
    DEFAULT_MAX_LEN = 60;
  }
});
async function findConfigFile() {
  for (const dir of CONFIG_DIRS) {
    for (const name of CONFIG_FILE_NAMES) {
      const filePath = path6.join(dir, `${name}.toml`);
      try {
        const raw = await fs2.readFile(filePath, "utf-8");
        const parsed = toml.parse(raw);
        return normalizeConfig(parsed);
      } catch (err) {
        if (typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT") {
          continue;
        }
        console.warn(`Warning: failed to read config at ${filePath}:`, err);
      }
    }
  }
  return null;
}
function normalizeConfig(raw) {
  const config = {};
  if (typeof raw.threads === "number") {
    config.threads = raw.threads;
  }
  if (typeof raw.cacheDir === "string") {
    config.cacheDir = raw.cacheDir;
  }
  if (typeof raw.token === "string") {
    config.token = raw.token;
  }
  if (typeof raw.source === "string") {
    config.source = raw.source;
  }
  if (typeof raw.timeout === "number") {
    config.timeout = raw.timeout;
  }
  return config;
}
async function loadConfig() {
  const fileConfig = await findConfigFile();
  return fileConfig ?? {};
}
function mergeConfig(file, cli) {
  const merged = { ...file };
  if (cli.threads !== void 0) {
    merged.threads = cli.threads;
  }
  if (cli.source !== void 0) {
    merged.source = cli.source;
  }
  if (cli.token !== void 0) {
    merged.token = cli.token;
  }
  return merged;
}
var APP_NAME, CONFIG_DIRS, CONFIG_FILE_NAMES;
var init_config = __esm({
  "src/lib/config.ts"() {
    APP_NAME = "mirrordl";
    CONFIG_DIRS = (() => {
      const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
      const platform = process.platform;
      if (platform === "win32") {
        const appData = process.env.APPDATA ?? path6.join(home, "AppData", "Roaming");
        return [path6.join(appData, APP_NAME)];
      }
      if (platform === "darwin") {
        return [path6.join(home, "Library", "Application Support", APP_NAME)];
      }
      const xdg = process.env.XDG_CONFIG_HOME ?? path6.join(home, ".config");
      return [path6.join(xdg, APP_NAME)];
    })();
    CONFIG_FILE_NAMES = ["config"];
  }
});

// node_modules/balanced-match/dist/esm/index.js
var balanced, maybeMatch, range;
var init_esm = __esm({
  "node_modules/balanced-match/dist/esm/index.js"() {
    balanced = (a, b, str) => {
      const ma = a instanceof RegExp ? maybeMatch(a, str) : a;
      const mb = b instanceof RegExp ? maybeMatch(b, str) : b;
      const r = ma !== null && mb != null && range(ma, mb, str);
      return r && {
        start: r[0],
        end: r[1],
        pre: str.slice(0, r[0]),
        body: str.slice(r[0] + ma.length, r[1]),
        post: str.slice(r[1] + mb.length)
      };
    };
    maybeMatch = (reg, str) => {
      const m = str.match(reg);
      return m ? m[0] : null;
    };
    range = (a, b, str) => {
      let begs, beg, left, right = void 0, result;
      let ai = str.indexOf(a);
      let bi = str.indexOf(b, ai + 1);
      let i = ai;
      if (ai >= 0 && bi > 0) {
        if (a === b) {
          return [ai, bi];
        }
        begs = [];
        left = str.length;
        while (i >= 0 && !result) {
          if (i === ai) {
            begs.push(i);
            ai = str.indexOf(a, i + 1);
          } else if (begs.length === 1) {
            const r = begs.pop();
            if (r !== void 0)
              result = [r, bi];
          } else {
            beg = begs.pop();
            if (beg !== void 0 && beg < left) {
              left = beg;
              right = bi;
            }
            bi = str.indexOf(b, i + 1);
          }
          i = ai < bi && ai >= 0 ? ai : bi;
        }
        if (begs.length && right !== void 0) {
          result = [left, right];
        }
      }
      return result;
    };
  }
});

// node_modules/brace-expansion/dist/esm/index.js
function numeric(str) {
  return !isNaN(str) ? parseInt(str, 10) : str.charCodeAt(0);
}
function escapeBraces(str) {
  return str.replace(slashPattern, escSlash).replace(openPattern, escOpen).replace(closePattern, escClose).replace(commaPattern, escComma).replace(periodPattern, escPeriod);
}
function unescapeBraces(str) {
  return str.replace(escSlashPattern, "\\").replace(escOpenPattern, "{").replace(escClosePattern, "}").replace(escCommaPattern, ",").replace(escPeriodPattern, ".");
}
function parseCommaParts(str) {
  if (!str) {
    return [""];
  }
  const parts = [];
  const m = balanced("{", "}", str);
  if (!m) {
    return str.split(",");
  }
  const { pre, body, post } = m;
  const p = pre.split(",");
  p[p.length - 1] += "{" + body + "}";
  const postParts = parseCommaParts(post);
  if (post.length) {
    p[p.length - 1] += postParts.shift();
    p.push.apply(p, postParts);
  }
  parts.push.apply(parts, p);
  return parts;
}
function expand(str, options = {}) {
  if (!str) {
    return [];
  }
  const { max = EXPANSION_MAX, maxLength = EXPANSION_MAX_LENGTH } = options;
  if (str.slice(0, 2) === "{}") {
    str = "\\{\\}" + str.slice(2);
  }
  return expand_(escapeBraces(str), max, maxLength, true).map(unescapeBraces);
}
function embrace(str) {
  return "{" + str + "}";
}
function isPadded(el) {
  return /^-?0\d/.test(el);
}
function lte(i, y) {
  return i <= y;
}
function gte(i, y) {
  return i >= y;
}
function combine(acc, pre, values, max, maxLength, dropEmpties) {
  const out = [];
  let length = 0;
  for (let a = 0; a < acc.length; a++) {
    for (let v = 0; v < values.length; v++) {
      if (out.length >= max)
        return out;
      const expansion = acc[a] + pre + values[v];
      if (dropEmpties && !expansion)
        continue;
      if (length + expansion.length > maxLength)
        return out;
      out.push(expansion);
      length += expansion.length;
    }
  }
  return out;
}
function expandSequence(body, isAlphaSequence, max, maxLength) {
  const n = body.split(/\.\./);
  const N = [];
  if (n[0] === void 0 || n[1] === void 0) {
    return N;
  }
  const x = numeric(n[0]);
  const y = numeric(n[1]);
  const width = Math.max(n[0].length, n[1].length);
  let incr = n.length === 3 && n[2] !== void 0 ? Math.max(Math.abs(numeric(n[2])), 1) : 1;
  let test = lte;
  const reverse = y < x;
  if (reverse) {
    incr *= -1;
    test = gte;
  }
  const pad2 = n.some(isPadded);
  let length = 0;
  for (let i = x; test(i, y) && N.length < max; i += incr) {
    let c;
    if (isAlphaSequence) {
      c = String.fromCharCode(i);
      if (c === "\\") {
        c = "";
      }
    } else {
      c = String(i);
      if (pad2) {
        const need = width - c.length;
        if (need > 0) {
          const z2 = new Array(need + 1).join("0");
          if (i < 0) {
            c = "-" + z2 + c.slice(1);
          } else {
            c = z2 + c;
          }
        }
      }
    }
    if (length + c.length > maxLength)
      break;
    N.push(c);
    length += c.length;
  }
  return N;
}
function expand_(str, max, maxLength, isTop) {
  let acc = [""];
  let dropEmpties = false;
  let firstGroup = true;
  for (; ; ) {
    const m = balanced("{", "}", str);
    if (!m) {
      return combine(acc, str, [""], max, maxLength, dropEmpties);
    }
    const pre = m.pre;
    if (/\$$/.test(pre)) {
      acc = combine(acc, pre + "{" + m.body + "}", [""], max, maxLength, dropEmpties && !m.post.length);
      firstGroup = false;
      if (!m.post.length)
        break;
      str = m.post;
      continue;
    }
    const isNumericSequence = /^-?\d+\.\.-?\d+(?:\.\.-?\d+)?$/.test(m.body);
    const isAlphaSequence = /^[a-zA-Z]\.\.[a-zA-Z](?:\.\.-?\d+)?$/.test(m.body);
    const isSequence = isNumericSequence || isAlphaSequence;
    const isOptions = m.body.indexOf(",") >= 0;
    if (!isSequence && !isOptions) {
      if (m.post.match(/,(?!,).*\}/)) {
        str = m.pre + "{" + m.body + escClose + m.post;
        isTop = true;
        continue;
      }
      return combine(acc, pre + "{" + m.body + "}" + m.post, [""], max, maxLength, dropEmpties);
    }
    if (firstGroup) {
      dropEmpties = isTop && !isSequence;
      firstGroup = false;
    }
    let values;
    if (isSequence) {
      values = expandSequence(m.body, isAlphaSequence, max, maxLength);
    } else {
      let n = parseCommaParts(m.body);
      if (n.length === 1 && n[0] !== void 0) {
        n = expand_(n[0], max, maxLength, false).map(embrace);
        if (n.length === 1) {
          acc = combine(acc, pre + n[0], [""], max, maxLength, dropEmpties && !m.post.length);
          if (!m.post.length)
            break;
          str = m.post;
          continue;
        }
      }
      let dropsEmpties = dropEmpties && !m.post.length && !pre;
      for (let d = 0; dropsEmpties && d < acc.length; d++) {
        if (acc[d]) {
          dropsEmpties = false;
        }
      }
      values = [];
      let valuesLength = 0;
      outer: for (let j = 0; j < n.length; j++) {
        const expanded = expand_(n[j], max, maxLength, false);
        for (let k = 0; k < expanded.length; k++) {
          const v = expanded[k];
          if (dropsEmpties && !v)
            continue;
          if (values.length >= max || valuesLength + v.length > maxLength) {
            break outer;
          }
          values.push(v);
          valuesLength += v.length;
        }
      }
    }
    acc = combine(acc, pre, values, max, maxLength, dropEmpties && !m.post.length);
    if (!m.post.length)
      break;
    str = m.post;
  }
  return acc;
}
var escSlash, escOpen, escClose, escComma, escPeriod, escSlashPattern, escOpenPattern, escClosePattern, escCommaPattern, escPeriodPattern, slashPattern, openPattern, closePattern, commaPattern, periodPattern, EXPANSION_MAX, EXPANSION_MAX_LENGTH;
var init_esm2 = __esm({
  "node_modules/brace-expansion/dist/esm/index.js"() {
    init_esm();
    escSlash = "\0SLASH" + Math.random() + "\0";
    escOpen = "\0OPEN" + Math.random() + "\0";
    escClose = "\0CLOSE" + Math.random() + "\0";
    escComma = "\0COMMA" + Math.random() + "\0";
    escPeriod = "\0PERIOD" + Math.random() + "\0";
    escSlashPattern = new RegExp(escSlash, "g");
    escOpenPattern = new RegExp(escOpen, "g");
    escClosePattern = new RegExp(escClose, "g");
    escCommaPattern = new RegExp(escComma, "g");
    escPeriodPattern = new RegExp(escPeriod, "g");
    slashPattern = /\\\\/g;
    openPattern = /\\{/g;
    closePattern = /\\}/g;
    commaPattern = /\\,/g;
    periodPattern = /\\\./g;
    EXPANSION_MAX = 1e5;
    EXPANSION_MAX_LENGTH = 4e6;
  }
});

// node_modules/minimatch/dist/esm/assert-valid-pattern.js
var MAX_PATTERN_LENGTH, assertValidPattern;
var init_assert_valid_pattern = __esm({
  "node_modules/minimatch/dist/esm/assert-valid-pattern.js"() {
    MAX_PATTERN_LENGTH = 1024 * 64;
    assertValidPattern = (pattern) => {
      if (typeof pattern !== "string") {
        throw new TypeError("invalid pattern");
      }
      if (pattern.length > MAX_PATTERN_LENGTH) {
        throw new TypeError("pattern is too long");
      }
    };
  }
});

// node_modules/minimatch/dist/esm/brace-expressions.js
var posixClasses, braceEscape, regexpEscape, rangesToString, parseClass;
var init_brace_expressions = __esm({
  "node_modules/minimatch/dist/esm/brace-expressions.js"() {
    posixClasses = {
      "[:alnum:]": ["\\p{L}\\p{Nl}\\p{Nd}", true],
      "[:alpha:]": ["\\p{L}\\p{Nl}", true],
      "[:ascii:]": ["\\x00-\\x7f", false],
      "[:blank:]": ["\\p{Zs}\\t", true],
      "[:cntrl:]": ["\\p{Cc}", true],
      "[:digit:]": ["\\p{Nd}", true],
      "[:graph:]": ["\\p{Z}\\p{C}", true, true],
      "[:lower:]": ["\\p{Ll}", true],
      "[:print:]": ["\\p{C}", true],
      "[:punct:]": ["\\p{P}", true],
      "[:space:]": ["\\p{Z}\\t\\r\\n\\v\\f", true],
      "[:upper:]": ["\\p{Lu}", true],
      "[:word:]": ["\\p{L}\\p{Nl}\\p{Nd}\\p{Pc}", true],
      "[:xdigit:]": ["A-Fa-f0-9", false]
    };
    braceEscape = (s) => s.replace(/[[\]\\-]/g, "\\$&");
    regexpEscape = (s) => s.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
    rangesToString = (ranges) => ranges.join("");
    parseClass = (glob, position) => {
      const pos = position;
      if (glob.charAt(pos) !== "[") {
        throw new Error("not in a brace expression");
      }
      const ranges = [];
      const negs = [];
      let i = pos + 1;
      let sawStart = false;
      let uflag = false;
      let escaping = false;
      let negate = false;
      let endPos = pos;
      let rangeStart = "";
      WHILE: while (i < glob.length) {
        const c = glob.charAt(i);
        if ((c === "!" || c === "^") && i === pos + 1) {
          negate = true;
          i++;
          continue;
        }
        if (c === "]" && sawStart && !escaping) {
          endPos = i + 1;
          break;
        }
        sawStart = true;
        if (c === "\\") {
          if (!escaping) {
            escaping = true;
            i++;
            continue;
          }
        }
        if (c === "[" && !escaping) {
          for (const [cls, [unip, u, neg]] of Object.entries(posixClasses)) {
            if (glob.startsWith(cls, i)) {
              if (rangeStart) {
                return ["$.", false, glob.length - pos, true];
              }
              i += cls.length;
              if (neg)
                negs.push(unip);
              else
                ranges.push(unip);
              uflag = uflag || u;
              continue WHILE;
            }
          }
        }
        escaping = false;
        if (rangeStart) {
          if (c > rangeStart) {
            ranges.push(braceEscape(rangeStart) + "-" + braceEscape(c));
          } else if (c === rangeStart) {
            ranges.push(braceEscape(c));
          }
          rangeStart = "";
          i++;
          continue;
        }
        if (glob.startsWith("-]", i + 1)) {
          ranges.push(braceEscape(c + "-"));
          i += 2;
          continue;
        }
        if (glob.startsWith("-", i + 1)) {
          rangeStart = c;
          i += 2;
          continue;
        }
        ranges.push(braceEscape(c));
        i++;
      }
      if (endPos < i) {
        return ["", false, 0, false];
      }
      if (!ranges.length && !negs.length) {
        return ["$.", false, glob.length - pos, true];
      }
      if (negs.length === 0 && ranges.length === 1 && /^\\?.$/.test(ranges[0]) && !negate) {
        const r = ranges[0].length === 2 ? ranges[0].slice(-1) : ranges[0];
        return [regexpEscape(r), false, endPos - pos, false];
      }
      const sranges = "[" + (negate ? "^" : "") + rangesToString(ranges) + "]";
      const snegs = "[" + (negate ? "" : "^") + rangesToString(negs) + "]";
      const comb = ranges.length && negs.length ? "(" + sranges + "|" + snegs + ")" : ranges.length ? sranges : snegs;
      return [comb, uflag, endPos - pos, true];
    };
  }
});

// node_modules/minimatch/dist/esm/unescape.js
var unescape;
var init_unescape = __esm({
  "node_modules/minimatch/dist/esm/unescape.js"() {
    unescape = (s, { windowsPathsNoEscape = false, magicalBraces = true } = {}) => {
      if (magicalBraces) {
        return windowsPathsNoEscape ? s.replace(/\[([^/\\])\]/g, "$1") : s.replace(/((?!\\).|^)\[([^/\\])\]/g, "$1$2").replace(/\\([^/])/g, "$1");
      }
      return windowsPathsNoEscape ? s.replace(/\[([^/\\{}])\]/g, "$1") : s.replace(/((?!\\).|^)\[([^/\\{}])\]/g, "$1$2").replace(/\\([^/{}])/g, "$1");
    };
  }
});

// node_modules/minimatch/dist/esm/ast.js
var _a, types, isExtglobType, isExtglobAST, adoptionMap, adoptionWithSpaceMap, adoptionAnyMap, usurpMap, startNoTraversal, startNoDot, addPatternStart, justDots, reSpecials, regExpEscape, qmark, star, starNoEmpty, ID, AST;
var init_ast = __esm({
  "node_modules/minimatch/dist/esm/ast.js"() {
    init_brace_expressions();
    init_unescape();
    types = /* @__PURE__ */ new Set(["!", "?", "+", "*", "@"]);
    isExtglobType = (c) => types.has(c);
    isExtglobAST = (c) => isExtglobType(c.type);
    adoptionMap = /* @__PURE__ */ new Map([
      ["!", ["@"]],
      ["?", ["?", "@"]],
      ["@", ["@"]],
      ["*", ["*", "+", "?", "@"]],
      ["+", ["+", "@"]]
    ]);
    adoptionWithSpaceMap = /* @__PURE__ */ new Map([
      ["!", ["?"]],
      ["@", ["?"]],
      ["+", ["?", "*"]]
    ]);
    adoptionAnyMap = /* @__PURE__ */ new Map([
      ["!", ["?", "@"]],
      ["?", ["?", "@"]],
      ["@", ["?", "@"]],
      ["*", ["*", "+", "?", "@"]],
      ["+", ["+", "@", "?", "*"]]
    ]);
    usurpMap = /* @__PURE__ */ new Map([
      ["!", /* @__PURE__ */ new Map([["!", "@"]])],
      [
        "?",
        /* @__PURE__ */ new Map([
          ["*", "*"],
          ["+", "*"]
        ])
      ],
      [
        "@",
        /* @__PURE__ */ new Map([
          ["!", "!"],
          ["?", "?"],
          ["@", "@"],
          ["*", "*"],
          ["+", "+"]
        ])
      ],
      [
        "+",
        /* @__PURE__ */ new Map([
          ["?", "*"],
          ["*", "*"]
        ])
      ]
    ]);
    startNoTraversal = "(?!(?:^|/)\\.\\.?(?:$|/))";
    startNoDot = "(?!\\.)";
    addPatternStart = /* @__PURE__ */ new Set(["[", "."]);
    justDots = /* @__PURE__ */ new Set(["..", "."]);
    reSpecials = new Set("().*{}+?[]^$\\!");
    regExpEscape = (s) => s.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
    qmark = "[^/]";
    star = qmark + "*?";
    starNoEmpty = qmark + "+?";
    ID = 0;
    AST = class {
      type;
      #root;
      #hasMagic;
      #uflag = false;
      #parts = [];
      #parent;
      #parentIndex;
      #negs;
      #filledNegs = false;
      #options;
      #toString;
      // set to true if it's an extglob with no children
      // (which really means one child of '')
      #emptyExt = false;
      id = ++ID;
      get depth() {
        return (this.#parent?.depth ?? -1) + 1;
      }
      [/* @__PURE__ */ Symbol.for("nodejs.util.inspect.custom")]() {
        return {
          "@@type": "AST",
          id: this.id,
          type: this.type,
          root: this.#root.id,
          parent: this.#parent?.id,
          depth: this.depth,
          partsLength: this.#parts.length,
          parts: this.#parts
        };
      }
      constructor(type, parent, options = {}) {
        this.type = type;
        if (type)
          this.#hasMagic = true;
        this.#parent = parent;
        this.#root = this.#parent ? this.#parent.#root : this;
        this.#options = this.#root === this ? options : this.#root.#options;
        this.#negs = this.#root === this ? [] : this.#root.#negs;
        if (type === "!" && !this.#root.#filledNegs)
          this.#negs.push(this);
        this.#parentIndex = this.#parent ? this.#parent.#parts.length : 0;
      }
      get hasMagic() {
        if (this.#hasMagic !== void 0)
          return this.#hasMagic;
        for (const p of this.#parts) {
          if (typeof p === "string")
            continue;
          if (p.type || p.hasMagic)
            return this.#hasMagic = true;
        }
        return this.#hasMagic;
      }
      // reconstructs the pattern
      toString() {
        return this.#toString !== void 0 ? this.#toString : !this.type ? this.#toString = this.#parts.map((p) => String(p)).join("") : this.#toString = this.type + "(" + this.#parts.map((p) => String(p)).join("|") + ")";
      }
      #fillNegs() {
        if (this !== this.#root)
          throw new Error("should only call on root");
        if (this.#filledNegs)
          return this;
        this.toString();
        this.#filledNegs = true;
        let n;
        while (n = this.#negs.pop()) {
          if (n.type !== "!")
            continue;
          let p = n;
          let pp = p.#parent;
          while (pp) {
            for (let i = p.#parentIndex + 1; !pp.type && i < pp.#parts.length; i++) {
              for (const part of n.#parts) {
                if (typeof part === "string") {
                  throw new Error("string part in extglob AST??");
                }
                part.copyIn(pp.#parts[i]);
              }
            }
            p = pp;
            pp = p.#parent;
          }
        }
        return this;
      }
      push(...parts) {
        for (const p of parts) {
          if (p === "")
            continue;
          if (typeof p !== "string" && !(p instanceof _a && p.#parent === this)) {
            throw new Error("invalid part: " + p);
          }
          this.#parts.push(p);
        }
      }
      toJSON() {
        const ret = this.type === null ? this.#parts.slice().map((p) => typeof p === "string" ? p : p.toJSON()) : [this.type, ...this.#parts.map((p) => p.toJSON())];
        if (this.isStart() && !this.type)
          ret.unshift([]);
        if (this.isEnd() && (this === this.#root || this.#root.#filledNegs && this.#parent?.type === "!")) {
          ret.push({});
        }
        return ret;
      }
      isStart() {
        if (this.#root === this)
          return true;
        if (!this.#parent?.isStart())
          return false;
        if (this.#parentIndex === 0)
          return true;
        const p = this.#parent;
        for (let i = 0; i < this.#parentIndex; i++) {
          const pp = p.#parts[i];
          if (!(pp instanceof _a && pp.type === "!")) {
            return false;
          }
        }
        return true;
      }
      isEnd() {
        if (this.#root === this)
          return true;
        if (this.#parent?.type === "!")
          return true;
        if (!this.#parent?.isEnd())
          return false;
        if (!this.type)
          return this.#parent?.isEnd();
        const pl = this.#parent ? this.#parent.#parts.length : 0;
        return this.#parentIndex === pl - 1;
      }
      copyIn(part) {
        if (typeof part === "string")
          this.push(part);
        else
          this.push(part.clone(this));
      }
      clone(parent) {
        const c = new _a(this.type, parent);
        for (const p of this.#parts) {
          c.copyIn(p);
        }
        return c;
      }
      static #parseAST(str, ast, pos, opt, extDepth) {
        const maxDepth = opt.maxExtglobRecursion ?? 2;
        let escaping = false;
        let inBrace = false;
        let braceStart = -1;
        let braceNeg = false;
        if (ast.type === null) {
          let i2 = pos;
          let acc2 = "";
          while (i2 < str.length) {
            const c = str.charAt(i2++);
            if (escaping || c === "\\") {
              escaping = !escaping;
              acc2 += c;
              continue;
            }
            if (inBrace) {
              if (i2 === braceStart + 1) {
                if (c === "^" || c === "!") {
                  braceNeg = true;
                }
              } else if (c === "]" && !(i2 === braceStart + 2 && braceNeg)) {
                inBrace = false;
              }
              acc2 += c;
              continue;
            } else if (c === "[") {
              inBrace = true;
              braceStart = i2;
              braceNeg = false;
              acc2 += c;
              continue;
            }
            const doRecurse = !opt.noext && isExtglobType(c) && str.charAt(i2) === "(" && extDepth <= maxDepth;
            if (doRecurse) {
              ast.push(acc2);
              acc2 = "";
              const ext2 = new _a(c, ast);
              i2 = _a.#parseAST(str, ext2, i2, opt, extDepth + 1);
              ast.push(ext2);
              continue;
            }
            acc2 += c;
          }
          ast.push(acc2);
          return i2;
        }
        let i = pos + 1;
        let part = new _a(null, ast);
        const parts = [];
        let acc = "";
        while (i < str.length) {
          const c = str.charAt(i++);
          if (escaping || c === "\\") {
            escaping = !escaping;
            acc += c;
            continue;
          }
          if (inBrace) {
            if (i === braceStart + 1) {
              if (c === "^" || c === "!") {
                braceNeg = true;
              }
            } else if (c === "]" && !(i === braceStart + 2 && braceNeg)) {
              inBrace = false;
            }
            acc += c;
            continue;
          } else if (c === "[") {
            inBrace = true;
            braceStart = i;
            braceNeg = false;
            acc += c;
            continue;
          }
          const doRecurse = !opt.noext && isExtglobType(c) && str.charAt(i) === "(" && /* c8 ignore start - the maxDepth is sufficient here */
          (extDepth <= maxDepth || ast && ast.#canAdoptType(c));
          if (doRecurse) {
            const depthAdd = ast && ast.#canAdoptType(c) ? 0 : 1;
            part.push(acc);
            acc = "";
            const ext2 = new _a(c, part);
            part.push(ext2);
            i = _a.#parseAST(str, ext2, i, opt, extDepth + depthAdd);
            continue;
          }
          if (c === "|") {
            part.push(acc);
            acc = "";
            parts.push(part);
            part = new _a(null, ast);
            continue;
          }
          if (c === ")") {
            if (acc === "" && ast.#parts.length === 0) {
              ast.#emptyExt = true;
            }
            part.push(acc);
            acc = "";
            ast.push(...parts, part);
            return i;
          }
          acc += c;
        }
        ast.type = null;
        ast.#hasMagic = void 0;
        ast.#parts = [str.substring(pos - 1)];
        return i;
      }
      #canAdoptWithSpace(child) {
        return this.#canAdopt(child, adoptionWithSpaceMap);
      }
      #canAdopt(child, map = adoptionMap) {
        if (!child || typeof child !== "object" || child.type !== null || child.#parts.length !== 1 || this.type === null) {
          return false;
        }
        const gc = child.#parts[0];
        if (!gc || typeof gc !== "object" || gc.type === null) {
          return false;
        }
        return this.#canAdoptType(gc.type, map);
      }
      #canAdoptType(c, map = adoptionAnyMap) {
        return !!map.get(this.type)?.includes(c);
      }
      #adoptWithSpace(child, index) {
        const gc = child.#parts[0];
        const blank = new _a(null, gc, this.options);
        blank.#parts.push("");
        gc.push(blank);
        this.#adopt(child, index);
      }
      #adopt(child, index) {
        const gc = child.#parts[0];
        this.#parts.splice(index, 1, ...gc.#parts);
        for (const p of gc.#parts) {
          if (typeof p === "object")
            p.#parent = this;
        }
        this.#toString = void 0;
      }
      #canUsurpType(c) {
        const m = usurpMap.get(this.type);
        return !!m?.has(c);
      }
      #canUsurp(child) {
        if (!child || typeof child !== "object" || child.type !== null || child.#parts.length !== 1 || this.type === null || this.#parts.length !== 1) {
          return false;
        }
        const gc = child.#parts[0];
        if (!gc || typeof gc !== "object" || gc.type === null) {
          return false;
        }
        return this.#canUsurpType(gc.type);
      }
      #usurp(child) {
        const m = usurpMap.get(this.type);
        const gc = child.#parts[0];
        const nt = m?.get(gc.type);
        if (!nt)
          return false;
        this.#parts = gc.#parts;
        for (const p of this.#parts) {
          if (typeof p === "object") {
            p.#parent = this;
          }
        }
        this.type = nt;
        this.#toString = void 0;
        this.#emptyExt = false;
      }
      static fromGlob(pattern, options = {}) {
        const ast = new _a(null, void 0, options);
        _a.#parseAST(pattern, ast, 0, options, 0);
        return ast;
      }
      // returns the regular expression if there's magic, or the unescaped
      // string if not.
      toMMPattern() {
        if (this !== this.#root)
          return this.#root.toMMPattern();
        const glob = this.toString();
        const [re, body, hasMagic, uflag] = this.toRegExpSource();
        const anyMagic = hasMagic || this.#hasMagic || this.#options.nocase && !this.#options.nocaseMagicOnly && glob.toUpperCase() !== glob.toLowerCase();
        if (!anyMagic) {
          return body;
        }
        const flags = (this.#options.nocase ? "i" : "") + (uflag ? "u" : "");
        return Object.assign(new RegExp(`^${re}$`, flags), {
          _src: re,
          _glob: glob
        });
      }
      get options() {
        return this.#options;
      }
      // returns the string match, the regexp source, whether there's magic
      // in the regexp (so a regular expression is required) and whether or
      // not the uflag is needed for the regular expression (for posix classes)
      // TODO: instead of injecting the start/end at this point, just return
      // the BODY of the regexp, along with the start/end portions suitable
      // for binding the start/end in either a joined full-path makeRe context
      // (where we bind to (^|/), or a standalone matchPart context (where
      // we bind to ^, and not /).  Otherwise slashes get duped!
      //
      // In part-matching mode, the start is:
      // - if not isStart: nothing
      // - if traversal possible, but not allowed: ^(?!\.\.?$)
      // - if dots allowed or not possible: ^
      // - if dots possible and not allowed: ^(?!\.)
      // end is:
      // - if not isEnd(): nothing
      // - else: $
      //
      // In full-path matching mode, we put the slash at the START of the
      // pattern, so start is:
      // - if first pattern: same as part-matching mode
      // - if not isStart(): nothing
      // - if traversal possible, but not allowed: /(?!\.\.?(?:$|/))
      // - if dots allowed or not possible: /
      // - if dots possible and not allowed: /(?!\.)
      // end is:
      // - if last pattern, same as part-matching mode
      // - else nothing
      //
      // Always put the (?:$|/) on negated tails, though, because that has to be
      // there to bind the end of the negated pattern portion, and it's easier to
      // just stick it in now rather than try to inject it later in the middle of
      // the pattern.
      //
      // We can just always return the same end, and leave it up to the caller
      // to know whether it's going to be used joined or in parts.
      // And, if the start is adjusted slightly, can do the same there:
      // - if not isStart: nothing
      // - if traversal possible, but not allowed: (?:/|^)(?!\.\.?$)
      // - if dots allowed or not possible: (?:/|^)
      // - if dots possible and not allowed: (?:/|^)(?!\.)
      //
      // But it's better to have a simpler binding without a conditional, for
      // performance, so probably better to return both start options.
      //
      // Then the caller just ignores the end if it's not the first pattern,
      // and the start always gets applied.
      //
      // But that's always going to be $ if it's the ending pattern, or nothing,
      // so the caller can just attach $ at the end of the pattern when building.
      //
      // So the todo is:
      // - better detect what kind of start is needed
      // - return both flavors of starting pattern
      // - attach $ at the end of the pattern when creating the actual RegExp
      //
      // Ah, but wait, no, that all only applies to the root when the first pattern
      // is not an extglob. If the first pattern IS an extglob, then we need all
      // that dot prevention biz to live in the extglob portions, because eg
      // +(*|.x*) can match .xy but not .yx.
      //
      // So, return the two flavors if it's #root and the first child is not an
      // AST, otherwise leave it to the child AST to handle it, and there,
      // use the (?:^|/) style of start binding.
      //
      // Even simplified further:
      // - Since the start for a join is eg /(?!\.) and the start for a part
      // is ^(?!\.), we can just prepend (?!\.) to the pattern (either root
      // or start or whatever) and prepend ^ or / at the Regexp construction.
      toRegExpSource(allowDot) {
        const dot = allowDot ?? !!this.#options.dot;
        if (this.#root === this) {
          this.#flatten();
          this.#fillNegs();
        }
        if (!isExtglobAST(this)) {
          const noEmpty = this.isStart() && this.isEnd() && !this.#parts.some((s) => typeof s !== "string");
          const src = this.#parts.map((p) => {
            const [re, _, hasMagic, uflag] = typeof p === "string" ? _a.#parseGlob(p, this.#hasMagic, noEmpty) : p.toRegExpSource(allowDot);
            this.#hasMagic = this.#hasMagic || hasMagic;
            this.#uflag = this.#uflag || uflag;
            return re;
          }).join("");
          let start2 = "";
          if (this.isStart()) {
            if (typeof this.#parts[0] === "string") {
              const dotTravAllowed = this.#parts.length === 1 && justDots.has(this.#parts[0]);
              if (!dotTravAllowed) {
                const aps = addPatternStart;
                const needNoTrav = (
                  // dots are allowed, and the pattern starts with [ or .
                  dot && aps.has(src.charAt(0)) || // the pattern starts with \., and then [ or .
                  src.startsWith("\\.") && aps.has(src.charAt(2)) || // the pattern starts with \.\., and then [ or .
                  src.startsWith("\\.\\.") && aps.has(src.charAt(4))
                );
                const needNoDot = !dot && !allowDot && aps.has(src.charAt(0));
                start2 = needNoTrav ? startNoTraversal : needNoDot ? startNoDot : "";
              }
            }
          }
          let end = "";
          if (this.isEnd() && this.#root.#filledNegs && this.#parent?.type === "!") {
            end = "(?:$|\\/)";
          }
          const final2 = start2 + src + end;
          return [
            final2,
            unescape(src),
            this.#hasMagic = !!this.#hasMagic,
            this.#uflag
          ];
        }
        const repeated = this.type === "*" || this.type === "+";
        const start = this.type === "!" ? "(?:(?!(?:" : "(?:";
        let body = this.#partsToRegExp(dot);
        if (this.isStart() && this.isEnd() && !body && this.type !== "!") {
          const s = this.toString();
          const me = this;
          me.#parts = [s];
          me.type = null;
          me.#hasMagic = void 0;
          return [s, unescape(this.toString()), false, false];
        }
        let bodyDotAllowed = !repeated || allowDot || dot || !startNoDot ? "" : this.#partsToRegExp(true);
        if (bodyDotAllowed === body) {
          bodyDotAllowed = "";
        }
        if (bodyDotAllowed) {
          body = `(?:${body})(?:${bodyDotAllowed})*?`;
        }
        let final = "";
        if (this.type === "!" && this.#emptyExt) {
          final = (this.isStart() && !dot ? startNoDot : "") + starNoEmpty;
        } else {
          const close = this.type === "!" ? (
            // !() must match something,but !(x) can match ''
            "))" + (this.isStart() && !dot && !allowDot ? startNoDot : "") + star + ")"
          ) : this.type === "@" ? ")" : this.type === "?" ? ")?" : this.type === "+" && bodyDotAllowed ? ")" : this.type === "*" && bodyDotAllowed ? `)?` : `)${this.type}`;
          final = start + body + close;
        }
        return [
          final,
          unescape(body),
          this.#hasMagic = !!this.#hasMagic,
          this.#uflag
        ];
      }
      #flatten() {
        if (!isExtglobAST(this)) {
          for (const p of this.#parts) {
            if (typeof p === "object") {
              p.#flatten();
            }
          }
        } else {
          let iterations = 0;
          let done = false;
          do {
            done = true;
            for (let i = 0; i < this.#parts.length; i++) {
              const c = this.#parts[i];
              if (typeof c === "object") {
                c.#flatten();
                if (this.#canAdopt(c)) {
                  done = false;
                  this.#adopt(c, i);
                } else if (this.#canAdoptWithSpace(c)) {
                  done = false;
                  this.#adoptWithSpace(c, i);
                } else if (this.#canUsurp(c)) {
                  done = false;
                  this.#usurp(c);
                }
              }
            }
          } while (!done && ++iterations < 10);
        }
        this.#toString = void 0;
      }
      #partsToRegExp(dot) {
        return this.#parts.map((p) => {
          if (typeof p === "string") {
            throw new Error("string type in extglob ast??");
          }
          const [re, _, _hasMagic, uflag] = p.toRegExpSource(dot);
          this.#uflag = this.#uflag || uflag;
          return re;
        }).filter((p) => !(this.isStart() && this.isEnd()) || !!p).join("|");
      }
      static #parseGlob(glob, hasMagic, noEmpty = false) {
        let escaping = false;
        let re = "";
        let uflag = false;
        let inStar = false;
        for (let i = 0; i < glob.length; i++) {
          const c = glob.charAt(i);
          if (escaping) {
            escaping = false;
            re += (reSpecials.has(c) ? "\\" : "") + c;
            continue;
          }
          if (c === "*") {
            if (inStar)
              continue;
            inStar = true;
            re += noEmpty && /^[*]+$/.test(glob) ? starNoEmpty : star;
            hasMagic = true;
            continue;
          } else {
            inStar = false;
          }
          if (c === "\\") {
            if (i === glob.length - 1) {
              re += "\\\\";
            } else {
              escaping = true;
            }
            continue;
          }
          if (c === "[") {
            const [src, needUflag, consumed, magic] = parseClass(glob, i);
            if (consumed) {
              re += src;
              uflag = uflag || needUflag;
              i += consumed - 1;
              hasMagic = hasMagic || magic;
              continue;
            }
          }
          if (c === "?") {
            re += qmark;
            hasMagic = true;
            continue;
          }
          re += regExpEscape(c);
        }
        return [re, unescape(glob), !!hasMagic, uflag];
      }
    };
    _a = AST;
  }
});

// node_modules/minimatch/dist/esm/escape.js
var escape;
var init_escape = __esm({
  "node_modules/minimatch/dist/esm/escape.js"() {
    escape = (s, { windowsPathsNoEscape = false, magicalBraces = false } = {}) => {
      if (magicalBraces) {
        return windowsPathsNoEscape ? s.replace(/[?*()[\]{}]/g, "[$&]") : s.replace(/[?*()[\]\\{}]/g, "\\$&");
      }
      return windowsPathsNoEscape ? s.replace(/[?*()[\]]/g, "[$&]") : s.replace(/[?*()[\]\\]/g, "\\$&");
    };
  }
});

// node_modules/minimatch/dist/esm/index.js
var minimatch, starDotExtRE, starDotExtTest, starDotExtTestDot, starDotExtTestNocase, starDotExtTestNocaseDot, starDotStarRE, starDotStarTest, starDotStarTestDot, dotStarRE, dotStarTest, starRE, starTest, starTestDot, qmarksRE, qmarksTestNocase, qmarksTestNocaseDot, qmarksTestDot, qmarksTest, qmarksTestNoExt, qmarksTestNoExtDot, defaultPlatform, path2, sep, GLOBSTAR, qmark2, star2, twoStarDot, twoStarNoDot, filter, ext, defaults, braceExpand, makeRe, match, globMagic, regExpEscape2, Minimatch;
var init_esm3 = __esm({
  "node_modules/minimatch/dist/esm/index.js"() {
    init_esm2();
    init_assert_valid_pattern();
    init_ast();
    init_escape();
    init_unescape();
    init_ast();
    init_escape();
    init_unescape();
    minimatch = (p, pattern, options = {}) => {
      assertValidPattern(pattern);
      if (!options.nocomment && pattern.charAt(0) === "#") {
        return false;
      }
      return new Minimatch(pattern, options).match(p);
    };
    starDotExtRE = /^\*+([^+@!?*[(]*)$/;
    starDotExtTest = (ext2) => (f) => !f.startsWith(".") && f.endsWith(ext2);
    starDotExtTestDot = (ext2) => (f) => f.endsWith(ext2);
    starDotExtTestNocase = (ext2) => {
      ext2 = ext2.toLowerCase();
      return (f) => !f.startsWith(".") && f.toLowerCase().endsWith(ext2);
    };
    starDotExtTestNocaseDot = (ext2) => {
      ext2 = ext2.toLowerCase();
      return (f) => f.toLowerCase().endsWith(ext2);
    };
    starDotStarRE = /^\*+\.\*+$/;
    starDotStarTest = (f) => !f.startsWith(".") && f.includes(".");
    starDotStarTestDot = (f) => f !== "." && f !== ".." && f.includes(".");
    dotStarRE = /^\.\*+$/;
    dotStarTest = (f) => f !== "." && f !== ".." && f.startsWith(".");
    starRE = /^\*+$/;
    starTest = (f) => f.length !== 0 && !f.startsWith(".");
    starTestDot = (f) => f.length !== 0 && f !== "." && f !== "..";
    qmarksRE = /^\?+([^+@!?*[(]*)?$/;
    qmarksTestNocase = ([$0, ext2 = ""]) => {
      const noext = qmarksTestNoExt([$0]);
      if (!ext2)
        return noext;
      ext2 = ext2.toLowerCase();
      return (f) => noext(f) && f.toLowerCase().endsWith(ext2);
    };
    qmarksTestNocaseDot = ([$0, ext2 = ""]) => {
      const noext = qmarksTestNoExtDot([$0]);
      if (!ext2)
        return noext;
      ext2 = ext2.toLowerCase();
      return (f) => noext(f) && f.toLowerCase().endsWith(ext2);
    };
    qmarksTestDot = ([$0, ext2 = ""]) => {
      const noext = qmarksTestNoExtDot([$0]);
      return !ext2 ? noext : (f) => noext(f) && f.endsWith(ext2);
    };
    qmarksTest = ([$0, ext2 = ""]) => {
      const noext = qmarksTestNoExt([$0]);
      return !ext2 ? noext : (f) => noext(f) && f.endsWith(ext2);
    };
    qmarksTestNoExt = ([$0]) => {
      const len = $0.length;
      return (f) => f.length === len && !f.startsWith(".");
    };
    qmarksTestNoExtDot = ([$0]) => {
      const len = $0.length;
      return (f) => f.length === len && f !== "." && f !== "..";
    };
    defaultPlatform = typeof process === "object" && process ? typeof process.env === "object" && process.env && process.env.__MINIMATCH_TESTING_PLATFORM__ || process.platform : "posix";
    path2 = {
      win32: { sep: "\\" },
      posix: { sep: "/" }
    };
    sep = defaultPlatform === "win32" ? path2.win32.sep : path2.posix.sep;
    minimatch.sep = sep;
    GLOBSTAR = /* @__PURE__ */ Symbol("globstar **");
    minimatch.GLOBSTAR = GLOBSTAR;
    qmark2 = "[^/]";
    star2 = qmark2 + "*?";
    twoStarDot = "(?:(?!(?:\\/|^)(?:\\.{1,2})($|\\/)).)*?";
    twoStarNoDot = "(?:(?!(?:\\/|^)\\.).)*?";
    filter = (pattern, options = {}) => (p) => minimatch(p, pattern, options);
    minimatch.filter = filter;
    ext = (a, b = {}) => Object.assign({}, a, b);
    defaults = (def) => {
      if (!def || typeof def !== "object" || !Object.keys(def).length) {
        return minimatch;
      }
      const orig = minimatch;
      const m = (p, pattern, options = {}) => orig(p, pattern, ext(def, options));
      return Object.assign(m, {
        Minimatch: class Minimatch extends orig.Minimatch {
          constructor(pattern, options = {}) {
            super(pattern, ext(def, options));
          }
          static defaults(options) {
            return orig.defaults(ext(def, options)).Minimatch;
          }
        },
        AST: class AST extends orig.AST {
          /* c8 ignore start */
          constructor(type, parent, options = {}) {
            super(type, parent, ext(def, options));
          }
          /* c8 ignore stop */
          static fromGlob(pattern, options = {}) {
            return orig.AST.fromGlob(pattern, ext(def, options));
          }
        },
        unescape: (s, options = {}) => orig.unescape(s, ext(def, options)),
        escape: (s, options = {}) => orig.escape(s, ext(def, options)),
        filter: (pattern, options = {}) => orig.filter(pattern, ext(def, options)),
        defaults: (options) => orig.defaults(ext(def, options)),
        makeRe: (pattern, options = {}) => orig.makeRe(pattern, ext(def, options)),
        braceExpand: (pattern, options = {}) => orig.braceExpand(pattern, ext(def, options)),
        match: (list, pattern, options = {}) => orig.match(list, pattern, ext(def, options)),
        sep: orig.sep,
        GLOBSTAR
      });
    };
    minimatch.defaults = defaults;
    braceExpand = (pattern, options = {}) => {
      assertValidPattern(pattern);
      if (options.nobrace || !/\{(?:(?!\{).)*\}/.test(pattern)) {
        return [pattern];
      }
      return expand(pattern, { max: options.braceExpandMax });
    };
    minimatch.braceExpand = braceExpand;
    makeRe = (pattern, options = {}) => new Minimatch(pattern, options).makeRe();
    minimatch.makeRe = makeRe;
    match = (list, pattern, options = {}) => {
      const mm = new Minimatch(pattern, options);
      list = list.filter((f) => mm.match(f));
      if (mm.options.nonull && !list.length) {
        list.push(pattern);
      }
      return list;
    };
    minimatch.match = match;
    globMagic = /[?*]|[+@!]\(.*?\)|\[|\]/;
    regExpEscape2 = (s) => s.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
    Minimatch = class {
      options;
      set;
      pattern;
      windowsPathsNoEscape;
      nonegate;
      negate;
      comment;
      empty;
      preserveMultipleSlashes;
      partial;
      globSet;
      globParts;
      nocase;
      isWindows;
      platform;
      windowsNoMagicRoot;
      maxGlobstarRecursion;
      regexp;
      constructor(pattern, options = {}) {
        assertValidPattern(pattern);
        options = options || {};
        this.options = options;
        this.maxGlobstarRecursion = options.maxGlobstarRecursion ?? 200;
        this.pattern = pattern;
        this.platform = options.platform || defaultPlatform;
        this.isWindows = this.platform === "win32";
        const awe = "allowWindowsEscape";
        this.windowsPathsNoEscape = !!options.windowsPathsNoEscape || options[awe] === false;
        if (this.windowsPathsNoEscape) {
          this.pattern = this.pattern.replace(/\\/g, "/");
        }
        this.preserveMultipleSlashes = !!options.preserveMultipleSlashes;
        this.regexp = null;
        this.negate = false;
        this.nonegate = !!options.nonegate;
        this.comment = false;
        this.empty = false;
        this.partial = !!options.partial;
        this.nocase = !!this.options.nocase;
        this.windowsNoMagicRoot = options.windowsNoMagicRoot !== void 0 ? options.windowsNoMagicRoot : !!(this.isWindows && this.nocase);
        this.globSet = [];
        this.globParts = [];
        this.set = [];
        this.make();
      }
      hasMagic() {
        if (this.options.magicalBraces && this.set.length > 1) {
          return true;
        }
        for (const pattern of this.set) {
          for (const part of pattern) {
            if (typeof part !== "string")
              return true;
          }
        }
        return false;
      }
      debug(..._) {
      }
      make() {
        const pattern = this.pattern;
        const options = this.options;
        if (!options.nocomment && pattern.charAt(0) === "#") {
          this.comment = true;
          return;
        }
        if (!pattern) {
          this.empty = true;
          return;
        }
        this.parseNegate();
        this.globSet = [...new Set(this.braceExpand())];
        if (options.debug) {
          this.debug = (...args) => console.error(...args);
        }
        this.debug(this.pattern, this.globSet);
        const rawGlobParts = this.globSet.map((s) => this.slashSplit(s));
        this.globParts = this.preprocess(rawGlobParts);
        this.debug(this.pattern, this.globParts);
        let set = this.globParts.map((s, _, __) => {
          if (this.isWindows && this.windowsNoMagicRoot) {
            const isUNC = s[0] === "" && s[1] === "" && (s[2] === "?" || !globMagic.test(s[2])) && !globMagic.test(s[3]);
            const isDrive = /^[a-z]:/i.test(s[0]);
            if (isUNC) {
              return [
                ...s.slice(0, 4),
                ...s.slice(4).map((ss) => this.parse(ss))
              ];
            } else if (isDrive) {
              return [s[0], ...s.slice(1).map((ss) => this.parse(ss))];
            }
          }
          return s.map((ss) => this.parse(ss));
        });
        this.debug(this.pattern, set);
        this.set = set.filter((s) => s.indexOf(false) === -1);
        if (this.isWindows) {
          for (let i = 0; i < this.set.length; i++) {
            const p = this.set[i];
            if (p[0] === "" && p[1] === "" && this.globParts[i][2] === "?" && typeof p[3] === "string" && /^[a-z]:$/i.test(p[3])) {
              p[2] = "?";
            }
          }
        }
        this.debug(this.pattern, this.set);
      }
      // various transforms to equivalent pattern sets that are
      // faster to process in a filesystem walk.  The goal is to
      // eliminate what we can, and push all ** patterns as far
      // to the right as possible, even if it increases the number
      // of patterns that we have to process.
      preprocess(globParts) {
        if (this.options.noglobstar) {
          for (const partset of globParts) {
            for (let j = 0; j < partset.length; j++) {
              if (partset[j] === "**") {
                partset[j] = "*";
              }
            }
          }
        }
        const { optimizationLevel = 1 } = this.options;
        if (optimizationLevel >= 2) {
          globParts = this.firstPhasePreProcess(globParts);
          globParts = this.secondPhasePreProcess(globParts);
        } else if (optimizationLevel >= 1) {
          globParts = this.levelOneOptimize(globParts);
        } else {
          globParts = this.adjascentGlobstarOptimize(globParts);
        }
        return globParts;
      }
      // just get rid of adjascent ** portions
      adjascentGlobstarOptimize(globParts) {
        return globParts.map((parts) => {
          let gs = -1;
          while (-1 !== (gs = parts.indexOf("**", gs + 1))) {
            let i = gs;
            while (parts[i + 1] === "**") {
              i++;
            }
            if (i !== gs) {
              parts.splice(gs, i - gs);
            }
          }
          return parts;
        });
      }
      // get rid of adjascent ** and resolve .. portions
      levelOneOptimize(globParts) {
        return globParts.map((parts) => {
          parts = parts.reduce((set, part) => {
            const prev = set[set.length - 1];
            if (part === "**" && prev === "**") {
              return set;
            }
            if (part === "..") {
              if (prev && prev !== ".." && prev !== "." && prev !== "**") {
                set.pop();
                return set;
              }
            }
            set.push(part);
            return set;
          }, []);
          return parts.length === 0 ? [""] : parts;
        });
      }
      levelTwoFileOptimize(parts) {
        if (!Array.isArray(parts)) {
          parts = this.slashSplit(parts);
        }
        let didSomething = false;
        do {
          didSomething = false;
          if (!this.preserveMultipleSlashes) {
            for (let i = 1; i < parts.length - 1; i++) {
              const p = parts[i];
              if (i === 1 && p === "" && parts[0] === "")
                continue;
              if (p === "." || p === "") {
                didSomething = true;
                parts.splice(i, 1);
                i--;
              }
            }
            if (parts[0] === "." && parts.length === 2 && (parts[1] === "." || parts[1] === "")) {
              didSomething = true;
              parts.pop();
            }
          }
          let dd = 0;
          while (-1 !== (dd = parts.indexOf("..", dd + 1))) {
            const p = parts[dd - 1];
            if (p && p !== "." && p !== ".." && p !== "**" && !(this.isWindows && /^[a-z]:$/i.test(p))) {
              didSomething = true;
              parts.splice(dd - 1, 2);
              dd -= 2;
            }
          }
        } while (didSomething);
        return parts.length === 0 ? [""] : parts;
      }
      // First phase: single-pattern processing
      // <pre> is 1 or more portions
      // <rest> is 1 or more portions
      // <p> is any portion other than ., .., '', or **
      // <e> is . or ''
      //
      // **/.. is *brutal* for filesystem walking performance, because
      // it effectively resets the recursive walk each time it occurs,
      // and ** cannot be reduced out by a .. pattern part like a regexp
      // or most strings (other than .., ., and '') can be.
      //
      // <pre>/**/../<p>/<p>/<rest> -> {<pre>/../<p>/<p>/<rest>,<pre>/**/<p>/<p>/<rest>}
      // <pre>/<e>/<rest> -> <pre>/<rest>
      // <pre>/<p>/../<rest> -> <pre>/<rest>
      // **/**/<rest> -> **/<rest>
      //
      // **/*/<rest> -> */**/<rest> <== not valid because ** doesn't follow
      // this WOULD be allowed if ** did follow symlinks, or * didn't
      firstPhasePreProcess(globParts) {
        let didSomething = false;
        do {
          didSomething = false;
          for (let parts of globParts) {
            let gs = -1;
            while (-1 !== (gs = parts.indexOf("**", gs + 1))) {
              let gss = gs;
              while (parts[gss + 1] === "**") {
                gss++;
              }
              if (gss > gs) {
                parts.splice(gs + 1, gss - gs);
              }
              let next = parts[gs + 1];
              const p = parts[gs + 2];
              const p2 = parts[gs + 3];
              if (next !== "..")
                continue;
              if (!p || p === "." || p === ".." || !p2 || p2 === "." || p2 === "..") {
                continue;
              }
              didSomething = true;
              parts.splice(gs, 1);
              const other = parts.slice(0);
              other[gs] = "**";
              globParts.push(other);
              gs--;
            }
            if (!this.preserveMultipleSlashes) {
              for (let i = 1; i < parts.length - 1; i++) {
                const p = parts[i];
                if (i === 1 && p === "" && parts[0] === "")
                  continue;
                if (p === "." || p === "") {
                  didSomething = true;
                  parts.splice(i, 1);
                  i--;
                }
              }
              if (parts[0] === "." && parts.length === 2 && (parts[1] === "." || parts[1] === "")) {
                didSomething = true;
                parts.pop();
              }
            }
            let dd = 0;
            while (-1 !== (dd = parts.indexOf("..", dd + 1))) {
              const p = parts[dd - 1];
              if (p && p !== "." && p !== ".." && p !== "**") {
                didSomething = true;
                const needDot = dd === 1 && parts[dd + 1] === "**";
                const splin = needDot ? ["."] : [];
                parts.splice(dd - 1, 2, ...splin);
                if (parts.length === 0)
                  parts.push("");
                dd -= 2;
              }
            }
          }
        } while (didSomething);
        return globParts;
      }
      // second phase: multi-pattern dedupes
      // {<pre>/*/<rest>,<pre>/<p>/<rest>} -> <pre>/*/<rest>
      // {<pre>/<rest>,<pre>/<rest>} -> <pre>/<rest>
      // {<pre>/**/<rest>,<pre>/<rest>} -> <pre>/**/<rest>
      //
      // {<pre>/**/<rest>,<pre>/**/<p>/<rest>} -> <pre>/**/<rest>
      // ^-- not valid because ** doens't follow symlinks
      secondPhasePreProcess(globParts) {
        for (let i = 0; i < globParts.length - 1; i++) {
          for (let j = i + 1; j < globParts.length; j++) {
            const matched = this.partsMatch(globParts[i], globParts[j], !this.preserveMultipleSlashes);
            if (matched) {
              globParts[i] = [];
              globParts[j] = matched;
              break;
            }
          }
        }
        return globParts.filter((gs) => gs.length);
      }
      partsMatch(a, b, emptyGSMatch = false) {
        let ai = 0;
        let bi = 0;
        let result = [];
        let which = "";
        while (ai < a.length && bi < b.length) {
          if (a[ai] === b[bi]) {
            result.push(which === "b" ? b[bi] : a[ai]);
            ai++;
            bi++;
          } else if (emptyGSMatch && a[ai] === "**" && b[bi] === a[ai + 1]) {
            result.push(a[ai]);
            ai++;
          } else if (emptyGSMatch && b[bi] === "**" && a[ai] === b[bi + 1]) {
            result.push(b[bi]);
            bi++;
          } else if (a[ai] === "*" && b[bi] && (this.options.dot || !b[bi].startsWith(".")) && b[bi] !== "**") {
            if (which === "b")
              return false;
            which = "a";
            result.push(a[ai]);
            ai++;
            bi++;
          } else if (b[bi] === "*" && a[ai] && (this.options.dot || !a[ai].startsWith(".")) && a[ai] !== "**") {
            if (which === "a")
              return false;
            which = "b";
            result.push(b[bi]);
            ai++;
            bi++;
          } else {
            return false;
          }
        }
        return a.length === b.length && result;
      }
      parseNegate() {
        if (this.nonegate)
          return;
        const pattern = this.pattern;
        let negate = false;
        let negateOffset = 0;
        for (let i = 0; i < pattern.length && pattern.charAt(i) === "!"; i++) {
          negate = !negate;
          negateOffset++;
        }
        if (negateOffset)
          this.pattern = pattern.slice(negateOffset);
        this.negate = negate;
      }
      // set partial to true to test if, for example,
      // "/a/b" matches the start of "/*/b/*/d"
      // Partial means, if you run out of file before you run
      // out of pattern, then that's fine, as long as all
      // the parts match.
      matchOne(file, pattern, partial = false) {
        let fileStartIndex = 0;
        let patternStartIndex = 0;
        if (this.isWindows) {
          const fileDrive = typeof file[0] === "string" && /^[a-z]:$/i.test(file[0]);
          const fileUNC = !fileDrive && file[0] === "" && file[1] === "" && file[2] === "?" && /^[a-z]:$/i.test(file[3]);
          const patternDrive = typeof pattern[0] === "string" && /^[a-z]:$/i.test(pattern[0]);
          const patternUNC = !patternDrive && pattern[0] === "" && pattern[1] === "" && pattern[2] === "?" && typeof pattern[3] === "string" && /^[a-z]:$/i.test(pattern[3]);
          const fdi = fileUNC ? 3 : fileDrive ? 0 : void 0;
          const pdi = patternUNC ? 3 : patternDrive ? 0 : void 0;
          if (typeof fdi === "number" && typeof pdi === "number") {
            const [fd, pd] = [
              file[fdi],
              pattern[pdi]
            ];
            if (fd.toLowerCase() === pd.toLowerCase()) {
              pattern[pdi] = fd;
              patternStartIndex = pdi;
              fileStartIndex = fdi;
            }
          }
        }
        const { optimizationLevel = 1 } = this.options;
        if (optimizationLevel >= 2) {
          file = this.levelTwoFileOptimize(file);
        }
        if (pattern.includes(GLOBSTAR)) {
          return this.#matchGlobstar(file, pattern, partial, fileStartIndex, patternStartIndex);
        }
        return this.#matchOne(file, pattern, partial, fileStartIndex, patternStartIndex);
      }
      #matchGlobstar(file, pattern, partial, fileIndex, patternIndex) {
        const firstgs = pattern.indexOf(GLOBSTAR, patternIndex);
        const lastgs = pattern.lastIndexOf(GLOBSTAR);
        const [head, body, tail] = partial ? [
          pattern.slice(patternIndex, firstgs),
          pattern.slice(firstgs + 1),
          []
        ] : [
          pattern.slice(patternIndex, firstgs),
          pattern.slice(firstgs + 1, lastgs),
          pattern.slice(lastgs + 1)
        ];
        if (head.length) {
          const fileHead = file.slice(fileIndex, fileIndex + head.length);
          if (!this.#matchOne(fileHead, head, partial, 0, 0)) {
            return false;
          }
          fileIndex += head.length;
          patternIndex += head.length;
        }
        let fileTailMatch = 0;
        if (tail.length) {
          if (tail.length + fileIndex > file.length)
            return false;
          let tailStart = file.length - tail.length;
          if (this.#matchOne(file, tail, partial, tailStart, 0)) {
            fileTailMatch = tail.length;
          } else {
            if (file[file.length - 1] !== "" || fileIndex + tail.length === file.length) {
              return false;
            }
            tailStart--;
            if (!this.#matchOne(file, tail, partial, tailStart, 0)) {
              return false;
            }
            fileTailMatch = tail.length + 1;
          }
        }
        if (!body.length) {
          let sawSome = !!fileTailMatch;
          for (let i2 = fileIndex; i2 < file.length - fileTailMatch; i2++) {
            const f = String(file[i2]);
            sawSome = true;
            if (f === "." || f === ".." || !this.options.dot && f.startsWith(".")) {
              return false;
            }
          }
          return partial || sawSome;
        }
        const bodySegments = [[[], 0]];
        let currentBody = bodySegments[0];
        let nonGsParts = 0;
        const nonGsPartsSums = [0];
        for (const b of body) {
          if (b === GLOBSTAR) {
            nonGsPartsSums.push(nonGsParts);
            currentBody = [[], 0];
            bodySegments.push(currentBody);
          } else {
            currentBody[0].push(b);
            nonGsParts++;
          }
        }
        let i = bodySegments.length - 1;
        const fileLength = file.length - fileTailMatch;
        for (const b of bodySegments) {
          b[1] = fileLength - (nonGsPartsSums[i--] + b[0].length);
        }
        return !!this.#matchGlobStarBodySections(file, bodySegments, fileIndex, 0, partial, 0, !!fileTailMatch);
      }
      // return false for "nope, not matching"
      // return null for "not matching, cannot keep trying"
      #matchGlobStarBodySections(file, bodySegments, fileIndex, bodyIndex, partial, globStarDepth, sawTail) {
        const bs = bodySegments[bodyIndex];
        if (!bs) {
          for (let i = fileIndex; i < file.length; i++) {
            sawTail = true;
            const f = file[i];
            if (f === "." || f === ".." || !this.options.dot && f.startsWith(".")) {
              return false;
            }
          }
          return sawTail;
        }
        const [body, after] = bs;
        while (fileIndex <= after) {
          const m = this.#matchOne(file.slice(0, fileIndex + body.length), body, partial, fileIndex, 0);
          if (m && globStarDepth < this.maxGlobstarRecursion) {
            const sub = this.#matchGlobStarBodySections(file, bodySegments, fileIndex + body.length, bodyIndex + 1, partial, globStarDepth + 1, sawTail);
            if (sub !== false) {
              return sub;
            }
          }
          const f = file[fileIndex];
          if (f === "." || f === ".." || !this.options.dot && f.startsWith(".")) {
            return false;
          }
          fileIndex++;
        }
        return partial || null;
      }
      #matchOne(file, pattern, partial, fileIndex, patternIndex) {
        let fi;
        let pi;
        let pl;
        let fl;
        for (fi = fileIndex, pi = patternIndex, fl = file.length, pl = pattern.length; fi < fl && pi < pl; fi++, pi++) {
          this.debug("matchOne loop");
          let p = pattern[pi];
          let f = file[fi];
          this.debug(pattern, p, f);
          if (p === false || p === GLOBSTAR) {
            return false;
          }
          let hit;
          if (typeof p === "string") {
            hit = f === p;
            this.debug("string match", p, f, hit);
          } else {
            hit = p.test(f);
            this.debug("pattern match", p, f, hit);
          }
          if (!hit)
            return false;
        }
        if (fi === fl && pi === pl) {
          return true;
        } else if (fi === fl) {
          return partial;
        } else if (pi === pl) {
          return fi === fl - 1 && file[fi] === "";
        } else {
          throw new Error("wtf?");
        }
      }
      braceExpand() {
        return braceExpand(this.pattern, this.options);
      }
      parse(pattern) {
        assertValidPattern(pattern);
        const options = this.options;
        if (pattern === "**")
          return GLOBSTAR;
        if (pattern === "")
          return "";
        let m;
        let fastTest = null;
        if (m = pattern.match(starRE)) {
          fastTest = options.dot ? starTestDot : starTest;
        } else if (m = pattern.match(starDotExtRE)) {
          fastTest = (options.nocase ? options.dot ? starDotExtTestNocaseDot : starDotExtTestNocase : options.dot ? starDotExtTestDot : starDotExtTest)(m[1]);
        } else if (m = pattern.match(qmarksRE)) {
          fastTest = (options.nocase ? options.dot ? qmarksTestNocaseDot : qmarksTestNocase : options.dot ? qmarksTestDot : qmarksTest)(m);
        } else if (m = pattern.match(starDotStarRE)) {
          fastTest = options.dot ? starDotStarTestDot : starDotStarTest;
        } else if (m = pattern.match(dotStarRE)) {
          fastTest = dotStarTest;
        }
        const re = AST.fromGlob(pattern, this.options).toMMPattern();
        if (fastTest && typeof re === "object") {
          Reflect.defineProperty(re, "test", { value: fastTest });
        }
        return re;
      }
      makeRe() {
        if (this.regexp || this.regexp === false)
          return this.regexp;
        const set = this.set;
        if (!set.length) {
          this.regexp = false;
          return this.regexp;
        }
        const options = this.options;
        const twoStar = options.noglobstar ? star2 : options.dot ? twoStarDot : twoStarNoDot;
        const flags = new Set(options.nocase ? ["i"] : []);
        let re = set.map((pattern) => {
          const pp = pattern.map((p) => {
            if (p instanceof RegExp) {
              for (const f of p.flags.split(""))
                flags.add(f);
            }
            return typeof p === "string" ? regExpEscape2(p) : p === GLOBSTAR ? GLOBSTAR : p._src;
          });
          pp.forEach((p, i) => {
            const next = pp[i + 1];
            const prev = pp[i - 1];
            if (p !== GLOBSTAR || prev === GLOBSTAR) {
              return;
            }
            if (prev === void 0) {
              if (next !== void 0 && next !== GLOBSTAR) {
                pp[i + 1] = "(?:\\/|" + twoStar + "\\/)?" + next;
              } else {
                pp[i] = twoStar;
              }
            } else if (next === void 0) {
              pp[i - 1] = prev + "(?:\\/|\\/" + twoStar + ")?";
            } else if (next !== GLOBSTAR) {
              pp[i - 1] = prev + "(?:\\/|\\/" + twoStar + "\\/)" + next;
              pp[i + 1] = GLOBSTAR;
            }
          });
          const filtered = pp.filter((p) => p !== GLOBSTAR);
          if (this.partial && filtered.length >= 1) {
            const prefixes = [];
            for (let i = 1; i <= filtered.length; i++) {
              prefixes.push(filtered.slice(0, i).join("/"));
            }
            return "(?:" + prefixes.join("|") + ")";
          }
          return filtered.join("/");
        }).join("|");
        const [open, close] = set.length > 1 ? ["(?:", ")"] : ["", ""];
        re = "^" + open + re + close + "$";
        if (this.partial) {
          re = "^(?:\\/|" + open + re.slice(1, -1) + close + ")$";
        }
        if (this.negate)
          re = "^(?!" + re + ").+$";
        try {
          this.regexp = new RegExp(re, [...flags].join(""));
        } catch {
          this.regexp = false;
        }
        return this.regexp;
      }
      slashSplit(p) {
        if (this.preserveMultipleSlashes) {
          return p.split("/");
        } else if (this.isWindows && /^\/\/[^/]+/.test(p)) {
          return ["", ...p.split(/\/+/)];
        } else {
          return p.split(/\/+/);
        }
      }
      match(f, partial = this.partial) {
        this.debug("match", f, this.pattern);
        if (this.comment) {
          return false;
        }
        if (this.empty) {
          return f === "";
        }
        if (f === "/" && partial) {
          return true;
        }
        const options = this.options;
        if (this.isWindows) {
          f = f.split("\\").join("/");
        }
        const ff = this.slashSplit(f);
        this.debug(this.pattern, "split", ff);
        const set = this.set;
        this.debug(this.pattern, "set", set);
        let filename = ff[ff.length - 1];
        if (!filename) {
          for (let i = ff.length - 2; !filename && i >= 0; i--) {
            filename = ff[i];
          }
        }
        for (const pattern of set) {
          let file = ff;
          if (options.matchBase && pattern.length === 1) {
            file = [filename];
          }
          const hit = this.matchOne(file, pattern, partial);
          if (hit) {
            if (options.flipNegate) {
              return true;
            }
            return !this.negate;
          }
        }
        if (options.flipNegate) {
          return false;
        }
        return this.negate;
      }
      static defaults(def) {
        return minimatch.defaults(def).Minimatch;
      }
    };
    minimatch.AST = AST;
    minimatch.Minimatch = Minimatch;
    minimatch.escape = escape;
    minimatch.unescape = unescape;
  }
});

// src/lib/filter.ts
function buildFilter(opts) {
  const { files, include, exclude } = opts;
  const fileSet = files && files.length > 0 ? new Set(files) : null;
  const includePatterns = include && include.length > 0 ? include : null;
  const excludePatterns = exclude && exclude.length > 0 ? exclude : null;
  return (file) => {
    const filePath = file.path;
    if (fileSet !== null) {
      return fileSet.has(filePath);
    }
    if (excludePatterns !== null) {
      for (const pattern of excludePatterns) {
        if (minimatch(filePath, pattern, { dot: true })) {
          return false;
        }
      }
    }
    if (includePatterns !== null) {
      for (const pattern of includePatterns) {
        if (minimatch(filePath, pattern, { dot: true })) {
          return true;
        }
      }
      return false;
    }
    return true;
  };
}
var init_filter = __esm({
  "src/lib/filter.ts"() {
    init_esm3();
  }
});

// src/transfer/progress.ts
function formatDownloadPlanSummary(fileCount, totalBytes, outputDir) {
  return `Download: ${fileCount} files | ${formatBytes(totalBytes)} | ${outputDir}`;
}
function normalizeDownloadThreads(raw, fallback = DEFAULT_PARALLEL_FILES) {
  const safeFallback = Number.isFinite(fallback) && fallback >= 1 ? Math.floor(fallback) : DEFAULT_PARALLEL_FILES;
  if (raw === void 0 || !Number.isFinite(raw) || raw < 1) {
    return safeFallback;
  }
  return Math.floor(raw);
}
var DownloadProgressAggregator, LowSpeedMonitor, DEFAULT_PARALLEL_FILES;
var init_progress = __esm({
  "src/transfer/progress.ts"() {
    init_format();
    DownloadProgressAggregator = class {
      constructor(totalBytes, startTime = performance.now()) {
        this.totalBytes = totalBytes;
        this.startTime = startTime;
      }
      totalBytes;
      startTime;
      files = /* @__PURE__ */ new Map();
      completedFiles = /* @__PURE__ */ new Set();
      completedBytes = 0;
      update(fileId, sample, now = performance.now()) {
        this.files.set(fileId, {
          downloadedBytes: Math.max(0, sample.downloadedBytes),
          speed: Math.max(0, Number.isFinite(sample.speed) ? sample.speed : 0)
        });
        return this.snapshot(now);
      }
      complete(fileId, fileBytes, status) {
        this.files.delete(fileId);
        if ((status === "downloaded" || status === "skipped") && !this.completedFiles.has(fileId)) {
          this.completedFiles.add(fileId);
          this.completedBytes += Math.max(0, fileBytes);
        }
        return this.snapshot();
      }
      snapshot(now = performance.now()) {
        let activeBytes = 0;
        let speed = 0;
        for (const file of this.files.values()) {
          activeBytes += file.downloadedBytes;
          speed += file.speed;
        }
        const downloadedBytes = this.completedBytes + activeBytes;
        const elapsedSeconds = Math.max(0, (now - this.startTime) / 1e3);
        const averageSpeed = elapsedSeconds > 0 ? downloadedBytes / elapsedSeconds : 0;
        const percent = this.totalBytes > 0 ? Math.round(downloadedBytes / this.totalBytes * 1e3) / 10 : null;
        const etaSeconds = averageSpeed > 0 && this.totalBytes > downloadedBytes ? Math.ceil((this.totalBytes - downloadedBytes) / averageSpeed) : null;
        return {
          downloadedBytes,
          speed,
          averageSpeed,
          percent,
          etaSeconds
        };
      }
    };
    LowSpeedMonitor = class {
      belowSince;
      triggered = false;
      thresholdBytesPerSecond;
      durationMs;
      constructor(opts = {}) {
        this.thresholdBytesPerSecond = opts.thresholdBytesPerSecond ?? 100 * 1024;
        this.durationMs = opts.durationMs ?? 6e4;
      }
      update(speedBytesPerSecond, now = performance.now()) {
        if (this.triggered) return false;
        const isLow = !Number.isFinite(speedBytesPerSecond) || speedBytesPerSecond <= this.thresholdBytesPerSecond;
        if (!isLow) {
          this.belowSince = void 0;
          return false;
        }
        this.belowSince ??= now;
        if (now - this.belowSince < this.durationMs) return false;
        this.triggered = true;
        return true;
      }
      reset() {
        this.belowSince = void 0;
        this.triggered = false;
      }
    };
    DEFAULT_PARALLEL_FILES = 8;
  }
});

// src/adapters/huggingface.ts
function encodeFilePath(filePath) {
  return filePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}
var HuggingFaceAdapter;
var init_huggingface = __esm({
  "src/adapters/huggingface.ts"() {
    init_types();
    init_client();
    init_auth();
    HuggingFaceAdapter = class {
      /** Base URL for the Hugging Face Hub. */
      baseUrl;
      /** Authentication token, resolved lazily if not provided. */
      token;
      /**
       * @param opts       - Optional configuration.
       * @param opts.baseUrl - Override the default base URL (used by hf-mirror).
       * @param opts.token   - Explicit auth token (skips env/config resolution).
       */
      constructor(opts) {
        this.baseUrl = opts?.baseUrl ?? "https://huggingface.co";
        this.token = opts?.token;
      }
      // -------------------------------------------------------------------------
      // SourceAdapter implementation
      // -------------------------------------------------------------------------
      /**
       * {@inheritdoc SourceAdapter.resolve}
       */
      async resolve(repoId, repoType, revision) {
        const rev = revision ?? "main";
        const resolvedToken = this.token ?? resolveToken("hf" /* Hf */);
        const apiPath = repoType === "model" /* Model */ ? `/api/models/${repoId}` : `/api/datasets/${repoId}`;
        const url = `${this.baseUrl}${apiPath}?blobs=true`;
        const headers = {
          ...authHeaders(resolvedToken)
        };
        const res = await mirrorFetch(url, { headers });
        if (!res.ok) {
          throw new Error(
            `Failed to resolve ${repoType} "${repoId}" on Hugging Face: ${res.status} ${res.statusText}`
          );
        }
        const info = await res.json();
        const siblings = info.siblings ?? [];
        const files = siblings.map((s) => ({
          path: s.rfilename ?? s.filename ?? "",
          size: s.size ?? s.lfs?.size,
          sha256: s.lfs?.sha256,
          lfs: s.lfs !== void 0 && s.lfs !== null
        }));
        return {
          id: repoId,
          source: "hf" /* Hf */,
          revision: rev,
          repoType,
          files
        };
      }
      /**
       * {@inheritdoc SourceAdapter.listFiles}
       *
       * On Hugging Face the file list is already populated by {@link resolve},
       * so this method simply re-fetches the API for a fresh listing.
       */
      async listFiles(repo) {
        const refreshed = await this.resolve(repo.id, repo.repoType, repo.revision);
        return refreshed.files;
      }
      /**
       * {@inheritdoc SourceAdapter.downloadUrl}
       *
       * URL format: `https://huggingface.co/{id}/resolve/{rev}/{path}`
       */
      downloadUrl(repo, filePath) {
        const encodedPath = encodeFilePath(filePath);
        return `${this.baseUrl}/${repo.id}/resolve/${repo.revision}/${encodedPath}`;
      }
      /**
       * {@inheritdoc SourceAdapter.search}
       *
       * Search is not supported on the official Hub via this adapter.
       */
      async search(_query) {
        throw new Error(
          "Search is not supported on Hugging Face Hub via this adapter. Use ModelScope search instead."
        );
      }
    };
  }
});

// src/adapters/hf-mirror.ts
var HF_MIRROR_BASE_URL, HfMirrorAdapter;
var init_hf_mirror = __esm({
  "src/adapters/hf-mirror.ts"() {
    init_huggingface();
    HF_MIRROR_BASE_URL = "https://hf-mirror.com";
    HfMirrorAdapter = class extends HuggingFaceAdapter {
      /**
       * @param opts       - Optional configuration.
       * @param opts.baseUrl - Override the mirror base URL.
       * @param opts.token   - Explicit auth token (skips env/config resolution).
       */
      constructor(opts) {
        super({
          baseUrl: opts?.baseUrl ?? HF_MIRROR_BASE_URL,
          token: opts?.token
        });
      }
    };
  }
});

// src/adapters/modelscope.ts
function mapPrefix(repoId) {
  const slashIdx = repoId.indexOf("/");
  if (slashIdx === -1) return repoId;
  const prefix = repoId.slice(0, slashIdx);
  const mapped = PREFIX_MAPPINGS[prefix];
  if (mapped) {
    return `${mapped}${repoId.slice(slashIdx)}`;
  }
  return repoId;
}
function encodeFilePath2(filePath) {
  return filePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}
var PREFIX_MAPPINGS, ModelScopeAdapter;
var init_modelscope = __esm({
  "src/adapters/modelscope.ts"() {
    init_types();
    init_client();
    init_auth();
    PREFIX_MAPPINGS = {
      "meta-llama": "LLM-Research"
    };
    ModelScopeAdapter = class {
      /** Base URL for the ModelScope API. */
      baseUrl;
      /** Authentication token, resolved lazily if not provided. */
      token;
      /**
       * @param opts       - Optional configuration.
       * @param opts.baseUrl - Override the default base URL.
       * @param opts.token   - Explicit auth token (skips env/config resolution).
       */
      constructor(opts) {
        this.baseUrl = opts?.baseUrl ?? "https://modelscope.cn";
        this.token = opts?.token;
      }
      // -------------------------------------------------------------------------
      // SourceAdapter implementation
      // -------------------------------------------------------------------------
      /**
       * {@inheritdoc SourceAdapter.resolve}
       */
      async resolve(repoId, repoType, revision) {
        const resolvedToken = this.token ?? resolveToken("modelscope" /* ModelScope */);
        const headers = msAuthHeaders(resolvedToken);
        const mappedId = mapPrefix(repoId);
        const metaPath = repoType === "model" /* Model */ ? `/api/v1/models/${mappedId}` : `/api/v1/datasets/${mappedId}`;
        const metaRes = await mirrorFetch(`${this.baseUrl}${metaPath}`, { headers });
        if (!metaRes.ok) {
          throw new Error(
            `Failed to resolve ${repoType} "${mappedId}" on ModelScope: ${metaRes.status} ${metaRes.statusText}`
          );
        }
        const meta = await metaRes.json();
        const rev = revision ?? meta.default_branch ?? "master";
        const files = repoType === "model" /* Model */ ? await this.fetchModelFiles(mappedId, rev, headers) : await this.fetchDatasetFiles(mappedId, rev, headers);
        return {
          id: mappedId,
          source: "modelscope" /* ModelScope */,
          revision: rev,
          repoType,
          files
        };
      }
      /**
       * {@inheritdoc SourceAdapter.listFiles}
       */
      async listFiles(repo) {
        const resolvedToken = this.token ?? resolveToken("modelscope" /* ModelScope */);
        const headers = msAuthHeaders(resolvedToken);
        return repo.repoType === "model" /* Model */ ? this.fetchModelFiles(repo.id, repo.revision, headers) : this.fetchDatasetFiles(repo.id, repo.revision, headers);
      }
      /**
       * {@inheritdoc SourceAdapter.downloadUrl}
       *
       * URL format: `https://modelscope.cn/models/{id}/resolve/{rev}/{path}`
       *
       * For datasets the path prefix changes to `datasets/` instead of `models/`.
       */
      downloadUrl(repo, filePath) {
        const typePrefix = repo.repoType === "model" /* Model */ ? "models" : "datasets";
        const encodedPath = encodeFilePath2(filePath);
        return `${this.baseUrl}/${typePrefix}/${repo.id}/resolve/${repo.revision}/${encodedPath}`;
      }
      /**
       * {@inheritdoc SourceAdapter.search}
       *
       * Searches ModelScope for models matching a query string.
       *
       * @param query - Search query (e.g. `"llama"`, `"stable diffusion"`).
       * @returns     - An array of model identifiers matching the query.
       */
      async search(query) {
        const resolvedToken = this.token ?? resolveToken("modelscope" /* ModelScope */);
        const headers = msAuthHeaders(resolvedToken);
        const searchUrl = `${this.baseUrl}/api/v1/models?Query=${encodeURIComponent(query)}&PageSize=20`;
        const res = await mirrorFetch(searchUrl, { headers });
        if (!res.ok) {
          throw new Error(
            `ModelScope search failed: ${res.status} ${res.statusText}`
          );
        }
        const body = await res.json();
        const models = body.Data?.Models ?? [];
        return models.map((m) => {
          if (m.Namespace && m.Name) {
            return `${m.Namespace}/${m.Name}`;
          }
          return m.Name;
        }).filter((name) => typeof name === "string" && name.length > 0);
      }
      // -------------------------------------------------------------------------
      // Private helpers
      // -------------------------------------------------------------------------
      /**
       * Fetch the file listing for a model repository using the recursive
       * `/repo/files` endpoint.
       */
      async fetchModelFiles(repoId, revision, headers) {
        const url = `${this.baseUrl}/api/v1/models/${repoId}/repo/files?Revision=${encodeURIComponent(revision)}`;
        const res = await mirrorFetch(url, { headers });
        if (!res.ok) {
          throw new Error(
            `Failed to list files for model "${repoId}": ${res.status} ${res.statusText}`
          );
        }
        const body = await res.json();
        const entries = body.Data?.Files ?? [];
        return entries.filter((f) => (f.Type ?? f.type) !== "tree").map((f) => ({
          path: f.Path ?? f.path ?? "",
          size: f.Size ?? f.size,
          sha256: f.Sha256 ?? f.sha256,
          lfs: void 0
        }));
      }
      /**
       * Fetch the file listing for a dataset repository using the paginated
       * tree API. ModelScope datasets can be large, so this fetches pages
       * until exhausted.
       */
      async fetchDatasetFiles(repoId, revision, headers) {
        const files = [];
        let page = 1;
        const pageSize = 100;
        while (true) {
          const url = `${this.baseUrl}/api/v1/datasets/${repoId}/repo/tree?Revision=${encodeURIComponent(revision)}&Page=${page}&PageSize=${pageSize}`;
          const res = await mirrorFetch(url, { headers });
          if (!res.ok) {
            throw new Error(
              `Failed to list files for dataset "${repoId}" (page ${page}): ${res.status} ${res.statusText}`
            );
          }
          const entries = await res.json();
          for (const entry of entries) {
            if (entry.type === "blob") {
              files.push({
                path: entry.path,
                size: entry.size
              });
            }
          }
          if (entries.length < pageSize) {
            break;
          }
          page++;
        }
        return files;
      }
    };
  }
});

// src/adapters/registry.ts
function getAdapter(kind, opts) {
  switch (kind) {
    case "hf" /* Hf */:
      return new HuggingFaceAdapter(opts);
    case "hf-mirror" /* HfMirror */:
      return new HfMirrorAdapter(opts);
    case "modelscope" /* ModelScope */:
      return new ModelScopeAdapter(opts);
    default: {
      const _exhaustive = kind;
      throw new Error(`Unknown source kind: ${String(_exhaustive)}`);
    }
  }
}
function autoDetect(repoId) {
  const lower = repoId.toLowerCase();
  if (lower.includes("modelscope.cn") || lower.startsWith("ai-modelscope/") || lower.startsWith("damo-") || lower.startsWith("iic/")) {
    return "modelscope" /* ModelScope */;
  }
  if (lower.includes("hf-mirror")) {
    return "hf-mirror" /* HfMirror */;
  }
  return "hf-mirror" /* HfMirror */;
}
var init_registry = __esm({
  "src/adapters/registry.ts"() {
    init_types();
    init_huggingface();
    init_hf_mirror();
    init_modelscope();
  }
});
function getHuggingFaceCacheDir() {
  return path6.join(os2.homedir(), ".cache", "huggingface");
}
function getModelScopeCacheDir() {
  return path6.join(os2.homedir(), ".cache", "modelscope");
}
function sanitizePathComponent(component) {
  let safe = component.replace(/\s+/g, "_").replace(UNSAFE_CHARS_RE, "_").replace(TRAVERSAL_RE, "__");
  safe = safe.replace(/^[.\s]+|[.\s]+$/g, "");
  return safe || "_";
}
function resolveOutputDir(repoId, source, output) {
  if (output) {
    return path6.resolve(output);
  }
  let cacheDir;
  if (source === "modelscope") {
    cacheDir = getModelScopeCacheDir();
  } else {
    cacheDir = getHuggingFaceCacheDir();
  }
  const safeId = repoId.split("/").map(sanitizePathComponent).join("/");
  return path6.join(cacheDir, safeId);
}
var UNSAFE_CHARS_RE, TRAVERSAL_RE;
var init_paths = __esm({
  "src/store/paths.ts"() {
    UNSAFE_CHARS_RE = /[<>:"|?*\x00-\x1f]/g;
    TRAVERSAL_RE = /\.\./g;
  }
});
function effectiveFileConcurrency(threads) {
  const requested = normalizeDownloadThreads(threads, MAX_SOCKETS_PER_FILE);
  return Math.max(1, Math.min(requested, MAX_SOCKETS_PER_FILE));
}
function chooseChunkSize(timeoutMs) {
  const seconds = Math.max(1, timeoutMs / 1e3);
  const byBudget = Math.floor(MIN_SUSTAINED_BYTES_PER_SECOND * seconds);
  const clamped = Math.max(MIN_CHUNK_SIZE, Math.min(DEFAULT_CHUNK_SIZE, byBudget));
  return Math.max(MIN_CHUNK_SIZE, Math.floor(clamped / MIN_CHUNK_SIZE) * MIN_CHUNK_SIZE);
}
function deriveSessionId(url, outputPath) {
  return createHash("sha256").update(`${url}\0${outputPath}`).digest("hex").slice(0, 16);
}
async function resolveUrl(url, opts) {
  const res = await mirrorFetch(url, {
    method: "HEAD",
    headers: opts?.headers,
    signal: opts?.signal,
    maxRetries: 1
  });
  return res.url || url;
}
async function migrateSessionForNewUrl(storeDir, newUrl, outputPath) {
  const newId = deriveSessionId(newUrl, outputPath);
  const store = new ResumeStore(storeDir);
  const existing = await store.load(newId);
  if (existing) return;
  const all = await store.listAll();
  const match2 = all.find(
    (s) => s.outputPath === outputPath && (s.status === "running" || s.status === "paused" || s.status === "cancelled" || s.status === "failed")
  );
  if (!match2) return;
  const migrated = {
    ...match2,
    id: newId,
    url: newUrl,
    status: "paused",
    updatedAt: Date.now()
  };
  await store.save(migrated);
  await store.delete(match2.id);
}
function createEngine(opts) {
  const initialConcurrency = effectiveFileConcurrency(opts.concurrency);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS2;
  return new DownloadEngine({
    storeDir: opts.storeDir ?? DEFAULT_RESUME_STORE_DIR,
    config: {
      concurrency: {
        initial: initialConcurrency,
        // Ceiling is real socket capacity: letting the scheduler climb past it
        // only deepens the queue that chunks wait in while their per-chunk
        // timeout drains. Floor stays at 1 so error-rate scale-down still works.
        min: 1,
        max: MAX_SOCKETS_PER_FILE,
        adaptive: true
      },
      // Size chunks against the timeout instead of assuming a fast link; a slow
      // CDN must produce smaller chunks, not an aborted download.
      chunkSize: chooseChunkSize(timeoutMs),
      progressIntervalMs: 200,
      timeoutMs,
      retry: {
        maxAttempts: 5,
        baseDelayMs: 500,
        maxDelayMs: 3e4,
        jitterMs: 500
      },
      headers: opts.headers,
      fetch: getProxy() ? proxyFetch : void 0
    }
  });
}
async function downloadFile(item, url, opts) {
  const { targetPath, file } = item;
  const clock = opts.now ?? (() => performance.now());
  const maxAutoRecoveries = Math.max(0, Math.floor(opts.maxAutoRecoveries ?? 1));
  await mkdir(dirname(targetPath), { recursive: true });
  const finalUrl = await resolveUrl(url, {
    headers: opts.headers,
    signal: opts.signal
  });
  await migrateSessionForNewUrl(
    opts.storeDir ?? DEFAULT_RESUME_STORE_DIR,
    finalUrl,
    targetPath
  );
  let recoveries = 0;
  while (true) {
    const engine = createEngine(opts);
    const task = engine.createTask(finalUrl, targetPath);
    const dl = new DownloadTask(task);
    const lowSpeedMonitor = new LowSpeedMonitor({
      thresholdBytesPerSecond: opts.lowSpeedThresholdBytesPerSecond ?? DEFAULT_LOW_SPEED_THRESHOLD,
      durationMs: opts.lowSpeedDurationMs ?? DEFAULT_LOW_SPEED_DURATION_MS
    });
    let lastBytes;
    let lastTime;
    let downloadStartTime;
    let baselineBytes = 0;
    let recoveryRequested = false;
    let recoveryPromise;
    let externalCancelPromise;
    const requestRecovery = () => {
      if (recoveryRequested || opts.signal?.aborted || recoveries >= maxAutoRecoveries) {
        return;
      }
      recoveryRequested = true;
      recoveries += 1;
      console.warn(
        `  CDN slow (${Math.round(opts.lowSpeedThresholdBytesPerSecond ?? DEFAULT_LOW_SPEED_THRESHOLD)} B/s); reconnecting with resume...`
      );
      recoveryPromise = dl.cancel();
      void recoveryPromise.catch(() => void 0);
    };
    const onProgress = (p) => {
      const now = clock();
      let speed = 0;
      if (lastBytes === void 0 || lastTime === void 0) {
        baselineBytes = p.downloadedBytes;
        lastBytes = p.downloadedBytes;
        lastTime = now;
        downloadStartTime = now;
      } else {
        const elapsed = (now - lastTime) / 1e3;
        if (elapsed > 0) {
          speed = Math.max(0, (p.downloadedBytes - lastBytes) / elapsed);
        }
        lastBytes = p.downloadedBytes;
        lastTime = now;
      }
      const elapsedSinceStart = downloadStartTime === void 0 ? 0 : Math.max(0, (now - downloadStartTime) / 1e3);
      const averageSpeed = elapsedSinceStart > 0 ? Math.max(0, (p.downloadedBytes - baselineBytes) / elapsedSinceStart) : 0;
      opts.onProgress?.({
        filePath: item.file.path,
        downloadedBytes: p.downloadedBytes,
        speed,
        averageSpeed
      });
      if (maxAutoRecoveries > recoveries && lowSpeedMonitor.update(speed, now)) {
        requestRecovery();
      }
    };
    const onLog = ({ level, message }) => {
      if (level === "error") {
        console.error(`  [transferx] ${message}`);
      }
    };
    const onAbort = () => {
      externalCancelPromise ??= dl.cancel();
      void externalCancelPromise.catch(() => void 0);
    };
    dl.on("progress", onProgress);
    dl.on("log", onLog);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const session = await dl.start();
      if (file.size !== void 0 && session.downloadedBytes !== file.size) {
        throw new Error(
          `Size mismatch for ${file.path}: expected ${file.size}, got ${session.downloadedBytes}`
        );
      }
      return;
    } catch (err) {
      if (recoveryRequested) {
        await recoveryPromise;
        continue;
      }
      if (opts.signal?.aborted) {
        await externalCancelPromise;
      }
      throw normalizeTransferError(err, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS2);
    } finally {
      dl.off("progress", onProgress);
      dl.off("log", onLog);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }
}
function normalizeTransferError(err, timeoutMs) {
  if (!(err instanceof Error)) return err;
  const isAbortLike = err.name === "AbortError" || err.name === "TimeoutError" || /operation was aborted/i.test(err.message);
  if (!isAbortLike) return err;
  const annotated = new Error(
    `Transfer aborted after the ${Math.round(timeoutMs / 1e3)}s per-chunk budget expired (${err.message}). A chunk that finishes queueing for a socket only to start transferring late will hit this; reduce --threads if it recurs.`
  );
  annotated.name = "TransferTimeoutError";
  return annotated;
}
var DEFAULT_LOW_SPEED_THRESHOLD, DEFAULT_LOW_SPEED_DURATION_MS, DEFAULT_TIMEOUT_MS2, DEFAULT_CHUNK_SIZE, MIN_SUSTAINED_BYTES_PER_SECOND, DEFAULT_RESUME_STORE_DIR, MAX_SOCKETS_PER_FILE, MIN_CHUNK_SIZE;
var init_worker = __esm({
  "src/transfer/worker.ts"() {
    init_client();
    init_progress();
    DEFAULT_LOW_SPEED_THRESHOLD = 100 * 1024;
    DEFAULT_LOW_SPEED_DURATION_MS = 6e4;
    DEFAULT_TIMEOUT_MS2 = 12e4;
    DEFAULT_CHUNK_SIZE = 32 * 1024 * 1024;
    MIN_SUSTAINED_BYTES_PER_SECOND = 64 * 1024;
    DEFAULT_RESUME_STORE_DIR = ".transferx-downloads";
    MAX_SOCKETS_PER_FILE = 8;
    MIN_CHUNK_SIZE = 1 * 1024 * 1024;
  }
});

// src/transfer/orchestrator.ts
var orchestrator_exports = {};
__export(orchestrator_exports, {
  buildPlan: () => buildPlan,
  executePlan: () => executePlan,
  hasUnfinishedSession: () => hasUnfinishedSession
});
async function hasUnfinishedSession(storeDir, outputPath) {
  try {
    const store = new ResumeStore(storeDir);
    const sessions = await store.listAll();
    return sessions.some(
      (s) => s.outputPath === outputPath && UNFINISHED_SESSION_STATES.has(s.status)
    );
  } catch {
    return true;
  }
}
async function buildPlan(repo, outputDir, filter2) {
  const items = [];
  for (const file of repo.files) {
    if (!filter2(file)) continue;
    const targetPath = join(outputDir, file.path);
    items.push({ file, targetPath });
  }
  return items;
}
async function executePlan(plan, adapter, repo, opts) {
  const total = plan.length;
  const result = { downloaded: 0, skipped: 0, failed: 0 };
  if (total === 0) return result;
  const rawThreads = opts.threads ?? DEFAULT_PARALLEL_FILES;
  const threads = normalizeDownloadThreads(rawThreads);
  const concurrency = Math.min(threads, total);
  for (let i = 0; i < total; i += concurrency) {
    if (opts.signal?.aborted) break;
    const batch = plan.slice(i, i + concurrency);
    const promises = batch.map((item, batchIdx) => {
      const index = i + batchIdx;
      opts.onFileStart?.(item, index, total);
      return (async () => {
        let completionStatus = "failed";
        try {
          const url = adapter.downloadUrl(repo, item.file.path);
          let wasSkipped = false;
          try {
            const stats = await stat(item.targetPath);
            if (item.file.size !== void 0 && stats.size === item.file.size) {
              const hasPartialSession = await hasUnfinishedSession(
                opts.storeDir ?? DEFAULT_RESUME_STORE_DIR,
                item.targetPath
              );
              if (!hasPartialSession) {
                wasSkipped = true;
                completionStatus = "skipped";
              }
            }
          } catch {
          }
          if (!wasSkipped) {
            await downloadFile(item, url, {
              signal: opts.signal,
              headers: opts.headers,
              onProgress: opts.onProgress,
              // Always saturate the per-file pool; `threads` only decides how
              // many files run concurrently.
              concurrency: MAX_SOCKETS_PER_FILE,
              storeDir: opts.storeDir,
              lowSpeedThresholdBytesPerSecond: opts.lowSpeedThresholdBytesPerSecond,
              lowSpeedDurationMs: opts.lowSpeedDurationMs,
              maxAutoRecoveries: opts.maxAutoRecoveries
            });
            completionStatus = "downloaded";
          }
          result[wasSkipped ? "skipped" : "downloaded"]++;
        } catch (err) {
          const cancelled = opts.signal?.aborted === true;
          completionStatus = cancelled ? "cancelled" : "failed";
          if (!cancelled) {
            result.failed++;
            const message = err instanceof Error ? err.message : String(err);
            console.error(`Failed to download ${item.file.path}: ${message}`);
          }
        } finally {
          opts.onFileComplete?.(item, index, total, completionStatus);
        }
      })();
    });
    await Promise.all(promises);
  }
  return result;
}
var UNFINISHED_SESSION_STATES;
var init_orchestrator = __esm({
  "src/transfer/orchestrator.ts"() {
    init_worker();
    init_progress();
    UNFINISHED_SESSION_STATES = /* @__PURE__ */ new Set([
      "running",
      "paused",
      "cancelled",
      "failed"
    ]);
  }
});
function resolveSource(args) {
  if (args.source) {
    return args.source;
  }
  return autoDetect(args.repoId);
}
async function handlePull(args) {
  try {
    const config = await loadConfig();
    const source = resolveSource(args);
    const token = resolveToken(source, args.token) ?? config.token;
    const adapter = getAdapter(source, { token: token ?? void 0 });
    const repoType = args.repoType ?? "model" /* Model */;
    const repo = await adapter.resolve(args.repoId, repoType);
    const filter2 = buildFilter({
      files: args.files,
      include: args.include,
      exclude: args.exclude
    });
    const filteredFiles = repo.files.filter(filter2);
    if (filteredFiles.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: `No files matched the filter criteria for ${repo.id}. The repository contains ${repo.files.length} file(s) total.`
          }
        ]
      };
    }
    const outputDir = args.output ?? resolveOutputDir(repo.id, repo.source);
    const plan = await buildPlan(repo, outputDir, filter2);
    const threads = args.threads ?? config.threads;
    const result = await executePlan(plan, adapter, repo, { threads });
    const totalSize = filteredFiles.reduce((sum, f) => sum + (f.size ?? 0), 0);
    const lines = [
      `Successfully downloaded from ${repo.id}`,
      `  Source      : ${source}`,
      `  Revision    : ${repo.revision}`,
      `  Files       : ${result.downloaded} downloaded, ${result.skipped} skipped (already exist)`,
      `  Total size  : ${formatBytes(totalSize)}`,
      `  Output      : ${outputDir}`
    ];
    if (result.failed > 0) {
      lines.push(`  Failed      : ${result.failed}`);
    }
    return {
      content: [{ type: "text", text: lines.join("\n") }]
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Pull failed: ${message}` }],
      isError: true
    };
  }
}
async function handleProbe(args) {
  try {
    const results = await probeAll({
      timeout: args.timeout,
      token: args.token
    });
    const best = chooseBest(results);
    const lines = ["Source probe results:", ""];
    for (const r of results) {
      const status = r.available ? "available" : "UNAVAILABLE";
      const latency = r.latencyMs !== null ? `${r.latencyMs} ms` : "N/A";
      const errorNote = r.error ? ` -- ${r.error}` : "";
      lines.push(`  ${r.source.padEnd(12)} ${status.padEnd(12)} latency ${latency}${errorNote}`);
    }
    lines.push("");
    lines.push(`Recommended source: ${best}`);
    return {
      content: [{ type: "text", text: lines.join("\n") }]
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Probe failed: ${message}` }],
      isError: true
    };
  }
}
async function handleListFiles(args) {
  try {
    const source = resolveSource(args);
    const token = resolveToken(source, args.token);
    const adapter = getAdapter(source, { token });
    const repoType = args.repoType ?? "model" /* Model */;
    const repo = await adapter.resolve(args.repoId, repoType);
    const files = await adapter.listFiles(repo);
    const totalSize = files.reduce((sum, f) => sum + (f.size ?? 0), 0);
    const header = [
      `Repository : ${repo.id}`,
      `Source     : ${source}`,
      `Revision   : ${repo.revision}`,
      `Files      : ${files.length}`,
      `Total size : ${formatBytes(totalSize)}`,
      ""
    ].join("\n");
    const fileList = files.map((f) => {
      const size = f.size !== void 0 ? formatBytes(f.size) : "unknown";
      const lfs = f.lfs ? " [LFS]" : "";
      return `  ${f.path}  (${size})${lfs}`;
    }).join("\n");
    return {
      content: [{ type: "text", text: header + fileList }]
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `List files failed: ${message}` }],
      isError: true
    };
  }
}
function getTools() {
  return [
    {
      name: "mirrordl_pull",
      description: "Download a model or dataset repository from Hugging Face, HF Mirror, or ModelScope",
      schema: pullSchema,
      handler: handlePull
    },
    {
      name: "mirrordl_probe",
      description: "Probe all download sources for latency and availability, and return a recommendation",
      schema: probeSchema,
      handler: handleProbe
    },
    {
      name: "mirrordl_list_files",
      description: "List all files in a remote repository with their sizes",
      schema: listFilesSchema,
      handler: handleListFiles
    }
  ];
}
var pullSchema, probeSchema, listFilesSchema;
var init_tools = __esm({
  "src/mcp/tools.ts"() {
    init_types();
    init_probe();
    init_auth();
    init_registry();
    init_filter();
    init_format();
    init_config();
    init_orchestrator();
    init_paths();
    pullSchema = {
      repoId: z.string().describe('Repository identifier, e.g. "meta-llama/Llama-3-8B"'),
      source: z.enum(["hf", "hf-mirror", "modelscope"]).optional().describe("Upstream source to download from (auto-detected if omitted)"),
      repoType: z.enum(["model", "dataset"]).optional().describe("Repository type (auto-detected if omitted)"),
      output: z.string().optional().describe("Local output directory"),
      files: z.array(z.string()).optional().describe("Exact file paths to download (overrides include/exclude)"),
      include: z.array(z.string()).optional().describe("Glob patterns for files to include"),
      exclude: z.array(z.string()).optional().describe("Glob patterns for files to exclude"),
      token: z.string().optional().describe("Authentication token for private repos"),
      threads: z.number().optional().describe("Number of concurrent download threads")
    };
    probeSchema = {
      timeout: z.number().optional().describe("Timeout in milliseconds for each probe request (default 5000)"),
      token: z.string().optional().describe("Authentication token")
    };
    listFilesSchema = {
      repoId: z.string().describe('Repository identifier, e.g. "meta-llama/Llama-3-8B"'),
      source: z.enum(["hf", "hf-mirror", "modelscope"]).optional().describe("Upstream source (auto-detected if omitted)"),
      repoType: z.enum(["model", "dataset"]).optional().describe("Repository type (auto-detected if omitted)"),
      token: z.string().optional().describe("Authentication token")
    };
  }
});

// src/mcp/resources.ts
async function handleConfigRead(uri) {
  const config = await loadConfig();
  const sourceLabel = config.source ? SourceLabel[config.source] ?? config.source : "auto-detect";
  const lines = [
    "# mirrordl Configuration",
    "",
    "## Current Settings",
    "",
    "| Setting     | Value                       |",
    "|-------------|-----------------------------|",
    `| Threads     | ${config.threads ?? "default (4)"}                  |`,
    `| Cache Dir   | ${config.cacheDir ?? "default"}                     |`,
    `| Token       | ${config.token ? "(set)" : "(not set)"}              |`,
    `| Source      | ${sourceLabel.padEnd(27)}|`,
    `| Timeout     | ${config.timeout ?? "default (30000 ms)"}  |`,
    "",
    "## Configuration File Locations",
    "",
    "- **Windows:** `%APPDATA%/mirrordl/config.toml`",
    "- **macOS:**   `~/Library/Application Support/mirrordl/config.toml`",
    "- **Linux:**   `~/.config/mirrordl/config.toml`",
    "",
    "## Token Resolution Order",
    "",
    "1. CLI argument (explicit `--token` override)",
    "2. Environment variables:",
    "   - Hugging Face: `HF_TOKEN`, `HUGGING_FACE_HUB_TOKEN`",
    "   - ModelScope:   `MS_TOKEN`, `MODELSCOPE_TOKEN`",
    '3. Config file section (`[huggingface]` / `[modelscope]` -> `token = "..."`)'
  ];
  return {
    contents: [
      {
        uri: uri.href,
        text: lines.join("\n"),
        mimeType: "text/markdown"
      }
    ]
  };
}
async function handleSourcesStatusRead(uri) {
  const results = await probeAll();
  const best = chooseBest(results);
  const status = {
    sources: results.map((r) => ({
      name: r.source,
      label: SourceLabel[r.source] ?? r.source,
      available: r.available,
      latencyMs: r.latencyMs,
      error: r.error ?? null
    })),
    recommendation: {
      source: best,
      label: SourceLabel[best] ?? best
    }
  };
  return {
    contents: [
      {
        uri: uri.href,
        text: JSON.stringify(status, null, 2),
        mimeType: "application/json"
      }
    ]
  };
}
function getResources() {
  return [
    {
      name: "config",
      uri: "mirrordl://config",
      mimeType: "text/markdown",
      handler: handleConfigRead
    },
    {
      name: "sources-status",
      uri: "mirrordl://sources/status",
      mimeType: "application/json",
      handler: handleSourcesStatusRead
    }
  ];
}
var init_resources = __esm({
  "src/mcp/resources.ts"() {
    init_config();
    init_probe();
    init_types();
  }
});

// src/mcp/server.ts
var server_exports = {};
__export(server_exports, {
  startMcpServer: () => startMcpServer
});
function readVersion() {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgPath = join(here, "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}
function log(msg) {
  process.stderr.write(`[mirrordl] ${msg}
`);
}
async function startMcpServer() {
  log(`Starting MCP server v${VERSION}`);
  const server = new McpServer({
    name: "mirrordl",
    version: VERSION
  });
  const tools = getTools();
  for (const tool of tools) {
    server.tool(
      tool.name,
      tool.description,
      tool.schema,
      async (args) => {
        const result = await tool.handler(args);
        return result;
      }
    );
    log(`Registered tool: ${tool.name}`);
  }
  const resources = getResources();
  for (const resource of resources) {
    server.resource(
      resource.name,
      resource.uri,
      { mimeType: resource.mimeType },
      async (uri) => {
        const result = await resource.handler(uri);
        return result;
      }
    );
    log(`Registered resource: ${resource.name} (${resource.uri})`);
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log("MCP server ready -- listening on stdio");
}
var VERSION;
var init_server = __esm({
  "src/mcp/server.ts"() {
    init_tools();
    init_resources();
    VERSION = readVersion();
  }
});

// src/cli/probe.ts
init_probe();
init_types();

// src/cli/shared.ts
init_types();
function addCommonOptions(cmd, config = { download: true }) {
  const withCommon = cmd.option("--token <string>", "authentication token for private repos").option(
    "-s, --source <kind>",
    "upstream source: hf (huggingface.co), hf-mirror (hf-mirror.com) or modelscope; defaults to the fastest reachable source"
  ).option("--proxy <url>", "HTTP/HTTPS proxy URL (e.g. http://127.0.0.1:7890)");
  if (config.download !== false) {
    withCommon.option(
      "-t, --threads <n>",
      "how many files download at once (default 8, or the plan size if smaller). Each file always uses up to 8 parallel connections, so you normally do not need to touch this",
      parseInt
    ).option("-o, --output <dir>", "local output directory (defaults to the source cache)");
  }
  return withCommon;
}
function parseSourceChoice(source) {
  if (!source) return void 0;
  const normalised = source.trim().toLowerCase();
  if (normalised === "hf" || normalised === "huggingface" || normalised === "hugging-face" || normalised === "hugging_face") {
    return "hf" /* Hf */;
  }
  if (normalised === "hf-mirror" || normalised === "hf_mirror" || normalised === "mirror") {
    return "hf-mirror" /* HfMirror */;
  }
  if (normalised === "modelscope" || normalised === "ms") {
    return "modelscope" /* ModelScope */;
  }
  return void 0;
}

// src/cli/probe.ts
init_format();
init_client();
function pad(str, width, align = "left") {
  if (align === "right") return str.padStart(width);
  return str.padEnd(width);
}
function formatRow(result, recommended) {
  const label = SourceLabel[result.source];
  const latency = result.latencyMs !== null ? formatDuration(result.latencyMs) : "---";
  const status = result.available ? chalk.green("  OK  ") : chalk.red(" FAIL ");
  const star3 = result.source === recommended ? chalk.yellow(" <-- best") : "";
  const errorNote = result.error ? chalk.gray(` (${result.error})`) : "";
  return `  ${pad(label, 16)} ${pad(status, 8)} ${pad(latency, 10, "right")}${errorNote}${star3}`;
}
function probeCommand() {
  const cmd = addCommonOptions(
    new Command("probe").description("Probe upstream sources for latency and availability").option(
      "--timeout <ms>",
      "timeout in milliseconds for each probe request (default 5000)",
      parseInt
    ),
    { download: false }
  );
  cmd.action(async (opts) => {
    if (opts.proxy) {
      setProxy(opts.proxy);
      console.log(chalk.dim(`  Using proxy: ${opts.proxy}
`));
    }
    const token = opts.token;
    const timeout = opts.timeout;
    console.log(chalk.bold("\nProbing upstream sources...\n"));
    const results = await probeAll({ timeout, token });
    const explicitSource = parseSourceChoice(opts.source);
    const displayResults = explicitSource ? results.filter((r) => r.source === explicitSource) : results;
    const recommended = chooseBest(results);
    console.log(
      `  ${pad("Source", 16)} ${pad("Status", 8)} ${pad("Latency", 10, "right")}`
    );
    console.log(`  ${"-".repeat(42)}`);
    for (const result of displayResults) {
      console.log(formatRow(result, recommended));
    }
    const bestLabel = SourceLabel[recommended];
    console.log(
      `
  ${chalk.bold("Recommended source:")} ${chalk.cyan(bestLabel)}
`
    );
  });
  return cmd;
}

// src/cli/pull.ts
init_config();
init_filter();
init_format();
init_progress();
init_registry();
init_auth();
init_probe();
init_client();
var DEFAULT_SUBDIR = "checkpoints";
var FILENAME_RULES = [
  // --- Config files (not weight files, but still useful to route) ----------
  {
    label: "*.yaml, *.json, *.toml, *.cfg",
    subdir: "configs",
    test: (n) => /\.(?:ya?ml|json|toml|cfg)$/i.test(n)
  },
  // --- LoRA / LyCORIS -----------------------------------------------------
  {
    label: "lora, lycoris",
    subdir: "loras",
    test: (n) => /lora|lycoris/i.test(n)
  },
  // --- ControlNet ---------------------------------------------------------
  {
    label: "controlnet",
    subdir: "controlnet",
    test: (n) => /controlnet/i.test(n)
  },
  // --- VAE (must check before generic patterns) ---------------------------
  {
    label: "vae_approx (VAE approximation)",
    subdir: "vae_approx",
    test: (n) => /vae.?approx/i.test(n)
  },
  {
    label: "vae",
    subdir: "vae",
    test: (n) => /vae/i.test(n)
  },
  // --- Embeddings / Textual Inversion -------------------------------------
  {
    label: "embed, ti_, textual_inversion",
    subdir: "embeddings",
    test: (n) => /embed|ti_|textual.?inversion/i.test(n)
  },
  // --- Latent upscale (must be checked before generic "upscale") -----------
  {
    label: "latent upscale",
    subdir: "latent_upscale_models",
    test: (n) => /latent.*upscale|upscale.*latent/i.test(n)
  },
  // --- Upscale models -----------------------------------------------------
  {
    label: "upscale, esrgan, realesrgan, 4x, 2x",
    subdir: "upscale_models",
    test: (n) => /upscale|esrgan|realesrgan|4[xuup]|2[xuup]/i.test(n)
  },
  // --- Hypernetworks ------------------------------------------------------
  {
    label: "hypernetwork",
    subdir: "hypernetworks",
    test: (n) => /hypernetwork/i.test(n)
  },
  // --- Style models -------------------------------------------------------
  {
    label: "style + model",
    subdir: "style_models",
    test: (n) => /style.*model|style.*adapter/i.test(n)
  },
  // --- GLIGEN -------------------------------------------------------------
  {
    label: "gligen",
    subdir: "gligen",
    test: (n) => /gligen/i.test(n)
  },
  // --- PhotoMaker ---------------------------------------------------------
  {
    label: "photomaker",
    subdir: "photomaker",
    test: (n) => /photomaker/i.test(n)
  },
  // --- Diffusion models ---------------------------------------------------
  {
    label: "diffusion",
    subdir: "diffusion_models",
    test: (n) => /diffusion/i.test(n)
  },
  // --- UNet / DiT ---------------------------------------------------------
  {
    label: "unet, dit",
    subdir: "unet",
    test: (n) => /\bunet\b|dit/i.test(n)
  },
  // --- CLIP (vision-specific must come first) -----------------------------
  {
    label: "clip vision",
    subdir: "clip_vision",
    test: (n) => /clip.*vision|vision.*clip/i.test(n)
  },
  {
    label: "clip",
    subdir: "clip",
    test: (n) => /clip/i.test(n)
  },
  // --- Text encoders ------------------------------------------------------
  {
    label: "t5, gemma, llama, text_encoder, textencoder",
    subdir: "text_encoders",
    test: (n) => /t5|gemma|llama|text.?encoder/i.test(n)
  },
  // --- Audio encoders -----------------------------------------------------
  {
    label: "audio",
    subdir: "audio_encoders",
    test: (n) => /audio/i.test(n)
  },
  // --- Background removal -------------------------------------------------
  {
    label: "bg, rembg, background",
    subdir: "background_removal",
    test: (n) => /\bbg\b|rembg|background.?remov/i.test(n)
  },
  // --- Detection (YOLO, SAM, segment) ------------------------------------
  {
    label: "detection, yolo, sam, segment",
    subdir: "detection",
    test: (n) => /detection|yolo|\bsam\b|segment/i.test(n)
  },
  // --- Frame interpolation ------------------------------------------------
  {
    label: "interpolation, rife, frame",
    subdir: "frame_interpolation",
    test: (n) => /interpol|rife|\bframe/i.test(n)
  },
  // --- Optical flow -------------------------------------------------------
  {
    label: "optical, flow",
    subdir: "optical_flow",
    test: (n) => /optical|(?<!\w)flow(?!\w)/i.test(n)
  },
  // --- Geometry estimation ------------------------------------------------
  {
    label: "geometry, depth, normal",
    subdir: "geometry_estimation",
    test: (n) => /geometry|depth|normal/i.test(n)
  },
  // --- Diffusers format ---------------------------------------------------
  {
    label: "diffusers",
    subdir: "diffusers",
    test: (n) => /diffusers/i.test(n)
  },
  // --- Model patches ------------------------------------------------------
  {
    label: "patch",
    subdir: "model_patches",
    test: (n) => /\bpatch/i.test(n)
  },
  // --- Well-known checkpoint name prefixes --------------------------------
  {
    label: "sd1*, sd2*, sdxl, sd3, flux, wuerstchen, pixart, ltx, hunyuan",
    subdir: "checkpoints",
    test: (n) => /^sd[123x]|^sdxl|^sd3|^flux|^wuerstchen|^pixart|^ltx|^hunyuan/i.test(n)
  }
];
var REPO_PATH_RULES = [
  { pattern: "split_files/text_encoders", subdir: "text_encoders" },
  { pattern: "split_files/vae", subdir: "vae" },
  { pattern: "split_files/unet", subdir: "diffusion_models" },
  { pattern: "split_files/clip", subdir: "clip" }
];
function classifyModelFile(filename, repoPath) {
  const basename = path6.basename(filename);
  const nameLower = basename.toLowerCase();
  for (const rule of FILENAME_RULES) {
    if (rule.test(nameLower)) {
      return rule.subdir;
    }
  }
  if (repoPath) {
    const normalisedPath = repoPath.replace(/\\/g, "/").toLowerCase();
    for (const rule of REPO_PATH_RULES) {
      if (normalisedPath.includes(rule.pattern)) {
        return rule.subdir;
      }
    }
  }
  return DEFAULT_SUBDIR;
}
function getComfyuiModelDir(comfyuiRoot, subdir) {
  return path6.join(comfyuiRoot, "models", subdir);
}
var LMSTUDIO_MODELS_DIR = path6.join(os2.homedir(), ".lmstudio", "models");
function getLmstudioModelsDir(root) {
  if (root) {
    return path6.join(root, "models");
  }
  return LMSTUDIO_MODELS_DIR;
}
function getLmstudioModelDir(repoId, root) {
  const modelsDir = getLmstudioModelsDir(root);
  return path6.join(modelsDir, repoId);
}

// src/lib/quant.ts
var QUANT_PRESETS = {
  // ── GGUF K-quant family ──
  "q2_k": { name: "Q2_K", patterns: ["q2_k"], description: "2-bit quantization (K-quant, smallest)" },
  "q3_k_s": { name: "Q3_K_S", patterns: ["q3_k_s"], description: "3-bit quantization (K-quant, small)" },
  "q3_k_m": { name: "Q3_K_M", patterns: ["q3_k_m"], description: "3-bit quantization (K-quant, medium)" },
  "q3_k_l": { name: "Q3_K_L", patterns: ["q3_k_l"], description: "3-bit quantization (K-quant, large)" },
  "q4_0": { name: "Q4_0", patterns: ["q4_0"], description: "4-bit quantization (legacy)" },
  "q4_1": { name: "Q4_1", patterns: ["q4_1"], description: "4-bit quantization (legacy, slightly better)" },
  "q4_k_s": { name: "Q4_K_S", patterns: ["q4_k_s"], description: "4-bit quantization (K-quant, small)" },
  "q4_k_m": { name: "Q4_K_M", patterns: ["q4_k_m"], description: "4-bit quantization (K-quant, medium, recommended)" },
  "q5_0": { name: "Q5_0", patterns: ["q5_0"], description: "5-bit quantization (legacy)" },
  "q5_1": { name: "Q5_1", patterns: ["q5_1"], description: "5-bit quantization (legacy, slightly better)" },
  "q5_k_s": { name: "Q5_K_S", patterns: ["q5_k_s"], description: "5-bit quantization (K-quant, small)" },
  "q5_k_m": { name: "Q5_K_M", patterns: ["q5_k_m"], description: "5-bit quantization (K-quant, medium)" },
  "q6_k": { name: "Q6_K", patterns: ["q6_k"], description: "6-bit quantization (K-quant)" },
  "q8_0": { name: "Q8_0", patterns: ["q8_0"], description: "8-bit quantization (near lossless)" },
  // ── IQ (imatrix) family ──
  "iq1_s": { name: "IQ1_S", patterns: ["iq1_s"], description: "1-bit imatrix quantization (smallest)" },
  "iq1_m": { name: "IQ1_M", patterns: ["iq1_m"], description: "1-bit imatrix quantization (medium)" },
  "iq2_xxs": { name: "IQ2_XXS", patterns: ["iq2_xxs"], description: "2-bit imatrix quantization (ultra small)" },
  "iq2_xs": { name: "IQ2_XS", patterns: ["iq2_xs"], description: "2-bit imatrix quantization (extra small)" },
  "iq2_s": { name: "IQ2_S", patterns: ["iq2_s"], description: "2-bit imatrix quantization (small)" },
  "iq2_m": { name: "IQ2_M", patterns: ["iq2_m"], description: "2-bit imatrix quantization (medium)" },
  "iq2_l": { name: "IQ2_L", patterns: ["iq2_l"], description: "2-bit imatrix quantization (large)" },
  "iq2_xl": { name: "IQ2_XL", patterns: ["iq2_xl"], description: "2-bit imatrix quantization (extra large)" },
  "iq2_xxl": { name: "IQ2_XXL", patterns: ["iq2_xxl"], description: "2-bit imatrix quantization (ultra large)" },
  "iq3_xxs": { name: "IQ3_XXS", patterns: ["iq3_xxs"], description: "3-bit imatrix quantization (ultra small)" },
  "iq3_xs": { name: "IQ3_XS", patterns: ["iq3_xs"], description: "3-bit imatrix quantization (extra small)" },
  "iq3_s": { name: "IQ3_S", patterns: ["iq3_s"], description: "3-bit imatrix quantization (small)" },
  "iq3_m": { name: "IQ3_M", patterns: ["iq3_m"], description: "3-bit imatrix quantization (medium)" },
  "iq3_l": { name: "IQ3_L", patterns: ["iq3_l"], description: "3-bit imatrix quantization (large)" },
  "iq3_xl": { name: "IQ3_XL", patterns: ["iq3_xl"], description: "3-bit imatrix quantization (extra large)" },
  "iq4_xxs": { name: "IQ4_XXS", patterns: ["iq4_xxs"], description: "4-bit imatrix quantization (ultra small)" },
  "iq4_xs": { name: "IQ4_XS", patterns: ["iq4_xs"], description: "4-bit imatrix quantization (extra small)" },
  "iq4_nl": { name: "IQ4_NL", patterns: ["iq4_nl"], description: "4-bit imatrix quantization (non-linear)" },
  // ── UD (Ultra-Dense) family ──
  "ud_q2_k_xl": { name: "UD-Q2_K_XL", patterns: ["ud-q2_k_xl"], description: "Ultra-Dense Q2_K XL" },
  "ud_q3_k_xl": { name: "UD-Q3_K_XL", patterns: ["ud-q3_k_xl"], description: "Ultra-Dense Q3_K XL" },
  "ud_q4_k_xl": { name: "UD-Q4_K_XL", patterns: ["ud-q4_k_xl"], description: "Ultra-Dense Q4_K XL" },
  "ud_q8_k_xl": { name: "UD-Q8_K_XL", patterns: ["ud-q8_k_xl"], description: "Ultra-Dense Q8_K XL" },
  // ── Precision family ──
  "fp16": { name: "FP16", patterns: ["fp16"], description: "Half precision (16-bit float)" },
  "fp32": { name: "FP32", patterns: ["fp32"], description: "Full precision (32-bit float)" },
  "bf16": { name: "BF16", patterns: ["bf16"], description: "Brain float 16" },
  // ── Quantization method family ──
  "awq": { name: "AWQ", patterns: ["awq"], description: "Activation-aware Weight Quantization" },
  "gptq": { name: "GPTQ", patterns: ["gptq"], description: "GPTQ quantization" },
  "exl2": { name: "EXL2", patterns: ["exl2"], description: "ExLlamaV2 quantization" },
  "bnb": { name: "BnB", patterns: ["bitsandbytes", "bnb"], description: "BitsAndBytes quantization" },
  // ── Format family ──
  "gguf": { name: "GGUF", patterns: ["gguf"], description: "GGUF format (llama.cpp compatible)" },
  "safetensors": { name: "SafeTensors", patterns: ["safetensors"], description: "SafeTensors format" }
};
function matchQuant(filename, quant) {
  const preset = QUANT_PRESETS[quant.toLowerCase()];
  if (!preset) return false;
  const lower = filename.toLowerCase();
  return preset.patterns.some((p) => lower.includes(p));
}
function listQuantPresets() {
  return Object.entries(QUANT_PRESETS).map(([key, preset]) => ({
    key,
    name: preset.name,
    description: preset.description
  }));
}
var VISION_COMPANION_PATTERNS = [
  /mmproj/i,
  /clip[-_]?vision/i
];
function basenameOf(repoPath) {
  return repoPath.split("/").pop() ?? repoPath;
}
function isVisionCompanionFile(filename) {
  const lower = filename.toLowerCase();
  if (!lower.endsWith(".gguf")) return false;
  return VISION_COMPANION_PATTERNS.some((p) => p.test(lower));
}
var VISION_VARIANT_PRIORITY = ["bf16", "f16", "fp16", "q8_0"];
function visionVariantScore(filename) {
  const lower = filename.toLowerCase();
  for (let i = 0; i < VISION_VARIANT_PRIORITY.length; i++) {
    if (lower.includes(VISION_VARIANT_PRIORITY[i])) return i;
  }
  return VISION_VARIANT_PRIORITY.length;
}
function selectVisionCompanions(files) {
  const candidates = files.filter((f) => isVisionCompanionFile(basenameOf(f.path)));
  if (candidates.length === 0) return [];
  let best;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const score = visionVariantScore(basenameOf(candidate.path));
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best ? [best] : [];
}
function buildQuantSelection(repoFiles, baseFilter, quant) {
  if (!quant) {
    return { filter: baseFilter, companions: [] };
  }
  const hasMainMatch = repoFiles.some(
    (f) => baseFilter(f) && matchQuant(basenameOf(f.path), quant)
  );
  const companions = hasMainMatch ? selectVisionCompanions(repoFiles.filter((file) => baseFilter(file))) : [];
  const companionPaths = new Set(companions.map((f) => f.path));
  return {
    filter: (file) => baseFilter(file) && (matchQuant(basenameOf(file.path), quant) || companionPaths.has(file.path)),
    companions
  };
}

// src/cli/pull.ts
init_paths();

// src/store/links.ts
init_paths();
function hfCachePath(repo) {
  const cacheDir = getHuggingFaceCacheDir();
  const [org, repoName] = repo.id.split("/");
  const safeOrg = sanitizePathComponent(org ?? "unknown");
  const safeRepo = sanitizePathComponent(repoName ?? repo.id);
  const hubDir = path6.join(cacheDir, "hub", `models--${safeOrg}--${safeRepo}`);
  return path6.join(hubDir, "snapshots", sanitizePathComponent(repo.revision));
}
function msCachePath(repo) {
  const cacheDir = getModelScopeCacheDir();
  const [org, repoName] = repo.id.split("/");
  const safeOrg = sanitizePathComponent(org ?? "unknown");
  const safeRepo = sanitizePathComponent(repoName ?? repo.id);
  const hubDir = path6.join(cacheDir, "hub", safeOrg, safeRepo);
  return path6.join(hubDir, "snapshots", sanitizePathComponent(repo.revision));
}
async function createOneLink(target, linkPath) {
  await fs2.mkdir(path6.dirname(linkPath), { recursive: true });
  try {
    const stat2 = await fs2.lstat(linkPath);
    if (stat2.isSymbolicLink() || stat2.isFile()) {
      await fs2.rm(linkPath, { force: true });
    }
  } catch {
  }
  await fs2.symlink(target, linkPath, "file");
}
async function createCompatLinks(outputDir, repo, opts) {
  if (opts?.noSymlinks) return;
  const linkTarget = opts?.linkTarget ?? "all";
  if (linkTarget === "hf" || linkTarget === "all") {
    const hfRoot = hfCachePath(repo);
    for (const file of repo.files) {
      const target = path6.resolve(outputDir, file.path);
      const link = path6.join(hfRoot, file.path);
      await createOneLink(target, link);
    }
  }
  if (linkTarget === "modelscope" || linkTarget === "all") {
    const msRoot = msCachePath(repo);
    for (const file of repo.files) {
      const target = path6.resolve(outputDir, file.path);
      const link = path6.join(msRoot, file.path);
      await createOneLink(target, link);
    }
  }
}

// src/cli/pull.ts
init_types();
function displayPlan(plan, outputDir) {
  const totalBytes = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);
  console.log(chalk.bold(`
  ${formatDownloadPlanSummary(plan.length, totalBytes, outputDir)}`));
  for (const item of plan) {
    const size = item.file.size !== void 0 ? formatBytes(item.file.size) : "?";
    console.log(`  ${chalk.dim(size)} ${truncatePath(item.file.path)}`);
  }
  console.log("");
}
function createProgressDisplay(totalSize) {
  const aggregate = new DownloadProgressAggregator(totalSize, performance.now());
  return {
    setFileInfo(_index, _total) {
    },
    update(info) {
      const snapshot = aggregate.update(info.filePath, info, performance.now());
      const percent = snapshot.percent === null ? "?" : `${snapshot.percent.toFixed(1)}%`;
      const progressParts = [
        chalk.cyan(percent),
        chalk.green(formatSpeed(snapshot.speed)),
        `${formatBytes(snapshot.downloadedBytes)} / ${formatBytes(totalSize)}`
      ];
      if (snapshot.etaSeconds !== null && snapshot.etaSeconds > 0) {
        progressParts.push(chalk.dim(`ETA ${snapshot.etaSeconds}s`));
      }
      process.stdout.write(`\r${progressParts.join(" | ")}`);
    },
    complete(item, status) {
      const snapshot = aggregate.complete(item.file.path, item.file.size ?? 0, status);
      if (status !== "failed" && status !== "cancelled") {
        process.stdout.write(`\r  ${chalk.green(status === "skipped" ? "Skipped" : "Done")} ${truncatePath(item.file.path)} (${formatBytes(snapshot.downloadedBytes)}/${formatBytes(totalSize)})
`);
      }
    },
    finish() {
      process.stdout.write("\n");
    }
  };
}
function pullCommand() {
  const cmd = addCommonOptions(
    new Command("pull").description("Download a model or dataset repository").argument("[repoId]", 'repository identifier, optionally with "@quant" suffix to select a quantization (e.g. meta-llama/Llama-2-7b or org/repo@q4_k_m)').option("-m, --model <MODEL_ID>", "model repository ID").option("-d, --dataset <DATASET_ID>", "dataset repository ID").option("--repo-type <type>", "repository type: model or dataset").option("--revision <rev>", "specific revision / branch / tag").option("-f, --file <path>", "exact file path to download (repeatable)", collectFiles, []).option("--include <pattern>", "glob pattern for files to include (repeatable)", collectArray, []).option("--exclude <pattern>", "glob pattern for files to exclude (repeatable)", collectArray, []).option("-q, --quant <type>", "download specific quantization version (e.g. q4_k_m, fp16, awq, gguf)").option("--list-quant", "list all available quantization presets").option("--link <target>", "cache symlink target: hf, modelscope, or all").option("--hf-token <token>", "Hugging Face authentication token").option("--modelscope-token <token>", "ModelScope authentication token").option("--no-symlinks", "skip creating cache compatibility symlinks").option("--comfyui <root>", "ComfyUI root directory - auto-routes files to correct model subdirs").option("--lmstudio [root]", "LM Studio mode - downloads to ~/.lmstudio/models by default").option("--dry-run", "display the download plan without downloading")
  ).addHelpText(
    "after",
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
  cmd.action(async (repoId, opts) => {
    if (opts.listQuant) {
      const presets = listQuantPresets();
      console.log(chalk.bold("\n  Available quantization presets:\n"));
      console.log(`  ${chalk.dim("Key".padEnd(16))} ${chalk.dim("Name".padEnd(14))} Description`);
      console.log(`  ${"-".repeat(70)}`);
      for (const p of presets) {
        console.log(`  ${chalk.cyan(p.key.padEnd(16))} ${p.name.padEnd(14)} ${chalk.dim(p.description)}`);
      }
      console.log("");
      return;
    }
    let effectiveRepoId = repoId ?? opts.model ?? opts.dataset;
    if (!effectiveRepoId) {
      console.error(chalk.red("  Error: repository ID is required. Provide it as an argument or use --model / --dataset."));
      process.exit(1);
    }
    let shorthandQuant;
    const atIdx = effectiveRepoId.lastIndexOf("@");
    if (atIdx > 0) {
      const maybeQuant = effectiveRepoId.slice(atIdx + 1);
      if (QUANT_PRESETS[maybeQuant.toLowerCase()]) {
        effectiveRepoId = effectiveRepoId.slice(0, atIdx);
        shorthandQuant = maybeQuant;
      }
    }
    const quant = opts.quant ?? shorthandQuant;
    if (opts.proxy) {
      setProxy(opts.proxy);
      console.log(chalk.dim(`  Using proxy: ${opts.proxy}`));
    }
    const fileConfig = await loadConfig();
    let repoType;
    if (opts.repoType === "model" || opts.repoType === "Model") {
      repoType = "model" /* Model */;
    } else if (opts.repoType === "dataset" || opts.repoType === "Dataset") {
      repoType = "dataset" /* Dataset */;
    } else if (opts.model) {
      repoType = "model" /* Model */;
    } else if (opts.dataset) {
      repoType = "dataset" /* Dataset */;
    }
    const token = opts.hfToken ?? opts.modelscopeToken ?? opts.token;
    const cliOpts = {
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
      dryRun: opts.dryRun
    };
    const config = mergeConfig(fileConfig, cliOpts);
    let source = cliOpts.source ?? config.source;
    if (!source) {
      console.log(chalk.dim("  Auto-detecting source..."));
      source = autoDetect(effectiveRepoId);
      console.log(chalk.dim(`  Detected source: ${SourceLabel[source]}
`));
    }
    const resolvedToken = resolveToken(source, cliOpts.token ?? config.token);
    const headers = authHeaders(resolvedToken);
    console.log(chalk.bold("  Probing sources..."));
    const probeResults = await probeAll({ token: resolvedToken });
    const bestSource = chooseBest(probeResults);
    const effectiveSource = source ?? bestSource;
    console.log(chalk.cyan(`  Using source: ${SourceLabel[effectiveSource]}
`));
    const adapter = getAdapter(effectiveSource, { token: resolvedToken });
    let repo;
    try {
      repo = await adapter.resolve(
        effectiveRepoId,
        cliOpts.repoType ?? "model" /* Model */,
        opts.revision
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`  Failed to resolve repository: ${message}`));
      process.exit(1);
    }
    console.log(
      chalk.bold(`  Repository: `) + chalk.cyan(repo.id) + chalk.dim(` @ ${repo.revision}`) + chalk.dim(` (${repo.files.length} files)`)
    );
    const baseFilter = buildFilter({
      files: cliOpts.files,
      include: cliOpts.include,
      exclude: cliOpts.exclude
    });
    const { filter: filter2, companions } = buildQuantSelection(repo.files, baseFilter, quant);
    if (quant) {
      console.log(chalk.dim(`  Quantization filter: ${quant.toUpperCase()}`));
      for (const companion of companions) {
        console.log(chalk.cyan(`  + Vision model companion (auto-included): `) + chalk.dim(companion.path));
      }
      console.log("");
    }
    const comfyuiRoot = opts.comfyui;
    const lmstudioRoot = opts.lmstudio;
    if (comfyuiRoot) {
      console.log(chalk.bold("  ComfyUI mode:") + chalk.cyan(` ${comfyuiRoot}
`));
      const { buildPlan: buildPlan2, executePlan: executePlan2 } = await Promise.resolve().then(() => (init_orchestrator(), orchestrator_exports));
      const fileGroups = /* @__PURE__ */ new Map();
      for (const file of repo.files) {
        if (!filter2(file)) continue;
        const subdir = classifyModelFile(file.path, repo.id);
        if (!fileGroups.has(subdir)) {
          fileGroups.set(subdir, []);
        }
        fileGroups.get(subdir).push(file);
      }
      if (fileGroups.size === 0) {
        console.log(chalk.yellow("\n  No files matched the given filters."));
        process.exit(0);
      }
      console.log(chalk.bold("  File Classification:"));
      for (const [subdir, files] of fileGroups) {
        const dirPath = getComfyuiModelDir(comfyuiRoot, subdir);
        console.log(chalk.dim(`    ${subdir}/`) + chalk.cyan(` \u2192 ${dirPath}`));
        for (const f of files) {
          console.log(chalk.dim(`      ${f.path}`));
        }
      }
      console.log("");
      if (cliOpts.dryRun) {
        console.log(chalk.yellow("  Dry run \u2014 no files downloaded.\n"));
        return;
      }
      let totalDownloaded = 0;
      let totalSkipped = 0;
      let totalFailed = 0;
      for (const [subdir, files] of fileGroups) {
        const outputDir = getComfyuiModelDir(comfyuiRoot, subdir);
        const subRepo = { ...repo, files };
        const plan = await buildPlan2(subRepo, outputDir, () => true);
        if (plan.length === 0) continue;
        console.log(chalk.bold(`  Downloading to ${subdir}/...
`));
        const totalSize = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);
        const progressDisplay = createProgressDisplay(totalSize);
        const result = await executePlan2(plan, adapter, subRepo, {
          threads: cliOpts.threads ?? config.threads,
          headers,
          onFileStart: (item, index, total) => {
            const pct = Math.round((index + 1) / total * 100);
            console.log(
              chalk.dim(`  [${index + 1}/${total}] ${pct}% `) + truncatePath(item.file.path)
            );
          },
          onProgress: (info) => {
            progressDisplay.update(info);
          },
          onFileComplete: (item, _index, _total, status) => {
            progressDisplay.complete(item, status);
          }
        });
        progressDisplay.finish();
        totalDownloaded += result.downloaded;
        totalSkipped += result.skipped;
        totalFailed += result.failed;
      }
      console.log(
        chalk.bold("\n  Summary: ") + `${chalk.green(`${totalDownloaded} downloaded`)}  ${chalk.dim(`${totalSkipped} skipped`)}  ${(totalFailed > 0 ? chalk.red : chalk.dim)(`${totalFailed} failed`)}`
      );
    } else if (lmstudioRoot !== void 0) {
      const lmstudioModelDir = lmstudioRoot === true ? getLmstudioModelDir(effectiveRepoId) : getLmstudioModelDir(effectiveRepoId, lmstudioRoot);
      console.log(chalk.bold("  LM Studio mode:") + chalk.cyan(` ${lmstudioModelDir}
`));
      const { buildPlan: buildPlan2, executePlan: executePlan2 } = await Promise.resolve().then(() => (init_orchestrator(), orchestrator_exports));
      const plan = await buildPlan2(repo, lmstudioModelDir, filter2);
      if (plan.length === 0) {
        console.log(chalk.yellow("\n  No files matched the given filters."));
        process.exit(0);
      }
      displayPlan(plan, lmstudioModelDir);
      if (cliOpts.dryRun) {
        console.log(chalk.yellow("  Dry run \u2014 no files downloaded.\n"));
        return;
      }
      console.log(chalk.bold("  Downloading...\n"));
      const totalSize = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);
      const progressDisplay = createProgressDisplay(totalSize);
      const result = await executePlan2(plan, adapter, repo, {
        threads: cliOpts.threads ?? config.threads,
        headers,
        onFileStart: (item, index, total) => {
          const pct = Math.round((index + 1) / total * 100);
          console.log(
            chalk.dim(`  [${index + 1}/${total}] ${pct}% `) + truncatePath(item.file.path)
          );
        },
        onProgress: (info) => {
          progressDisplay.update(info);
        },
        onFileComplete: (item, _index, _total, status) => {
          progressDisplay.complete(item, status);
        }
      });
      progressDisplay.finish();
      console.log(
        chalk.bold("\n  Summary: ") + `${chalk.green(`${result.downloaded} downloaded`)}  ${chalk.dim(`${result.skipped} skipped`)}  ${(result.failed > 0 ? chalk.red : chalk.dim)(`${result.failed} failed`)}`
      );
    } else {
      const outputDir = resolveOutputDir(
        repo.id,
        effectiveSource,
        cliOpts.output
      );
      const matchedCount = repo.files.filter(filter2).length;
      if (matchedCount === 0) {
        console.log(chalk.yellow("\n  No files matched the given filters."));
        process.exit(0);
      }
      const { buildPlan: buildPlan2, executePlan: executePlan2 } = await Promise.resolve().then(() => (init_orchestrator(), orchestrator_exports));
      const plan = await buildPlan2(repo, outputDir, filter2);
      displayPlan(plan, outputDir);
      if (cliOpts.dryRun) {
        console.log(chalk.yellow("  Dry run \u2014 no files downloaded.\n"));
        return;
      }
      console.log(chalk.bold("  Downloading...\n"));
      const totalSize = plan.reduce((sum, item) => sum + (item.file.size ?? 0), 0);
      const progressDisplay = createProgressDisplay(totalSize);
      const result = await executePlan2(plan, adapter, repo, {
        threads: cliOpts.threads ?? config.threads,
        headers,
        onFileStart: (item, index, total) => {
          const pct = Math.round((index + 1) / total * 100);
          console.log(
            chalk.dim(`  [${index + 1}/${total}] ${pct}% `) + truncatePath(item.file.path)
          );
        },
        onProgress: (info) => {
          progressDisplay.update(info);
        },
        onFileComplete: (item, _index, _total, status) => {
          progressDisplay.complete(item, status);
        }
      });
      progressDisplay.finish();
      console.log(
        chalk.bold("\n  Summary: ") + `${chalk.green(`${result.downloaded} downloaded`)}  ${chalk.dim(`${result.skipped} skipped`)}  ${(result.failed > 0 ? chalk.red : chalk.dim)(`${result.failed} failed`)}`
      );
      const noSymlinks = cliOpts.noSymlinks || opts.link === "none";
      if (opts.link && opts.link !== "none") {
        const linkTarget = opts.link;
        if (linkTarget === "hf" || linkTarget === "modelscope" || linkTarget === "all") {
          await createCompatLinks(outputDir, repo, {
            noSymlinks: false,
            linkTarget
          });
        } else {
          console.log(chalk.yellow(`  Unknown link target: ${linkTarget}. Use hf, modelscope, or all.`));
        }
      } else {
        await createCompatLinks(outputDir, repo, { noSymlinks });
      }
    }
    console.log(chalk.green("\n  Done!\n"));
  });
  return cmd;
}
function collectFiles(value, prev) {
  return [...prev, value];
}
function collectArray(value, prev) {
  return [...prev, value];
}

// src/cli/find.ts
init_registry();
init_auth();
init_client();
init_format();
init_types();
function findCommand() {
  const cmd = addCommonOptions(
    new Command("find").description("Query repository information and available quantization versions").argument("[repoId]", "repository identifier (e.g. meta-llama/Llama-2-7b)").option("-m, --model <MODEL_ID>", "model repository ID").option("-d, --dataset <DATASET_ID>", "dataset repository ID").option("--repo-type <type>", "repository type: model or dataset").option("--revision <rev>", "specific revision / branch / tag").option("--hf-token <token>", "Hugging Face authentication token").option("--modelscope-token <token>", "ModelScope authentication token").option("--json", "output as JSON"),
    { download: false }
  );
  cmd.action(async (repoId, opts) => {
    const effectiveRepoId = repoId ?? opts.model ?? opts.dataset;
    if (!effectiveRepoId) {
      console.error(chalk.red("  Error: repository ID is required."));
      process.exit(1);
    }
    if (opts.proxy) {
      setProxy(opts.proxy);
    }
    let source = parseSourceChoice(opts.source);
    if (!source) {
      source = autoDetect(effectiveRepoId);
    }
    const token = opts.token ?? opts.hfToken ?? opts.modelscopeToken;
    const resolvedToken = resolveToken(source, token);
    const adapter = getAdapter(source, { token: resolvedToken });
    let repo;
    try {
      console.log(chalk.dim(`  Querying ${effectiveRepoId} from ${source}...
`));
      repo = await adapter.resolve(
        effectiveRepoId,
        opts.repoType === "dataset" ? "dataset" /* Dataset */ : "model" /* Model */,
        opts.revision
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`  \u274C Repository not found or inaccessible: ${message}`));
      process.exit(1);
    }
    if (opts.json) {
      console.log(JSON.stringify(repo, null, 2));
      return;
    }
    console.log(chalk.bold("  Repository Info"));
    console.log(`  ${"\u2500".repeat(60)}`);
    console.log(`  ID:       ${chalk.cyan(repo.id)}`);
    console.log(`  Revision: ${chalk.dim(repo.revision)}`);
    console.log(`  Files:    ${repo.files.length}`);
    console.log(`  ${"\u2500".repeat(60)}
`);
    const totalSize = repo.files.reduce((sum, f) => sum + (f.size ?? 0), 0);
    console.log(chalk.bold("  Files:"));
    console.log("");
    for (const file of repo.files) {
      const size = file.size !== void 0 ? formatBytes(file.size).padStart(12) : "?".padStart(12);
      const displayPath = truncatePath(file.path, 50);
      console.log(`  ${chalk.dim(size)}  ${displayPath}`);
    }
    console.log("");
    console.log(`  Total: ${formatBytes(totalSize)}`);
    const ggufFiles = repo.files.filter((f) => f.path.endsWith(".gguf"));
    if (ggufFiles.length > 0) {
      console.log("\n" + chalk.bold("  Detected Quantization Versions:"));
      console.log("");
      const quantPattern = /(?:Q[0-9]+[K_]?(?:[A-Z_]+)?|F16|F32|FP16|FP32|AWQ|GGUF)/i;
      const quants = /* @__PURE__ */ new Map();
      for (const file of ggufFiles) {
        const match2 = file.path.match(quantPattern);
        if (match2) {
          const quant = match2[0].toUpperCase();
          if (!quants.has(quant)) {
            quants.set(quant, []);
          }
          quants.get(quant).push(file);
        }
      }
      if (quants.size > 0) {
        for (const [quant, files] of quants) {
          const totalQuantSize = files.reduce((sum, f) => sum + (f.size ?? 0), 0);
          console.log(`  ${chalk.cyan(quant.padEnd(12))} ${formatBytes(totalQuantSize).padStart(12)}  ${files.length} file(s)`);
        }
        console.log("");
        console.log(chalk.dim("  Use --quant <type> to download specific version"));
      } else {
        console.log(chalk.dim("  No standard quantization patterns detected"));
      }
    }
    console.log("");
  });
  return cmd;
}

// src/cli/index.ts
init_client();
function getVersion() {
  const here = path6.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path6.join(here, "..", "..", "package.json"),
    // dist/cli/ -> root
    path6.join(here, "..", "package.json")
    // src/cli/  -> root
  ];
  for (const candidate of candidates) {
    try {
      const raw = readFileSync(candidate, "utf-8");
      const pkg = JSON.parse(raw);
      if (pkg.version) return pkg.version;
    } catch {
    }
  }
  return "0.0.0-dev";
}
var program = new Command();
program.name("mirrordl").description(
  "Intelligent multi-source downloader for model and dataset repositories"
).version(getVersion(), "-v, --version", "output the version number").addHelpText(
  "after",
  `
Quick start:
  $ mirrordl probe                                  # pick the fastest source
  $ mirrordl find <repoId>                          # inspect files and quants
  $ mirrordl pull <repoId> --lmstudio --quant q4_k_m

Sources: Hugging Face, HF Mirror (hf-mirror.com), ModelScope.
Downloads are chunked across parallel range requests with byte-level resume,
and an interrupted run continues from where it stopped when re-run.
`
);
program.addCommand(probeCommand());
program.addCommand(pullCommand());
program.addCommand(findCommand());
program.command("mcp").description("Run the MCP stdio server (for MCP clients)").addHelpText(
  "after",
  `
Starts a Model Context Protocol server over stdio so an AI client can call
mirrordl as a tool. Point the client at \`npx mirrordl mcp\` (or the global
\`mirrordl mcp\`) and it gains tools to probe sources, list repository files,
and pull models. The server stays in the foreground and talks JSON-RPC on
stdin/stdout, so it is normally launched by the MCP client, not by hand.
`
).action(async () => {
  const { startMcpServer: startMcpServer2 } = await Promise.resolve().then(() => (init_server(), server_exports));
  await startMcpServer2();
});
program.action(() => {
  program.help();
});
program.parseAsync(process.argv).catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Fatal: ${message}`);
  process.exit(1);
}).finally(() => {
  closePool();
});
//# sourceMappingURL=cli.js.map
//# sourceMappingURL=cli.js.map