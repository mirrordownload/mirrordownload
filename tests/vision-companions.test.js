import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isVisionCompanionFile,
  selectVisionCompanions,
  buildQuantSelection,
} from '../dist/index.js';

/** Build a RemoteFile-like object (path + optional size). */
const f = (path) => ({ path });

// Real-world repository layouts, verified against hf-mirror.com:
// lmstudio-community/Qwen2.5-VL-7B-Instruct-GGUF — one mmproj shared by all quants
const LMSTUDIO_COMMUNITY_QWEN25_VL = [
  f('Qwen2.5-VL-7B-Instruct-Q3_K_L.gguf'),
  f('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf'),
  f('Qwen2.5-VL-7B-Instruct-Q6_K.gguf'),
  f('Qwen2.5-VL-7B-Instruct-Q8_0.gguf'),
  f('README.md'),
  f('mmproj-model-f16.gguf'),
];

// unsloth/Qwen2.5-VL-7B-Instruct-GGUF — three projector precisions
const UNSLOTH_QWEN25_VL = [
  f('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf'),
  f('Qwen2.5-VL-7B-Instruct-IQ4_NL.gguf'),
  f('mmproj-BF16.gguf'),
  f('mmproj-F16.gguf'),
  f('mmproj-F32.gguf'),
];

// ggml-org/Qwen2.5-VL-7B-Instruct-GGUF — projectors tagged per main variant
const GGML_ORG_QWEN25_VL = [
  f('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf'),
  f('Qwen2.5-VL-7B-Instruct-Q8_0.gguf'),
  f('Qwen2.5-VL-7B-Instruct-f16.gguf'),
  f('mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf'),
  f('mmproj-Qwen2.5-VL-7B-Instruct-f16.gguf'),
];

// abetlen/Phi-3.5-vision-instruct-gguf — mmproj embedded mid-name
const ABETLEN_PHI35 = [
  f('Phi-3.5-3.8B-vision-instruct-F16.gguf'),
  f('Phi-3.5-3.8B-vision-instruct-Q8_0.gguf'),
  f('Phi-3.5-3.8B-vision-instruct-mmproj-F16.gguf'),
];

const TEXT_ONLY = [f('Llama-3-8B-Instruct-Q4_K_M.gguf'), f('config.json')];

test('isVisionCompanionFile recognizes real mmproj / clip-vision naming', () => {
  // Companion files (all observed in the wild)
  assert.equal(isVisionCompanionFile('mmproj-model-f16.gguf'), true);
  assert.equal(isVisionCompanionFile('mmproj-BF16.gguf'), true);
  assert.equal(isVisionCompanionFile('mmproj-F32.gguf'), true);
  assert.equal(isVisionCompanionFile('mmproj-Qwen2.5-VL-7B-Instruct-f16.gguf'), true);
  assert.equal(isVisionCompanionFile('Phi-3.5-3.8B-vision-instruct-mmproj-F16.gguf'), true);
  assert.equal(isVisionCompanionFile('llava-clip-vision.gguf'), true);

  // Main models and non-model files are NOT companions
  assert.equal(isVisionCompanionFile('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf'), false);
  assert.equal(isVisionCompanionFile('MiniCPM-V-4_5-Q4_K_M.gguf'), false);
  assert.equal(isVisionCompanionFile('ggml-model-Q4_K_M.gguf'), false);
  assert.equal(isVisionCompanionFile('mmproj-model-f16.json'), false); // not gguf
});

test('selectVisionCompanions picks one best variant, never all of them', () => {
  // unsloth: bf16 outranks f16/f32 — a single file is returned
  const [unslothPick] = selectVisionCompanions(UNSLOTH_QWEN25_VL);
  assert.equal(unslothPick.path, 'mmproj-BF16.gguf');

  // ggml-org: f16 outranks the q8_0-tagged projector
  const [ggmlPick] = selectVisionCompanions(GGML_ORG_QWEN25_VL);
  assert.equal(ggmlPick.path, 'mmproj-Qwen2.5-VL-7B-Instruct-f16.gguf');

  // Only f32 available → it is still the pick (better than nothing)
  const [f32Only] = selectVisionCompanions([f('mmproj-model-f32.gguf')]);
  assert.equal(f32Only.path, 'mmproj-model-f32.gguf');

  // Text-only repo → no companion at all
  assert.deepEqual(selectVisionCompanions(TEXT_ONLY), []);
});

