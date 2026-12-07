#!/usr/bin/env node
/**
 * Lightweight pre-flight check: run before loading the extension in Chrome.
 * Validates the manifest, referenced files, and JS syntax.
 */
import { readFile, access } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const ok = [];

const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
ok.push('manifest.json parses');

if (manifest.manifest_version !== 3) problems.push('manifest_version must be 3');

const referenced = new Set();
const add = (p) => p && referenced.add(p);
add(manifest.background?.service_worker);
add(manifest.action?.default_popup);
for (const p of Object.values(manifest.icons || {})) add(p);
for (const p of Object.values(manifest.action?.default_icon || {})) add(p);
for (const cs of manifest.content_scripts || []) {
  (cs.js || []).forEach(add);
  (cs.css || []).forEach(add);
  if (!cs.matches?.length) problems.push('content script without matches');
}

for (const file of referenced) {
  try {
    await access(join(root, file));
  } catch {
    problems.push(`missing file referenced by manifest: ${file}`);
  }
}

// HTML files must not reference missing local assets either.
if (manifest.action?.default_popup) {
  const html = await readFile(join(root, manifest.action.default_popup), 'utf8');
  const dir = dirname(join(root, manifest.action.default_popup));
  for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) {
    const target = join(dir, m[1]);
    try {
      await access(target);
    } catch {
      problems.push(`missing asset referenced by popup: ${m[1]}`);
    }
  }
}

// Syntax-check every JavaScript file (ES modules).
const jsFiles = ['src/background.js', 'src/content.js', 'src/popup.js', 'src/lib/translate.js'];
for (const file of jsFiles) {
  try {
    await run(process.execPath, ['--check', join(root, file)]);
    ok.push(`${file} syntax ok`);
  } catch (error) {
    problems.push(`${file}: ${error.stderr?.trim() || error.message}`);
  }
}

for (const line of ok) console.log(`✓ ${line}`);
if (problems.length) {
  console.error('\nProblems:');
  for (const p of problems) console.error(` ✗ ${p}`);
  process.exit(1);
}
console.log('\nAll checks passed.');
