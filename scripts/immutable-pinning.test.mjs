import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseAllDocuments } from 'yaml';

const REPO_ROOT = process.cwd();
const FULL_SHA_RE = /@[0-9a-f]{40}$/;
const SHA256_DIGEST_RE = /@sha256:[0-9a-f]{64}$/;
const FROM_LINE_RE = /^\s*FROM\s+(?:--[^\s]+\s+)*([^\s]+)(?:\s+AS\s+([^\s]+))?/i;

const deref = (node, doc) => (isAlias(node) ? node.resolve(doc) : node);

/** The pair stored under `name`, with aliased keys resolved. */
function findPair(map, name, doc) {
  return map.items.find((pair) => {
    const key = deref(pair.key, doc);
    return isScalar(key) && key.value === name;
  });
}

/**
 * Collect the `uses` values GitHub reads as action references: `jobs.<id>.uses`,
 * `jobs.<id>.steps[*].uses` and `runs.steps[*].uses` (a bare top-level `steps` list is accepted
 * for fragments). A `uses` key anywhere else, such as in `env` or `inputs`, is only a name.
 * A container that is not a readable map or list is returned itself, so it gets reported.
 */
function findActionReferences(doc) {
  const found = [];

  const readUses = (map) => {
    const pair = findPair(map, 'uses', doc);
    if (pair) found.push({ node: pair.value, owner: pair.key });
  };
  const readSteps = (map) => {
    const pair = findPair(map, 'steps', doc);
    if (!pair) return;
    const steps = deref(pair.value, doc);
    if (!isSeq(steps)) {
      found.push({ node: pair.value, owner: pair.key });
      return;
    }
    for (const item of steps.items) {
      const step = deref(item, doc);
      if (isMap(step)) readUses(step);
      else found.push({ node: item, owner: pair.key });
    }
  };
  const readMap = (map, name, read) => {
    const pair = findPair(map, name, doc);
    if (!pair) return;
    const value = deref(pair.value, doc);
    if (isMap(value)) read(value);
    else found.push({ node: pair.value, owner: pair.key });
  };

  const root = deref(doc.contents, doc);
  if (!isMap(root)) return found;
  readSteps(root);
  readMap(root, 'runs', readSteps);
  readMap(root, 'jobs', (jobs) => {
    for (const pair of jobs.items) {
      const job = deref(pair.value, doc);
      if (!isMap(job)) {
        found.push({ node: pair.value, owner: pair.key });
        continue;
      }
      readUses(job);
      readSteps(job);
    }
  });
  return found;
}

/**
 * Return unpinned third-party GitHub Action references found in workflow/action YAML text.
 * Uses a real YAML parser so flow mappings (`- { uses: ... }`) and quoted keys (`"uses": ...`)
 * are validated identically to plain block mappings. Aliases are resolved first, and a `uses`
 * value that does not resolve to a string is reported instead of skipped (fail closed).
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

    for (const { node, owner } of findActionReferences(doc)) {
      const offset = node?.range?.[0] ?? owner.range?.[0] ?? 0;
      const line = lineCounter.linePos(offset).line;
      const value = deref(node, doc);
      if (!isScalar(value) || typeof value.value !== 'string') {
        violations.push({ filePath, line, ref: '<unresolved>', reason: 'uses is not a string' });
        continue;
      }

      const ref = value.value.trim();
      if (ref.startsWith('./') || ref.startsWith('../')) continue;

      if (ref.startsWith('docker://')) {
        if (!SHA256_DIGEST_RE.test(ref)) {
          violations.push({ filePath, line, ref, reason: 'missing @sha256 digest' });
        }
        continue;
      }

      if (!FULL_SHA_RE.test(ref)) {
        violations.push({ filePath, line, ref, reason: 'missing 40-char commit SHA' });
      }
    }
  }

  return violations;
}

/** The line-continuation character: a backslash, unless a leading `# escape=` directive changes it. */
function readEscapeCharacter(lines) {
  for (const line of lines) {
    // Directives are only valid before the first comment, blank line or instruction.
    const directive = /^\s*#\s*([a-z]+)\s*=\s*(.*?)\s*$/i.exec(line);
    if (!directive) break;
    if (directive[1].toLowerCase() === 'escape') return directive[2] === '`' ? '`' : '\\';
  }
  return '\\';
}

/** Join continued lines into whole instructions, keeping the line each one starts on. */
function readDockerInstructions(dockerfileText) {
  const instructions = [];
  let pending = null;
  const lines = dockerfileText.split(/\r?\n/);
  const escapeCharacter = readEscapeCharacter(lines);
  for (const [index, line] of lines.entries()) {
    // Docker drops comment and blank lines, also in the middle of an instruction.
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    pending ??= { line: index + 1, text: '' };
    const content = line.trimEnd();
    const continued = content.endsWith(escapeCharacter);
    pending.text += continued ? `${content.slice(0, -1)} ` : line;
    if (continued) continue;
    instructions.push(pending);
    pending = null;
  }
  if (pending) instructions.push(pending);
  return instructions;
}

