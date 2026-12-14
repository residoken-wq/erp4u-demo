import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { planSampling } from '../aql/sampling.service';
import { QcTemplateResolver } from '../qc-template-resolver.service';
import { QcTemplatesController } from '../qc-templates.controller';
import { QcTemplatesService } from '../qc-templates.service';
import { SamplingPlanPreviewQuery } from '../qc.dto';

describe('QC sampling plan preview', () => {
  const controller = new QcTemplatesController({} as QcTemplatesService, {} as QcTemplateResolver);
  const pipe = new ValidationPipe({ transform: true, whitelist: true });
  const validate = (query: Record<string, unknown>) => pipe.transform(query, {
    type: 'query', metatype: SamplingPlanPreviewQuery,
  });
  const base = { lot_qty: '50.25', inspection_level: 'II' };
  const aql = { aql_critical: '0', aql_major: '2.5', aql_minor: '4' };

  it('exposes plan-preview to users with production view access', () => {
    expect(Reflect.getMetadata(PATH_METADATA, controller.planPreview)).toBe('plan-preview');
    expect(Reflect.getMetadata(RBAC_KEY, controller.planPreview))
      .toEqual({ tier: 'PERM', any: [{ module: 'PRODUCTION', action: 'view' }] });
  });

  it('uses the same AQL calculation as receipt sampling and rounds the lot up', async () => {
    const query = await validate({ ...base, ...aql, sampling_method: 'AQL' });
    expect(controller.planPreview(query)).toEqual(planSampling({
      lotQty: 51, level: 'II', aql: { critical: 0, major: 2.5, minor: 4 },
    }));
  });

  it.each([
    ['FULL_100', {}, 51],
    ['FIXED_PERCENT', { fixed_percent: '20' }, 11],
    ['FIXED_PERCENT', { fixed_percent: '0' }, 0],
  ])('uses zero defect tolerance for %s with %j', async (sampling_method, config, sampleSize) => {
    const query = await validate({ ...base, ...config, sampling_method });
    const threshold = { sampleSize, ac: 0, re: 1 };
    expect(controller.planPreview(query)).toMatchObject({
      codeLetter: null, sampleSize, plans: { critical: threshold, major: threshold, minor: threshold },
    });
  });

  it.each([
    { sampling_method: 'UNKNOWN' },
    { sampling_method: 'FULL_100', lot_qty: '0' },
    { sampling_method: 'FULL_100', lot_qty: '2147483648' },
    { sampling_method: 'FULL_100', lot_qty: ['2', '3'] },
    { sampling_method: 'FULL_100', inspection_level: 'IV' },
    { sampling_method: 'AQL', aql_minor: undefined },
    { sampling_method: 'AQL', aql_major: '0.33' },
    { sampling_method: 'AQL', aql_critical: '' },
    { sampling_method: 'FIXED_PERCENT' },
    { sampling_method: 'FIXED_PERCENT', fixed_percent: '100.01' },
  ])('rejects invalid query %j', async invalid => {
    await expect(validate({ ...base, ...aql, ...invalid })).rejects.toBeInstanceOf(BadRequestException);
  });
});
