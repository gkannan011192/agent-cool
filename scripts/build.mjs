#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const EXTENSION_FILES = [
  'background.js',
  'content.js',
  'sidepanel.html',
  'sidepanel.css',
  'sidepanel.js',
];

const baseManifest = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8')
);

function buildManifest(target) {
  const m = structuredClone(baseManifest);
  if (target === 'chrome') {
    return m;
  }

  m.permissions = (m.permissions || []).filter((p) => p !== 'sidePanel');
  delete m.side_panel;

  if (target === 'firefox') {
    m.background = { scripts: ['background.js'] };
    m.sidebar_action = {
      default_panel: 'sidepanel.html',
      default_title: 'BrowserPilot',
    };
    m.browser_specific_settings = {
      gecko: {
        id: 'browserpilot@gkannan.dev',
        strict_min_version: '109.0',
      },
    };
    return m;
  }

  if (target === 'safari') {
    m.background = { scripts: ['background.js'], persistent: false };
    m.action = { default_title: 'Open BrowserPilot' };
    return m;
  }

  throw new Error(`Unknown target: ${target}`);
}

const targets = process.argv.slice(2);
const selectedTargets = targets.length ? targets : ['chrome', 'firefox', 'safari'];

for (const target of selectedTargets) {
  const outDir = path.join(distDir, target);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  for (const file of EXTENSION_FILES) {
    fs.copyFileSync(path.join(rootDir, file), path.join(outDir, file));
  }

  const manifest = buildManifest(target);
  fs.writeFileSync(
    path.join(outDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );
  console.log(`Built ${target} -> ${path.relative(rootDir, outDir)}/`);
}
