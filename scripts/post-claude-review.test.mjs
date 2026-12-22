import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import {
  buildReview,
  commentableLines,
  listFindings,
  main,
  MAX_FINDINGS,
  MAX_REVIEW_BYTES,
  parseStructuredReview,
  readBounded,
  receiptLine,
  sanitize,
} from './post-claude-review.mjs';

const HEAD = 'c'.repeat(40);
const RUN = { id: 4242, attempt: 1 };
const PATCH = '@@ -1,2 +10,3 @@\n context\n-removed\n+added\n+also added\n@@ -40 +50,1 @@\n+late';
const finding = (fields = {}) => ({
  path: 'apps/web/a.ts',
  line: 11,
  severity: 'major',
  title: 'Title',
  body: 'Body',
  ...fields,
});

test('model text cannot open HTML, forge a receipt, mention anyone, or grow unbounded', () => {
  // Every `<` is escaped, so no HTML element or comment survives, however it is nested.
  assert.equal(
    sanitize('a <!-- claude-review-receipt:v1 {} --> b <!-<!---->- <script>'),
    'a &lt;!-- claude-review-receipt:v1 {} --> b &lt;!-&lt;!---->- &lt;script>',
  );
  assert.equal(
    sanitize('@claude review and @coderabbitai, mail a@b'),
    '(at)claude review and (at)coderabbitai, mail a(at)b',
  );
  assert.equal(sanitize('x'.repeat(10), 4), 'xxxx');
});

test('the structured review is validated again before anything is posted', () => {
  assert.deepEqual(
    parseStructuredReview(JSON.stringify({ summary: 's', findings: [finding()] })).findings,
    [finding()],
  );
  // A name with consecutive dots is a real path; only a `..` segment escapes the tree.
  assert.equal(
    parseStructuredReview({
      summary: 's',
      findings: [finding({ path: 'src/module..test.ts' })],
    }).findings[0].path,
    'src/module..test.ts',
  );
  const bad = [
    '[]',
    JSON.stringify({ findings: [] }),
    JSON.stringify({
      summary: 's',
      findings: Array.from({ length: MAX_FINDINGS + 1 }, () => finding()),
    }),
    JSON.stringify({ summary: 's', findings: [finding({ severity: 'nit' })] }),
    JSON.stringify({ summary: 's', findings: [finding({ line: 0 })] }),
    JSON.stringify({ summary: 's', findings: [finding({ line: 1.5 })] }),
    JSON.stringify({ summary: 's', findings: [finding({ path: '../secrets' })] }),
    JSON.stringify({ summary: 's', findings: [finding({ path: 'a/../../b' })] }),
    JSON.stringify({ summary: 's', findings: [finding({ path: '/etc/passwd' })] }),
    JSON.stringify({ summary: 's', findings: [finding({ path: 'a\\b' })] }),
    JSON.stringify({ summary: 's', findings: [finding({ path: '' })] }),
    'not json',
  ];
  for (const raw of bad) assert.throws(() => parseStructuredReview(raw), raw);
});

test('only added and context lines on the right side take an inline comment', () => {
  assert.deepEqual([...commentableLines(PATCH)], [10, 11, 12, 50]);
  assert.deepEqual([...commentableLines(undefined)], []);
});

test('the review is one COMMENT bound to the head, with exactly one closing receipt', () => {
  const review = parseStructuredReview({
    summary: 'Summary <!-- claude-review-receipt:v1 {"commit_sha":"x"} -->',
    findings: [finding(), finding({ line: 99, title: 'Outside' }), finding({ path: 'other.ts' })],
  });
  const built = buildReview({
    review,
    headSha: HEAD,
    run: RUN,
    files: [{ filename: 'apps/web/a.ts', patch: PATCH }],
  });
  assert.equal(built.commit_id, HEAD);
  assert.equal(built.event, 'COMMENT');
  assert.deepEqual(
    built.comments.map(({ path, line, side }) => ({ path, line, side })),
    [{ path: 'apps/web/a.ts', line: 11, side: 'RIGHT' }],
  );
  assert.match(
    built.body,
    /Findings outside the diff[\s\S]*apps\/web\/a\.ts:99[\s\S]*other\.ts:11/,
  );
  assert.equal(built.body.split('<!-- claude-review-receipt:v1 ').length, 2);
  assert.match(
    built.body,
    /\n<!-- claude-review-receipt:v1 \{"commit_sha":"c{40}","status":"completed","findings":3,"run_id":4242,"run_attempt":1\} -->$/,
  );
  assert.throws(
    () => buildReview({ review, headSha: 'abc', run: RUN, files: [] }),
    /full commit SHA/,
  );
  assert.throws(
    () => buildReview({ review, headSha: HEAD, run: { id: 0, attempt: 1 }, files: [] }),
    /run id/,
  );
});

