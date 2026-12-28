import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { QcTemplateAssignmentsController } from '../../qc/qc-templates.controller';
import { QcTemplatesService } from '../../qc/qc-templates.service';
import { Candidate, CandidateStatus } from '../entities/candidate.entity';
import { Interview } from '../entities/interview.entity';
import { JobPost } from '../entities/job-post.entity';
import { HrService } from '../hr.service';

const LIMIT = 500;

function candidate(jobId: number, label: string, status: CandidateStatus, applied_at: Date) {
  return {
    job_post_id: jobId, status, applied_at,
    name: `Ứng viên Test ${label}`,
    email: `test-${label}@example.com`,
    portal_token: label,
  };
}

describe('Recruitment caps and QC template assignments (PostgreSQL)', () => {
  jest.setTimeout(120_000);
  const schema = `intcaps2_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let app: INestApplication;
  let hr: HrService;
  let created = false;

  beforeAll(async () => {
    ds = new DataSource(buildDataSourceOptions(process.env, {
      schema, synchronize: false, migrationsRun: false,
      extra: { options: `-c search_path=${schema},public` },
    }));
    await ds.initialize();
    await ds.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public');
    await ds.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    await TenantContext.run({ tenantId: schema, schema }, () => ds.runMigrations());

    const moduleRef = await Test.createTestingModule({
      controllers: [QcTemplateAssignmentsController],
      providers: [
        HrService, QcTemplatesService,
        ...[Candidate, Interview, ds.getMetadata('qc_templates').target,
          ds.getMetadata('qc_template_assignments').target].map(entity => ({
          provide: getRepositoryToken(entity as Function),
          useValue: ds.getRepository(entity),
        })),
      ],
    }).useMocker(() => ({})).compile(); // Unused HR dependencies only.
    app = moduleRef.createNestApplication();
    await app.init();
    hr = moduleRef.get(HrService);
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      if (ds?.isInitialized) {
        try {
          if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
        } finally {
          await ds.destroy();
        }
      }
    }
  });

  it('retains older open candidates and fills only remaining slots with closed rows per job', async () => {
    const [a, b] = await ds.getRepository(JobPost).save([
      { title: 'Test A', slug: 'test-a' }, { title: 'Test B', slug: 'test-b' },
    ]);
    const repo = ds.getRepository(Candidate);
    const old = new Date('2020-01-01T00:00:00Z');
    const open = await repo.save([
      candidate(a.id, '01', CandidateStatus.NEW, old),
      candidate(a.id, '02', CandidateStatus.ASSESSED, old),
      candidate(b.id, '03', CandidateStatus.INTERVIEW_SCHEDULED, old),
    ]);
    const closed = Array.from({ length: LIMIT + 5 }, (_, i) =>
      candidate(a.id, `closed-${i}`, i % 2 ? CandidateStatus.HIRED : CandidateStatus.REJECTED,
        new Date(Date.UTC(2021, 0, 1, 0, i))));
    await repo.insert(closed);
    await repo.insert(candidate(b.id, 'other', CandidateStatus.HIRED, new Date('2022-01-01T00:00:00Z')));

    const all = await hr.findLimitedCandidates();
    expect(all).toMatchObject({ total: closed.length + open.length + 1, limit: LIMIT, truncated: true });
    expect(all.items).toHaveLength(LIMIT);
    expect(all.items.map(row => row.id)).toEqual(expect.arrayContaining(open.map(row => row.id)));
    const scoped = await hr.findLimitedCandidates(a.id);
    expect(scoped).toMatchObject({ total: closed.length + 2, limit: LIMIT, truncated: true });
    expect(scoped.items.every(row => row.job_post_id === a.id)).toBe(true);
    expect(scoped.items.map(row => row.email)).toEqual([
      ...closed.slice(-(LIMIT - 2)).reverse().map(row => row.email),
      open[1].email, open[0].email,
    ]);
  });

  it('keeps 00:30 VN today above the cap but drops 23:30 VN yesterday', async () => {
    const job = await ds.getRepository(JobPost).save({ title: 'Test C', slug: 'test-c' });
    const person = await ds.getRepository(Candidate).save(
      candidate(job.id, '04', CandidateStatus.NEW, new Date()),
    );
    const vnDate = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const midnight = Date.parse(`${vnDate}T00:00:00+07:00`);
    const slot = (minutes: number) => ({
      candidate_id: person.id, scheduled_at: new Date(midnight + minutes * 60_000),
    });
    // Fill the entire cap after today so no past interview can enter as history.
    const retained = [slot(0), slot(30), ...Array.from({ length: LIMIT }, (_, i) => slot(1440 + i))];
    await ds.getRepository(Interview).insert([slot(-30), ...retained]);
    const result = await hr.findLimitedInterviews(person.id);
    expect(result).toMatchObject({ total: retained.length + 1, limit: LIMIT, truncated: true });
    expect(result.items.map(row => row.scheduled_at)).toEqual(retained.map(row => row.scheduled_at));
  });

  it('GET /qc/template-assignments filters by template_id and returns all when omitted', async () => {
    const templates = ds.getRepository('qc_templates');
    const [a, b] = await templates.save(['A', 'B'].map(label => ({
      code: `TEST-${label}`, name: `Mẫu Test ${label}`, scope: 'PRODUCT',
      sampling_method: 'AQL', aql_major: 2.5, aql_minor: 4,
    })));
    const assignments = await ds.getRepository('qc_template_assignments').save(
      [a.id, b.id, a.id].map((template_id, i) => ({
        template_id, target_type: 'PRODUCT', target_id: i + 1,
      })),
    );
    const api = request(app.getHttpServer());
    const path = '/qc/template-assignments';
    const filtered = await api.get(path).query({ template_id: a.id }).expect(200);
    expect(filtered.body.map(row => row.id)).toEqual([assignments[0].id, assignments[2].id]);
    const all = await api.get(path).expect(200);
    expect(all.body.map(row => row.id)).toEqual(assignments.map(row => row.id));
  });
});
