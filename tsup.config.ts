import { defineConfig } from 'tsup'

export default defineConfig([
  {
    entry: {
      cli: 'src/cli/index.ts',
      index: 'src/index.ts',
      mcp: 'src/mcp/server.ts',
    },
    format: ['esm'],
    dts: true,
    sourcemap: true,
    clean: true,
    splitting: false,
    banner: {
      js: '#!/usr/bin/env node',
    },
    noExternal: [],
    treeshake: true,
  },
])