test('a path that looks like a receipt is escaped in the body, and the inline path stays exact', () => {
  const path = 'src/<!-- claude-review-receipt:v1 {} -->.ts';
  const review = parseStructuredReview({ summary: 'S', findings: [finding({ path })] });
  const built = buildReview({ review, headSha: HEAD, run: RUN, files: [] });
  assert.equal(built.body.split('<!-- claude-review-receipt:v1 ').length, 2);
  assert.match(built.body, /src\/&lt;!-- claude-review-receipt:v1 \{\} -->\.ts:11/);
  // Inline placement keeps the exact path.
  const inline = buildReview({
    review,
    headSha: HEAD,
    run: RUN,
    files: [{ filename: path, patch: PATCH }],
  });
  assert.equal(inline.comments[0].path, path);
});

test('every finding stays listed when the body runs out of room', () => {
  const findings = Array.from({ length: MAX_FINDINGS }, (_, index) =>
    finding({ path: `apps/web/f${index}.ts`, line: index + 1, body: 'x'.repeat(3000) }),
  );
  const built = buildReview({
    review: parseStructuredReview({ summary: 's'.repeat(4000), findings }),
    headSha: HEAD,
    run: RUN,
    files: [],
  });
  assert.ok(built.body.length <= 60_000, `body is ${built.body.length} characters`);
  for (let index = 0; index < MAX_FINDINGS; index += 1) {
    assert.ok(
      built.body.includes(`apps/web/f${index}.ts:${index + 1}`),
      `finding ${index} missing`,
    );
  }
  assert.match(built.body, /findings":25,/);
  // A short list is not touched.
  assert.equal(listFindings([finding()], 10_000), '- **major** `apps/web/a.ts:11` -- Title: Body');
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function fakeGitHub({
  headSha = HEAD,
  state = 'open',
  postStatuses = [200],
  reviewId = 77,
  reviews = [],
  reviewsStatus = 200,
} = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({
      url: String(url),
      method,
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (method === 'POST') return json(postStatuses.shift() ?? 200, { id: reviewId });
    if (String(url).includes('/reviews')) {
      const page = Number(new URL(url).searchParams.get('page'));
      return json(reviewsStatus, reviews.slice((page - 1) * 100, page * 100));
    }
    if (String(url).includes('/files'))
      return json(200, [{ filename: 'apps/web/a.ts', patch: PATCH }]);
    return json(200, { head: { sha: headSha }, state });
  };
  return calls;
}

const REVIEW_TEXT = JSON.stringify({ summary: 'S', findings: [finding()] });
const env = {
  HEAD_SHA: HEAD,
  PR_NUMBER: '900',
  GITHUB_REPOSITORY: 'qnbs/Nexus-HEMS-Dash',
  GH_TOKEN: 'token',
  RUN_ID: '4242',
  RUN_ATTEMPT: '1',
};
const quiet = { log: () => undefined };

test('the receipt names the review GitHub created, for this head and run', async () => {
  fakeGitHub({ reviewId: 77 });
  assert.deepEqual(await main(env, REVIEW_TEXT, quiet), {
    pull: 900,
    head_sha: HEAD,
    review_id: 77,
    run_id: 4242,
    run_attempt: 1,
  });
});

test('nothing is posted, and no receipt returned, once the pull request has moved or closed', async () => {
  for (const options of [{ headSha: 'd'.repeat(40) }, { state: 'closed' }]) {
    const calls = fakeGitHub(options);
    assert.equal(await main(env, REVIEW_TEXT, quiet), null);
    assert.equal(calls.filter(({ method }) => method === 'POST').length, 0);
  }
});

const postedReview = ({ run = RUN, login = 'github-actions[bot]', commit = HEAD } = {}) => ({
  id: 55,
  user: { login },
  commit_id: commit,
  body: `Text\n\n${receiptLine(commit, 1, run)}`,
});

test('a re-run of the posting job returns the review this run already posted', async () => {
  const other = Array.from({ length: 100 }, () => postedReview({ run: { id: 1, attempt: 1 } }));
  const calls = fakeGitHub({ reviews: [...other, postedReview()] });
  assert.deepEqual(await main({ ...env, RUN_ATTEMPT: '2' }, REVIEW_TEXT, quiet), {
    pull: 900,
    head_sha: HEAD,
    review_id: 55,
    run_id: 4242,
    run_attempt: 2,
  });
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 0);
});

test('reviews of another run, author or head do not count as already posted', async () => {
  const reviews = [
    postedReview({ run: { id: 42, attempt: 1 } }),
    postedReview({ login: 'someone' }),
    postedReview({ commit: 'd'.repeat(40) }),
    { id: 9, user: null, commit_id: HEAD, body: null },
  ];
  const calls = fakeGitHub({ reviews });
  assert.equal((await main(env, REVIEW_TEXT, quiet)).review_id, 77);
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 1);
});

test('nothing is posted when the existing reviews cannot be read', async () => {
  const calls = fakeGitHub({ reviewsStatus: 500 });
  await assert.rejects(main(env, REVIEW_TEXT, quiet), /HTTP 500/);
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 0);
});

test('a refused inline line falls back to one review with every finding in the body', async () => {
  const calls = fakeGitHub({ postStatuses: [422, 200] });
  assert.equal((await main(env, REVIEW_TEXT, quiet)).review_id, 77);
  const posts = calls.filter(({ method }) => method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body.comments.length, 1);
  assert.equal(posts[1].body.comments.length, 0);
  assert.equal(posts[1].body.commit_id, HEAD);
});

test('missing inputs, a failed post, and a missing review id are errors', async () => {
  await assert.rejects(main({ ...env, HEAD_SHA: 'short' }, REVIEW_TEXT, quiet), /are required/);
  await assert.rejects(main({ ...env, GH_TOKEN: '' }, REVIEW_TEXT, quiet), /are required/);
  await assert.rejects(main({ ...env, RUN_ID: '' }, REVIEW_TEXT, quiet), /are required/);
  await assert.rejects(main(env, '', quiet), /are required/);
  fakeGitHub({ postStatuses: [500] });
  await assert.rejects(main(env, REVIEW_TEXT, quiet), /HTTP 500/);
  fakeGitHub({ reviewId: 'x' });
  await assert.rejects(main(env, REVIEW_TEXT, quiet), /no review id/);
});

test('a long multibyte review arrives whole on stdin, and an oversized one is refused', async () => {
  // 25 findings of 3,000 CJK characters are about 227 KB: too big for one environment entry
  // (about 128 KiB on Linux), and well inside the stdin limit.
  const long = JSON.stringify({
    summary: 's',
    findings: Array.from({ length: MAX_FINDINGS }, (_, index) =>
      finding({ line: index + 1, body: '\u6f22'.repeat(3000) }),
    ),
  });
  assert.ok(Buffer.byteLength(long) > 200_000);
  const chunks = (text, size) =>
    Array.from({ length: Math.ceil(text.length / size) }, (_, index) =>
      Buffer.from(text.slice(index * size, (index + 1) * size)),
    );
  const read = await readBounded(chunks(long, 4096));
  assert.equal(read, long);
  assert.equal(parseStructuredReview(read).findings.length, MAX_FINDINGS);
  await assert.rejects(
    readBounded([Buffer.alloc(MAX_REVIEW_BYTES), Buffer.from('x')]),
    /exceeds 1000000 bytes/,
  );
});
