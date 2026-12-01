#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const VALID_TARGETS = new Set(['chrome', 'firefox', 'safari']);

const EXTENSION_FILES = [
  'background.js',
  'content.js',
  'sidepanel.html',
  'sidepanel.css',
  'sidepanel.js',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png',
];

const baseManifest = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8')
);

function buildManifest(target) {
  const m = structuredClone(baseManifest);
  const icons = m.icons ? structuredClone(m.icons) : undefined;

  if (target === 'chrome') {
    m.action = {
      ...m.action,
      default_title: 'Open BrowserPilot Side Panel',
      ...(icons ? { default_icon: structuredClone(icons) } : {}),
    };
    return m;
  }

  m.permissions = (m.permissions || []).filter((p) => p !== 'sidePanel');
  delete m.side_panel;

  if (target === 'firefox') {
    m.background = { scripts: ['background.js'] };
    m.action = {
      ...m.action,
      default_title: 'Open BrowserPilot Sidebar',
      ...(icons ? { default_icon: structuredClone(icons) } : {}),
    };
    m.sidebar_action = {
      default_panel: 'sidepanel.html',
      default_title: 'BrowserPilot',
      ...(icons ? { default_icon: structuredClone(icons) } : {}),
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
    m.action = {
      ...m.action,
      default_title: 'Open BrowserPilot',
      ...(icons ? { default_icon: structuredClone(icons) } : {}),
    };
    return m;
  }

  throw new Error(`Unknown target: ${target}`);
}

const rawTargets = process.argv.slice(2);
const selectedTargets = rawTargets.length
  ? [...new Set(rawTargets)]
  : ['chrome', 'firefox', 'safari'];

// Validate ALL CLI targets before performing any filesystem mutations
const invalidTargets = selectedTargets.filter((target) => !VALID_TARGETS.has(target));
if (invalidTargets.length > 0) {
  console.error(
    `Error: unknown build target(s): ${invalidTargets.join(', ')}. Allowed targets: ${[...VALID_TARGETS].join(', ')}.`
  );
  process.exit(1);
}

// Verify all required source files exist before touching dist/
for (const file of EXTENSION_FILES) {
  const srcPath = path.join(rootDir, file);
  if (!fs.existsSync(srcPath)) {
    console.error(`Error: missing required extension file: ${file}`);
    process.exit(1);
  }
}

// Construct all manifests in memory before any rmSync/mkdirSync/copyFileSync calls
const buildPlan = selectedTargets.map((target) => ({
  target,
  outDir: path.join(distDir, target),
  manifest: buildManifest(target),
}));

for (const { target, outDir, manifest } of buildPlan) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  for (const file of EXTENSION_FILES) {
    const destPath = path.join(outDir, file);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(path.join(rootDir, file), destPath);
  }

  fs.writeFileSync(
    path.join(outDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );
  console.log(`Built ${target} -> ${path.relative(rootDir, outDir)}/`);
}
