import test from 'node:test';
import assert from 'node:assert/strict';
import { commitLimit, COURSE_LIMIT, CREDIT_LIMIT, parseLimit } from './limitInput.ts';

/** Gõ lần lượt từng nội dung của ô: chỉ giá trị hợp lệ mới đi vào cấu hình. */
const typeInto = (drafts: string[], start: number, range = COURSE_LIMIT) =>
  drafts.reduce((config, draft) => parseLimit(draft, range) ?? config, start);

test('clearing the box and typing 6 gives 6, not 16', () => {
  assert.equal(parseLimit('', COURSE_LIMIT), null);
  assert.equal(typeInto(['', '6'], 7), 6);
  assert.equal(typeInto(['2', '', '1', '18'], 22, CREDIT_LIMIT), 18);
});

test('a value out of range never reaches the settings while typing', () => {
  for (const draft of ['0', '21', '318', '-5', '6.5', '1e1', 'abc', ' ']) assert.equal(parseLimit(draft, COURSE_LIMIT), null, draft);
  assert.equal(parseLimit('2', CREDIT_LIMIT), null);
  assert.deepEqual(['1', '20'].map((d) => parseLimit(d, COURSE_LIMIT)), [1, 20]);
  assert.deepEqual(['3', '40'].map((d) => parseLimit(d, CREDIT_LIMIT)), [3, 40]);
});

test('leaving the box clamps the value, and an empty box keeps the last valid one', () => {
  assert.equal(commitLimit('', 7, COURSE_LIMIT), 7);
  assert.equal(commitLimit('abc', 7, COURSE_LIMIT), 7);
  assert.equal(commitLimit('0', 7, COURSE_LIMIT), 1);
  assert.equal(commitLimit('-4', 7, COURSE_LIMIT), 1);
  assert.equal(commitLimit('99', 7, COURSE_LIMIT), 20);
  assert.equal(commitLimit('318', 22, CREDIT_LIMIT), 40);
  assert.equal(commitLimit('1', 22, CREDIT_LIMIT), 3);
  // Cấu hình hỏng do phiên bản cũ lưu lại cũng không được gửi đi.
  assert.equal(commitLimit('', 318, CREDIT_LIMIT), 40);
  assert.equal(commitLimit('', NaN, CREDIT_LIMIT), 3);
});