/**
 * Return unpinned external base image references found in a Dockerfile.
 */
export function findUnpinnedDockerFromImages(dockerfileText, filePath) {
  const violations = [];
  const stages = new Set();

  for (const { line, text } of readDockerInstructions(dockerfileText)) {
    const match = FROM_LINE_RE.exec(text);
    if (!match) continue;

    const image = match[1];
    const stageAlias = match[2];

    // `scratch` is Docker's reserved empty base, not an image that could carry a digest.
    const isExternal = image !== 'scratch' && !stages.has(image.toLowerCase());
    if (isExternal && !SHA256_DIGEST_RE.test(image)) {
      violations.push({ filePath, line, image, reason: 'missing @sha256 digest' });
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

  it('resolves YAML aliases before checking action references', () => {
    const sample = [
      'env:',
      '  CHECKOUT: &checkout actions/checkout@v4',
      '  PINNED: &pinned actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830',
      '  KEY: &key uses',
      'steps:',
      '  - uses: *checkout',
      '  - uses: *pinned',
      '  - *key : actions/setup-node@v4',
    ].join('\n');

    assert.deepEqual(
      findUnpinnedActions(sample, 'alias-fixture.yml').map(({ ref, line }) => ({ ref, line })),
      [
        { ref: 'actions/checkout@v4', line: 6 },
        { ref: 'actions/setup-node@v4', line: 8 },
      ],
    );
  });

  it('reports uses values that cannot be resolved to a string', () => {
    const samples = {
      mapping: 'steps:\n  - uses: { name: actions/checkout@v4 }',
      sequence: 'steps:\n  - uses: [actions/checkout@v4]',
      empty: 'steps:\n  - uses:',
      number: 'steps:\n  - uses: 42',
      aliasToMapping: 'x: &a { name: actions/checkout@v4 }\nsteps:\n  - uses: *a',
      unknownAlias: 'steps:\n  - uses: *missing',
    };

    for (const [name, sample] of Object.entries(samples)) {
      assert.equal(findUnpinnedActions(sample, `${name}.yml`).length, 1, name);
    }
  });

  it('checks only the places where GitHub reads an action reference', () => {
    const workflow = [
      'env: { uses: cache }',
      'jobs:',
      '  call:',
      '    uses: octo/repo/.github/workflows/ci.yml@main',
      '  build:',
      '    env: { uses: cache }',
      '    steps: &steps',
      '      - uses: actions/checkout@v4',
      '        with: { uses: cache }',
      '  again:',
      '    steps: *steps',
    ].join('\n');
    assert.deepEqual(
      findUnpinnedActions(workflow, 'workflow.yml').map(({ ref, line }) => ({ ref, line })),
      [
        { ref: 'octo/repo/.github/workflows/ci.yml@main', line: 4 },
        { ref: 'actions/checkout@v4', line: 8 },
        { ref: 'actions/checkout@v4', line: 8 },
      ],
    );

    const action = [
      'inputs:',
      '  uses: { description: any name is allowed here }',
      'runs:',
      '  using: composite',
      '  steps:',
      '    - uses: actions/cache@v4',
    ].join('\n');
    assert.deepEqual(
      findUnpinnedActions(action, 'action.yml').map(({ ref }) => ref),
      ['actions/cache@v4'],
    );
  });

  it('reports jobs and steps it cannot read instead of skipping them', () => {
    const samples = ['jobs: *missing', 'jobs:\n  a: *missing', 'jobs:\n  a:\n    steps: *missing'];
    for (const sample of samples) {
      assert.deepEqual(
        findUnpinnedActions(sample, 'fixture.yml').map(({ ref }) => ref),
        ['<unresolved>'],
        sample,
      );
    }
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

  it('reads continued FROM instructions and accepts scratch', () => {
    const digest = `sha256:${'a'.repeat(64)}`;
    const sample = [
      `FROM node:24@${digest} \\`,
      '  # a comment inside the instruction',
      '  AS build',
      'FROM build AS test',
      'FROM scratch AS empty',
      'FROM empty',
      'FROM \\',
      '  alpine:3.20',
    ].join('\n');

    assert.deepEqual(
      findUnpinnedDockerFromImages(sample, 'Dockerfile.fixture').map(({ image, line }) => ({
        image,
        line,
      })),
      [{ image: 'alpine:3.20', line: 7 }],
    );
  });

  it('honours the Dockerfile escape directive', () => {
    const images = (lines) =>
      findUnpinnedDockerFromImages(lines.join('\n'), 'Dockerfile.fixture').map(
        ({ image }) => image,
      );

    const backtick = ['RUN dir C:\\', 'FROM alpine:3.20', 'FROM `', '  busybox:1.36'];
    assert.deepEqual(images(['# syntax=docker/dockerfile:1', '# Escape = `', ...backtick]), [
      'alpine:3.20',
      'busybox:1.36',
    ]);
    // After any other line it is an ordinary comment, so the backslash still continues.
    assert.deepEqual(images(['# note', '# escape=`', 'FROM \\', '  alpine:3.20']), ['alpine:3.20']);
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
