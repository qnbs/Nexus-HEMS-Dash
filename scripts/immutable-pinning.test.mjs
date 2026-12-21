import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = process.cwd();
const FULL_SHA_RE = /@[0-9a-f]{40}$/;
const SHA256_DIGEST_RE = /@sha256:[0-9a-f]{64}$/;
const USES_LINE_RE = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/;
const FROM_LINE_RE = /^\s*FROM\s+(?:--[^\s]+\s+)*([^\s]+)(?:\s+AS\s+([^\s]+))?/i;

/**
 * Strip surrounding single or double quotes from a YAML scalar value.
 */
function stripQuotes(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Return unpinned third-party GitHub Action references found in workflow/action YAML text.
 */
export function findUnpinnedActions(yamlText, filePath) {
  const violations = [];
  const lines = yamlText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trimStart().startsWith('#')) continue;
    const match = USES_LINE_RE.exec(line);
    if (!match) continue;

    const ref = stripQuotes(match[1]);
    if (ref.startsWith('./') || ref.startsWith('../')) continue;

    if (ref.startsWith('docker://')) {
      if (!SHA256_DIGEST_RE.test(ref)) {
        violations.push({ filePath, line: i + 1, ref, reason: 'missing @sha256 digest' });
      }
      continue;
    }

    if (!FULL_SHA_RE.test(ref)) {
      violations.push({ filePath, line: i + 1, ref, reason: 'missing 40-char commit SHA' });
    }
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