test('buildQuantSelection auto-includes the vision companion for a matched quant', () => {
  const { filter, companions } = buildQuantSelection(
    LMSTUDIO_COMMUNITY_QWEN25_VL,
    (file) => true,
    'q4_k_m',
  );

  // Main model matches the quant…
  assert.equal(filter(f('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf')), true);
  // …and the companion projector is included even though its name has no q4_k_m tag
  assert.equal(filter(f('mmproj-model-f16.gguf')), true);

  // Other quants and non-model files stay excluded
  assert.equal(filter(f('Qwen2.5-VL-7B-Instruct-Q8_0.gguf')), false);
  assert.equal(filter(f('README.md')), false);

  assert.deepEqual(companions.map((c) => c.path), ['mmproj-model-f16.gguf']);
});

test('buildQuantSelection does not balloon the download with redundant variants', () => {
  const { filter, companions } = buildQuantSelection(UNSLOTH_QWEN25_VL, (file) => true, 'q4_k_m');

  assert.equal(filter(f('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf')), true);
  assert.equal(filter(f('mmproj-BF16.gguf')), true); // single best variant only
  assert.equal(filter(f('mmproj-F16.gguf')), false);
  assert.equal(filter(f('mmproj-F32.gguf')), false);

  assert.equal(companions.length, 1);
});

test('buildQuantSelection never downloads an orphan projector', () => {
  // Requested quant does not exist in this repo → nothing passes.
  const { filter, companions } = buildQuantSelection(
    LMSTUDIO_COMMUNITY_QWEN25_VL,
    (file) => true,
    'q2_k',
  );

  assert.deepEqual(companions, []);
  for (const file of LMSTUDIO_COMMUNITY_QWEN25_VL) {
    assert.equal(filter(file), false);
  }
});

test('buildQuantSelection keeps base filter precedence (explicit --file lists)', () => {
  // Simulates buildFilter with an explicit file list: only the listed files survive.
  const allowOnly = new Set(['Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf']);
  const base = (file) => allowOnly.has(file.path);

  const { filter, companions } = buildQuantSelection(LMSTUDIO_COMMUNITY_QWEN25_VL, base, 'q4_k_m');

  // User listed exactly one file → no silent extra downloads.
  assert.deepEqual(companions, []);
  assert.equal(filter(f('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf')), true);
  assert.equal(filter(f('mmproj-model-f16.gguf')), false);

  // …but if the user listed both files explicitly, selection stays consistent.
  allowOnly.add('mmproj-model-f16.gguf');
  const base2 = (file) => allowOnly.has(file.path);
  const { companions: companions2 } = buildQuantSelection(LMSTUDIO_COMMUNITY_QWEN25_VL, base2, 'q4_k_m');
  assert.deepEqual(companions2.map((c) => c.path), ['mmproj-model-f16.gguf']);
});

test('buildQuantSelection without quant leaves the base filter untouched', () => {
  const base = (file) => !file.path.endsWith('.md');
  const { filter, companions } = buildQuantSelection(LMSTUDIO_COMMUNITY_QWEN25_VL, base, undefined);

  assert.deepEqual(companions, []);
  assert.equal(filter(f('Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf')), true);
  assert.equal(filter(f('mmproj-model-f16.gguf')), true); // no quant → everything passes base filter
  assert.equal(filter(f('README.md')), false);
});

test('mid-name mmproj (Phi-3.5 style) is detected and auto-included', () => {
  const { filter, companions } = buildQuantSelection(ABETLEN_PHI35, (file) => true, 'q8_0');

  assert.equal(filter(f('Phi-3.5-3.8B-vision-instruct-Q8_0.gguf')), true);
  assert.equal(companions.length, 1);
  assert.equal(companions[0].path, 'Phi-3.5-3.8B-vision-instruct-mmproj-F16.gguf');
});
