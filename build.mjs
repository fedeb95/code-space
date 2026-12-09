// Build di tutto il monorepo: viewer, adattatore VS Code, graph-core (CLI e test).
// Copia inoltre il viewer compilato dentro gli adattatori che lo includono.
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync } from 'fs';

const watch = process.argv.includes('--watch');

const builds = [
  {
    entryPoints: ['packages/viewer/src/main.ts'],
    outfile: 'packages/viewer/dist/viewer.js',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    minify: !watch,
  },
  {
    entryPoints: ['adapters/vscode/src/extension.ts'],
    outfile: 'adapters/vscode/dist/extension.js',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    external: ['vscode'],
    sourcemap: true,
  },
  {
    entryPoints: ['packages/graph-core/src/cli.ts'],
    outfile: 'packages/graph-core/dist/cli.js',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    banner: { js: '#!/usr/bin/env node' },
  },
  {
    entryPoints: ['packages/viewer/test/packageTree.test.ts'],
    outfile: 'dist/tests/viewer.test.js',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
  },
  {
    entryPoints: ['packages/graph-core/test/graph.test.ts'],
    outfile: 'packages/graph-core/dist/test.js',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
  },
];

function copyViewer() {
  cpSync('packages/viewer/static/style.css', 'packages/viewer/dist/viewer.css');
  cpSync('packages/viewer/static/index.html', 'packages/viewer/dist/index.html');
  // VS Code carica viewer.js e viewer.css da media/
  mkdirSync('adapters/vscode/media', { recursive: true });
  cpSync('packages/viewer/dist/viewer.js', 'adapters/vscode/media/viewer.js');
  cpSync('packages/viewer/dist/viewer.css', 'adapters/vscode/media/viewer.css');
  // IntelliJ lo include tra le risorse del plugin
  mkdirSync('adapters/intellij/src/main/resources/viewer', { recursive: true });
  cpSync('packages/viewer/dist', 'adapters/intellij/src/main/resources/viewer', { recursive: true });
}

const copyPlugin = {
  name: 'copy-viewer',
  setup(b) {
    b.onEnd((r) => {
      if (!r.errors.length) copyViewer();
    });
  },
};
builds[0].plugins = [copyPlugin];

if (watch) {
  for (const b of builds) await (await esbuild.context(b)).watch();
  console.log('watching…');
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
  console.log('build ok');
}
