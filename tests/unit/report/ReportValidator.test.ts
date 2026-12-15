import { describe, expect, it } from 'vitest';

import { ReportValidator } from '@/report/ReportValidator';
import { ReportStatus } from '@/report/types';
import type { Report, ReportAttribute } from '@/report/types';

function reportWith(values: Partial<Report>): Report {
  return {
    id: 1,
    communityId: 5,
    themeId: 8,
    geometry: 'POINT(2.35 48.85)',
    comment: 'Route fermée',
    attributes: {},
    status: ReportStatus.Draft,
    createdAt: new Date('2026-01-15'),
    ...values,
  };
}

function attributeWith(values: Partial<ReportAttribute>): ReportAttribute {
  return {
    name: 'nature',
    title: 'Nature',
    type: 'text',
    ...values,
  };
}

describe('ReportValidator', () => {
  describe('validate', () => {
    it('accepts a report with a geometry, a comment and attributes', () => {
      const report = reportWith({ attributes: { nature: 'Route' } });

      expect(ReportValidator.validate(report)).toEqual({ valid: true });
    });

    it.each([
      ['a geometry', { geometry: '' }],
      ['a comment', { comment: '' }],
    ])('refuses a report without %s', (_name, values) => {
      expect(ReportValidator.validate(reportWith(values))).toEqual({ valid: false, error: 'This field is required' });
    });
  });

  describe('validateAttribute', () => {
    it.each([
      ['an empty text', ''],
      ['no value', undefined],
      ['a null value', null],
    ])('refuses a required field with %s', (_name, value) => {
      const attribute = attributeWith({ required: true });

      expect(ReportValidator.validateAttribute('nature', value, attribute))
        .toEqual({ valid: false, error: 'The field nature is required' });
    });

    it('accepts a required field with a value', () => {
      const attribute = attributeWith({ required: true });

      expect(ReportValidator.validateAttribute('nature', 'Route', attribute)).toEqual({ valid: true });
    });

    it('accepts any value in a text or boolean field', () => {
      expect(ReportValidator.validateAttribute('nature', 'Chemin', attributeWith({ type: 'text' })))
        .toEqual({ valid: true });
      expect(ReportValidator.validateAttribute('ouvert', true, attributeWith({ type: 'boolean' })))
        .toEqual({ valid: true });
    });

    it.each([12, '12', '3.5'])('accepts %s in a number field', (value) => {
      const attribute = attributeWith({ type: 'number' });

      expect(ReportValidator.validateAttribute('largeur', value, attribute)).toEqual({ valid: true });
    });

    it.each(['douze', '12 m'])('refuses "%s" in a number field', (value) => {
      const attribute = attributeWith({ type: 'number' });

      expect(ReportValidator.validateAttribute('largeur', value, attribute))
        .toEqual({ valid: false, error: 'The field largeur must be a number' });
    });

    it('accepts an option of a select field', () => {
      const attribute = attributeWith({ type: 'select', options: ['Route', 'Chemin'] });

      expect(ReportValidator.validateAttribute('nature', 'Chemin', attribute)).toEqual({ valid: true });
    });

    it('refuses a value that is not an option of a select field', () => {
      const attribute = attributeWith({ type: 'select', options: ['Route', 'Chemin'] });

      expect(ReportValidator.validateAttribute('nature', 'Autoroute', attribute))
        .toEqual({ valid: false, error: 'The field nature must be a valid option' });
    });

    it('refuses any value in a select field without options', () => {
      const attribute = attributeWith({ type: 'select' });

      expect(ReportValidator.validateAttribute('nature', 'Route', attribute))
        .toEqual({ valid: false, error: 'The field nature must be a valid option' });
    });

    it('accepts a valid date in a date field', () => {
      const attribute = attributeWith({ type: 'date' });

      expect(ReportValidator.validateAttribute('fermeture', new Date('2026-03-01'), attribute))
        .toEqual({ valid: true });
    });

    it('refuses an invalid date in a date field', () => {
      const attribute = attributeWith({ type: 'date' });

      expect(ReportValidator.validateAttribute('fermeture', new Date('not a date'), attribute))
        .toEqual({ valid: false, error: 'The field fermeture must be a valid date' });
    });
  });
});
