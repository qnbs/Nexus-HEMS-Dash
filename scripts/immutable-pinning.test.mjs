import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { isScalar, LineCounter, parseAllDocuments, visit } from 'yaml';

const REPO_ROOT = process.cwd();
const FULL_SHA_RE = /@[0-9a-f]{40}$/;
const SHA256_DIGEST_RE = /@sha256:[0-9a-f]{64}$/;
const FROM_LINE_RE = /^\s*FROM\s+(?:--[^\s]+\s+)*([^\s]+)(?:\s+AS\s+([^\s]+))?/i;

/**
 * Return unpinned third-party GitHub Action references found in workflow/action YAML text.
 * Uses a real YAML parser so flow mappings (`- { uses: ... }`) and quoted keys (`"uses": ...`)
 * are validated identically to plain block mappings.
 */
export function findUnpinnedActions(yamlText, filePath) {
  const violations = [];
  const lineCounter = new LineCounter();
  const docs = parseAllDocuments(yamlText, { lineCounter });

  for (const doc of docs) {
    if (doc.errors.length > 0) {
      for (const err of doc.errors) {
        violations.push({
          filePath,
          line: err.linePos?.[0]?.line ?? 1,
          ref: '<invalid-yaml>',
          reason: err.message,
        });
      }
      continue;
    }

    visit(doc, {
      Pair(_key, node) {
        if (!isScalar(node.key) || node.key.value !== 'uses') return;
        if (!isScalar(node.value) || typeof node.value.value !== 'string') return;

        const ref = node.value.value.trim();
        if (ref.startsWith('./') || ref.startsWith('../')) return;

        const offset = node.value.range?.[0] ?? 0;
        const line = lineCounter.linePos(offset).line;

        if (ref.startsWith('docker://')) {
          if (!SHA256_DIGEST_RE.test(ref)) {
            violations.push({ filePath, line, ref, reason: 'missing @sha256 digest' });
          }
          return;
        }

        if (!FULL_SHA_RE.test(ref)) {
          violations.push({ filePath, line, ref, reason: 'missing 40-char commit SHA' });
        }
      },
    });
  }

  return violations;
}

/**
 * Return unpinned external base image references found in a Dockerfile.
 */
export function findUnpinnedDockerFromImages(dockerfileText, filePath) {
  const violations = [];
  const stages = new Set();
  const lines = dockerfileText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trimStart().startsWith('#')) continue;
    const match = FROM_LINE_RE.exec(line);
    if (!match) continue;

    const image = match[1];
    const stageAlias = match[2];

    if (!stages.has(image.toLowerCase()) && !SHA256_DIGEST_RE.test(image)) {
      violations.push({ filePath, line: i + 1, image, reason: 'missing @sha256 digest' });
    }

    if (stageAlias) {
      stages.add(stageAlias.toLowerCase());
    }
  }

  return violations;
}

function collectYamlFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectYamlFiles(fullPath));
    } else if (entry.name.endsWith('.yml') || entry.name.endsWith('.yaml')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

describe('immutable pinning regression guard (#423)', () => {
  it('detects unpinned tag-based GitHub Actions and docker:// refs', () => {
    const sample = [
      'steps:',
      '  - uses: ./local-action',
      '  - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6',
      '  - uses: actions/setup-node@v4',
      '  - uses: docker://alpine:3.20',
      '  - uses: docker://alpine:3.20@sha256:1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
    ].join('\n');

    const violations = findUnpinnedActions(sample, 'fixture.yml');
    assert.equal(violations.length, 2);
    assert.equal(violations[0].ref, 'actions/setup-node@v4');
    assert.equal(violations[1].ref, 'docker://alpine:3.20');
  });

  it('detects unpinned actions inside flow mappings and quoted keys', () => {
    const sample = [
      'steps:',
      '  - { uses: actions/checkout@v4 }',
      '  - "uses": actions/setup-node@v4',
      "  - 'uses': 'docker://busybox:1.36'",
      '  - { "uses": actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830 }',
    ].join('\n');

    const violations = findUnpinnedActions(sample, 'flow-fixture.yml');
    assert.equal(violations.length, 3);
    assert.deepEqual(
      violations.map((v) => v.ref),
      ['actions/checkout@v4', 'actions/setup-node@v4', 'docker://busybox:1.36'],
    );
  });

  it('detects unpinned Dockerfile FROM images while allowing stage references', () => {
    const sample = [
      'FROM node:24.22.2-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build',
      'FROM build AS intermediate',
      'FROM nginxinc/nginx-unprivileged:1.31.4-alpine-slim AS production',
    ].join('\n');

    const violations = findUnpinnedDockerFromImages(sample, 'Dockerfile.fixture');
    assert.equal(violations.length, 1);
    assert.equal(violations[0].image, 'nginxinc/nginx-unprivileged:1.31.4-alpine-slim');
  });

  it('all repository workflows and composite actions pin third-party uses by full SHA', () => {
    const files = [
      ...collectYamlFiles(join(REPO_ROOT, '.github/workflows')),
      ...collectYamlFiles(join(REPO_ROOT, '.github/actions')),
    ];
    assert.ok(files.length > 0, 'Expected at least one workflow or composite action YAML');

    const violations = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      violations.push(...findUnpinnedActions(text, relative(REPO_ROOT, file)));
    }

    assert.deepEqual(violations, []);
  });

  it('Dockerfile and Dockerfile.server pin all external FROM images by @sha256 digest', () => {
    const violations = [];
    for (const name of ['Dockerfile', 'Dockerfile.server']) {
      const text = readFileSync(join(REPO_ROOT, name), 'utf8');
      violations.push(...findUnpinnedDockerFromImages(text, name));
    }

    assert.deepEqual(violations, []);
  });
});
