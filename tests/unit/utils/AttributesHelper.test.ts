import { describe, expect, it } from 'vitest';

import { isValidDate } from '@/utils/AttributesHelper';

describe('isValidDate', () => {
  it('accepts a Date that holds a real time', () => {
    expect(isValidDate(new Date('2024-05-01T10:00:00Z'))).toBe(true);
  });

  it.each([
    ['a Date built from a wrong text', new Date('not a date')],
    ['a date written as text', '2024-05-01'],
    ['a timestamp', 1714557600000],
    ['null', null],
    ['nothing', undefined],
  ])('refuses %s', (_name, value) => {
    expect(isValidDate(value)).toBe(false);
  });
});
