import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CurriculumDetail, ScheduleResponse } from './client.ts';
import {
  coursesThroughTerm, DEFAULT_CONFIG, degreeProgress, emptyDraft, emptyWorkspace, fitDraft, readWorkspace, SAMPLE_CSV, scheduleKey, standardPlanTerms, transcriptTemplate, WORKSPACE_KEY, writeWorkspace,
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
  const groups = [{ group_id: 'G', required_count: 1, required_credits: null, name: '' }];
  assert.deepEqual(coursesThroughTerm(courses, groups, 2), ['A', 'E1']);
  assert.deepEqual(coursesThroughTerm(courses, groups, 3), ['A', 'E1', 'C']);
});

test('a group counted in credits fills up to its credits', () => {
  const courses = ['E1', 'E2', 'E3'].map((code) => ({ ...course(code, 1, 'G'), credits: 2 }));
  const quota = (credits: number) => [{ group_id: 'G', required_count: 0, required_credits: credits, name: '' }];
  assert.deepEqual(coursesThroughTerm(courses, quota(4), 1), ['E1', 'E2']);
  assert.deepEqual(coursesThroughTerm(courses, quota(5), 1), ['E1', 'E2', 'E3']);
  assert.deepEqual(coursesThroughTerm(courses, quota(0), 1), []);
});

test('the sample file has the same columns as the shipped curricula', () => {
  const shipped = readFileSync(new URL('../../../data/vju_cse.csv', import.meta.url), 'utf8');
  const lines = SAMPLE_CSV.trim().split('\n');
  // The shipped file has one column more: the conditions that are not in the official document.
  assert.equal(`${lines[0]},derived_prereqs`, shipped.split(/\r?\n/)[0]);
  for (const line of lines) assert.equal(line.split(',').length, lines[0].split(',').length);
});

test('a standard plan exists only when most mandatory courses have a term', () => {
  assert.equal(standardPlanTerms([course('A', 1), course('B', 4), course('C', null)]), 4);
  assert.equal(standardPlanTerms([course('A', null), course('B', null), course('THESIS', 8)]), 0);
  assert.equal(standardPlanTerms([]), 0);
});

test('the transcript template quotes names that contain commas', () => {
  const named = { ...course('A', 1), name: 'Thực phẩm, nước và "sức khỏe"' };
  assert.equal(
    transcriptTemplate([named, course('B', 2)]),
    'Mã học phần,Tên học phần,Điểm hệ 10,Điểm chữ\nA,"Thực phẩm, nước và ""sức khỏe""",,\nB,B,,\n',
  );
});

test('degree progress counts electives only up to the quota of their group', () => {
  const byCredits = [{ group_id: 'G', required_count: 0, required_credits: 4, name: '' }];
  const byCount = [{ group_id: 'G', required_count: 1, required_credits: null, name: '' }];
  const courses = [course('A', 1), course('E1', null, 'G'), { ...course('E2', null, 'G'), credits: 2 }];
  assert.deepEqual(degreeProgress(courses, byCredits, new Set()), { earned: 0, required: 7 });
  assert.deepEqual(degreeProgress(courses, byCredits, new Set(['A', 'E1', 'E2'])), { earned: 7, required: 7 });
  assert.deepEqual(degreeProgress(courses, byCount, new Set(['E1'])), { earned: 2, required: 5 });
  assert.deepEqual(degreeProgress(courses, byCount, new Set(['A', 'E1', 'E2'])), { earned: 5, required: 5 });
});
