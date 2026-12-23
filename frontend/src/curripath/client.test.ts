import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, CurriPathApi, formatApiError } from './client.ts';

test('CurriPathApi attaches bearer token and parses JSON responses', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify([{ id: 'vju_cse', name: 'BCSE' }]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const api = new CurriPathApi('http://localhost:8000', fakeFetch);
  api.setToken('jwt-token-123');
  const list = await api.listCurricula();

  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'vju_cse');
  assert.equal(calls[0].url, 'http://localhost:8000/api/v1/curricula');
  const headers = new Headers(calls[0].init?.headers);
  assert.equal(headers.get('Authorization'), 'Bearer jwt-token-123');
});

test('CurriPathApi surfaces structured Vietnamese 422 validation errors', async () => {
  const fakeFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        detail: {
          message: 'Dữ liệu chương trình đào tạo không hợp lệ.',
          issues: [{ row: 2, field: 'credits', message: 'Số tín chỉ phải > 0' }],
        },
      }),
      { status: 422, headers: { 'content-type': 'application/json' } },
    );

  const api = new CurriPathApi('http://localhost:8000', fakeFetch);
  await assert.rejects(
    () => api.schedule('vju_cse', { algorithm: 'list_heuristic' }),
    (err: unknown) => {
      if (!(err instanceof ApiError)) return false;
      assert.equal(err.status, 422);
      assert.equal(err.issues.length, 1);
      assert.match(formatApiError(err), /dòng 2/i);
      return true;
    },
  );
});

test('CurriPathApi downloads PDF as Blob', async () => {
  const fakeFetch: typeof fetch = async () =>
    new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), {
      status: 200,
      headers: { 'content-type': 'application/pdf' },
    });

  const api = new CurriPathApi('http://localhost:8000', fakeFetch);
  const blob = await api.exportPdf({
    title: 'Lộ trình',
    curriculum_id: 'vju_cse',
    semesters: [['CSE1002']],
  });
  assert.equal(blob.size, 5);
});

test('CurriPathApi normalizes trailing /api and /api/v1 in baseUrl', async () => {
  const urls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    urls.push(String(input));
    return new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const api = new CurriPathApi('https://curripath-api.onrender.com/api/', fakeFetch);
  await api.health();
  assert.equal(urls[0], 'https://curripath-api.onrender.com/api/v1/health');

  const proxyApi = new CurriPathApi('/curripath-api/', fakeFetch);
  await proxyApi.health();
  assert.equal(urls[1], '/curripath-api/v1/health');
});

test('without a server address requests go to the in-browser engine, and a dead server can fall back to it', async () => {
  const seen: string[] = [];
  const reply = (where: string): typeof fetch => async (input) => {
    seen.push(`${where} ${String(input)}`);
    if (where === 'server') throw new TypeError('Failed to fetch');
    return new Response('[]', { headers: { 'content-type': 'application/json' } });
  };
  const local = new CurriPathApi('', reply('server'), reply('browser'));
  assert.equal(local.runsInBrowser, true);
  await local.listCurricula();

  const remote = new CurriPathApi('https://api.example', reply('server'), reply('browser'));
  await assert.rejects(() => remote.listCurricula());
  remote.useBrowserEngine();
  await remote.listCurricula();
  assert.deepEqual(seen, ['browser /api/v1/curricula', 'server https://api.example/api/v1/curricula', 'browser /api/v1/curricula']);
});

test('importTranscript sends the file, and the CSV only for a custom curriculum', async () => {
  const calls: Array<{ url: string; form: FormData }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), form: init?.body as FormData });
    return new Response(JSON.stringify({ passed: ['A'] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const api = new CurriPathApi('http://localhost:8000', fakeFetch);
  const file = new File(['code,grade\nA,9\n'], 'diem.csv', { type: 'text/csv' });
  assert.deepEqual((await api.importTranscript('vju_cse', file)).passed, ['A']);
  await api.importTranscript('custom', file, 'code,name,credits\nA,A,3\n');

  assert.equal(calls[0].url, 'http://localhost:8000/api/v1/curricula/vju_cse/transcript');
  assert.equal((calls[0].form.get('file') as File).name, 'diem.csv');
  assert.equal(calls[0].form.has('custom_csv'), false);
  assert.equal(await (calls[1].form.get('custom_csv') as File).text(), 'code,name,credits\nA,A,3\n');
});

test('uncertainty posts failure probabilities to the curriculum endpoint', async () => {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return new Response(
      JSON.stringify({
        expected_semesters: 9.5,
        distribution: [{ semesters: 9, probability: 0.5 }],
        first_action: ['A', 'B'],
        p50_semesters: 9,
        p90_semesters: 11,
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
  };
  const api = new CurriPathApi('http://localhost:8000', fakeFetch);
  const payload = { courses: ['A', 'B'], fail_probs: { A: 0.3 }, default_fail_prob: 0.05, runs: 2000, seed: 42 };
  const res = await api.uncertainty('vju cse', payload);

  assert.equal(res.expected_semesters, 9.5);
  assert.deepEqual(res.first_action, ['A', 'B']);
  assert.equal(res.p90_semesters, 11);
  assert.equal(calls[0].url, 'http://localhost:8000/api/v1/curricula/vju%20cse/uncertainty');
  assert.deepEqual(calls[0].body, payload);
});


test('rankFailureRisks posts the planner constraints to the F5 endpoint', async () => {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return new Response(
      JSON.stringify({
        total_courses: 2,
        delayed_courses: 1,
        max_delay: 2,
        items: [],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const api = new CurriPathApi('http://localhost:8000', fakeFetch);
  const result = await api.rankFailureRisks('vju_cse', {
    baseline_semesters: [['A'], ['B']],
    max_courses: 7,
    max_credits: 22,
    start_term_parity: 'odd',
    use_parity: true,
    use_coreqs: true,
    passed: ['A'],
    allow_elective_substitution: true,
    algorithm: 'branch_and_bound',
    time_limit_per_course_s: 0.5,
  });

  assert.equal(calls[0].url, 'http://localhost:8000/api/v1/curricula/vju_cse/impact/rank');
  assert.deepEqual(calls[0].body, {
    baseline_semesters: [['A'], ['B']],
    max_courses: 7,
    max_credits: 22,
    start_term_parity: 'odd',
    use_parity: true,
    use_coreqs: true,
    passed: ['A'],
    allow_elective_substitution: true,
    algorithm: 'branch_and_bound',
    time_limit_per_course_s: 0.5,
  });
  assert.equal(result.total_courses, 2);
  assert.equal(result.max_delay, 2);
});
