import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-merge-ready.sh', import.meta.url));
const HEAD = 'a'.repeat(40);
const ok = (name, id = 1) => ({ id, name, app: { id: 15368 }, conclusion: 'success' });
const check = (name) => ({ context: name, integration_id: 15368 });

/** Answers of the GitHub API for a pull request that may be merged. */
const READY = {
  pr: {
    state: 'OPEN',
    isDraft: false,
    headRefOid: HEAD,
    headRefName: 'topic',
    baseRefName: 'main',
    mergeStateStatus: 'CLEAN',
    autoMergeRequest: null,
  },
  rules: [
    { type: 'required_signatures' },
    { type: 'creation' },
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    {
      type: 'pull_request',
      parameters: { required_review_thread_resolution: true, allowed_merge_methods: ['squash'] },
    },
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true,
        required_status_checks: ['✅ CI Passed', 'lighthouse', '🎭 E2E Tests'].map(check),
      },
    },
    {
      type: 'code_scanning',
      parameters: {
        code_scanning_tools: [
          { tool: 'CodeQL', security_alerts_threshold: 'critical', alerts_threshold: 'errors' },
        ],
      },
    },
  ],
  checks: [ok('✅ CI Passed')],
  statuses: [],
  threads: [{ isResolved: true }],
  reviews: [{ user: { login: 'bot' }, state: 'APPROVED', commit_id: HEAD, body: '' }],
  dependents: [],
};

let dir;

/** Runs the script with a stand-in for `gh` that serves the given answers. */
function run(changes = {}, head = HEAD) {
  writeFileSync(path.join(dir, 'answers.json'), JSON.stringify({ ...READY, ...changes }));
  rmSync(path.join(dir, 'read'), { force: true });
  const result = spawnSync('bash', [script, '7', head], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

describe('check-merge-ready.sh', () => {
  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'merge-ready-'));
    writeFileSync(
      path.join(dir, 'gh'),
      `#!/usr/bin/env bash
answer() { jq -c "$1" '${dir}/answers.json'; }
case "$*" in
  "pr view"*)
    if [[ -e '${dir}/read' ]]; then answer '.prLater // .pr'; else touch '${dir}/read'; answer .pr; fi ;;
  *rules/branches*) answer .rules ;;
  *check-runs*) answer '.checks[]' ;;
  */status*) answer '.statuses[]' ;;
  *graphql*) answer '.threads[]' ;;
  *reviews*) answer '.reviews[]' ;;
  *"base=topic"*) jq -r '.dependents[]' '${dir}/answers.json' ;;
  *) exit 1 ;;
esac
`,
    );
    chmodSync(path.join(dir, 'gh'), 0o755);
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  it('accepts a clean pull request and prints the manual merge command', () => {
    const { code, output } = run();
    assert.equal(code, 0, output);
    assert.match(output, new RegExp(`gh pr merge 7 .*--squash --match-head-commit ${HEAD}`));
    assert.doesNotMatch(readFileSync(script, 'utf8'), /gh pr merge[^\n]*--(auto|admin)/);
  });

  it('never reports READY when an answer cannot be read', () => {
    for (const changes of [{ statuses: ['broken'] }, { checks: ['broken'] }]) {
      const { code, output } = run(changes);
      assert.notEqual(code, 0, output);
      assert.doesNotMatch(output, /^READY/m);
    }
  });

  const blockers = {
    'a moved head': [{ pr: { ...READY.pr, headRefOid: 'b'.repeat(40) } }, /head moved/],
    'an outdated branch': [{ pr: { ...READY.pr, mergeStateStatus: 'BEHIND' } }, /BEHIND/],
    'armed auto-merge': [{ pr: { ...READY.pr, autoMergeRequest: {} } }, /auto-merge is armed/],
    'an unexpected ruleset': [{ rules: READY.rules.slice(1) }, /rules of main/],
    'a failed optional check': [
      { checks: [ok('✅ CI Passed'), { ...ok('advisory', 2), conclusion: 'failure' }] },
      /advisory: failure/,
    ],
    'a running check': [
      { checks: [{ ...ok('✅ CI Passed'), conclusion: null, status: 'in_progress' }] },
      /in_progress/,
    ],
    'missing checks': [{ checks: [] }, /no checks/],
    'a pending status': [{ statuses: [{ context: 'bot', state: 'pending' }] }, /bot: pending/],
    'a pull request that changes during the check': [
      { prLater: { ...READY.pr, baseRefName: 'other' } },
      /changed during the check/,
    ],
    'an open thread': [{ threads: [{ isResolved: false }] }, /1 unresolved/],
    'requested changes': [
      { reviews: [{ ...READY.reviews[0], state: 'CHANGES_REQUESTED' }] },
      /changes requested by bot/,
    ],
    'a change request on an older commit': [
      {
        reviews: [
          { ...READY.reviews[0], state: 'CHANGES_REQUESTED', commit_id: 'c'.repeat(40) },
          { ...READY.reviews[0], state: 'COMMENTED' },
        ],
      },
      /changes requested by bot/,
    ],
    'a dependent pull request': [{ dependents: ['#8'] }, /based on this branch: #8/],
  };
  for (const [name, [changes, message]] of Object.entries(blockers)) {
    it(`rejects ${name}`, () => {
      const { code, output } = run(changes);
      assert.equal(code, 1, output);
      assert.match(output, message);
    });
  }

  it('uses the latest run of a repeated check', () => {
    const { code, output } = run({
      checks: [{ ...ok('✅ CI Passed'), conclusion: 'failure' }, ok('✅ CI Passed', 2)],
    });
    assert.equal(code, 0, output);
  });

  it('accepts a change request that the same reviewer has since approved', () => {
    const { code, output } = run({
      reviews: [{ ...READY.reviews[0], state: 'CHANGES_REQUESTED' }, READY.reviews[0]],
    });
    assert.equal(code, 0, output);
  });

  it('fails when an answer cannot be read', () => {
    assert.notEqual(run({ reviews: null }).code, 0);
  });

  it('rejects a shortened head', () => {
    assert.equal(run({}, HEAD.slice(0, 8)).code, 2);
  });
});
