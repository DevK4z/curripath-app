import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CurriculumDetail, ScheduleResponse } from './client.ts';
import {
  coursesThroughTerm, DEFAULT_CONFIG, emptyDraft, emptyWorkspace, fitDraft, readWorkspace, SAMPLE_CSV, scheduleKey, WORKSPACE_KEY, writeWorkspace,
} from './workspaceStorage.ts';

const course = (code: string, term: number | null, group: string | null = null) => ({
  code, name: code, credits: 3, prereqs: [], coreqs: [], parity: 'any' as const, elective_group: group, skills: [], recommended_term: term,
});
const curriculum = { id: 'x', name: 'X', institution: '', courses: [course('A', 1), course('B', 2)], elective_groups: [], all_skills: [] } as CurriculumDetail;
const storage = () => {
  const entries = new Map<string, string>();
  return { getItem: (k: string) => entries.get(k) ?? null, setItem: (k: string, v: string) => { entries.set(k, v); } };
};

test('workspace survives a reload, and damaged or blocked storage falls back to a fresh one', () => {
  const s = storage();
  const saved = { ...emptyWorkspace(), activeId: 'x', drafts: { x: { ...emptyDraft(), passed: ['A'] } } };
  writeWorkspace(saved, s);
  assert.deepEqual(readWorkspace(s), saved);
  for (const raw of ['{bad', 'null', '{"version":2,"drafts":{}}', '{"version":1}']) {
    s.setItem(WORKSPACE_KEY, raw);
    assert.deepEqual(readWorkspace(s), emptyWorkspace());
  }
  const denied = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('SecurityError'); } };
  writeWorkspace(saved, denied);
  assert.deepEqual(readWorkspace(denied), emptyWorkspace());
});

test('a draft drops courses the curriculum no longer has, and a schedule that uses them', () => {
  const schedule = { semesters: [['A'], ['OLD']] } as unknown as ScheduleResponse;
  const fitted = fitDraft({ passed: ['A', 'OLD'], forced: ['OLD'], schedule, scheduledWith: DEFAULT_CONFIG, scheduledFor: 'k' }, curriculum);
  assert.deepEqual(fitted, { ...emptyDraft(), passed: ['A'] });
  const good = { semesters: [['A'], ['B']] } as unknown as ScheduleResponse;
  assert.equal(fitDraft({ ...emptyDraft(), schedule: good, scheduledWith: DEFAULT_CONFIG }, curriculum).schedule, good);
  assert.deepEqual(fitDraft(undefined, curriculum), emptyDraft());
});

test('a schedule goes stale when the transcript or limits change, not when the order does', () => {
  const key = scheduleKey(DEFAULT_CONFIG, ['A', 'B'], []);
  assert.equal(scheduleKey(DEFAULT_CONFIG, ['B', 'A'], []), key);
  assert.notEqual(scheduleKey(DEFAULT_CONFIG, ['A'], []), key);
  assert.notEqual(scheduleKey({ ...DEFAULT_CONFIG, maxCredits: 18 }, ['A', 'B'], []), key);
});

test('"done through term n" takes only as many electives as each group requires', () => {
  const courses = [course('C', 3), course('E1', 2, 'G'), course('E2', 2, 'G'), course('A', 1), course('N', null)];
  const groups = [{ group_id: 'G', required_count: 1, name: '' }];
  assert.deepEqual(coursesThroughTerm(courses, groups, 2), ['A', 'E1']);
  assert.deepEqual(coursesThroughTerm(courses, groups, 3), ['A', 'E1', 'C']);
});

test('the sample file has the same columns as the shipped curricula', () => {
  const shipped = readFileSync(new URL('../../../data/vju_cse.csv', import.meta.url), 'utf8');
  const lines = SAMPLE_CSV.trim().split('\n');
  assert.equal(lines[0], shipped.split(/\r?\n/)[0]);
  for (const line of lines) assert.equal(line.split(',').length, lines[0].split(',').length);
});
