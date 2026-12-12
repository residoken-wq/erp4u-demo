import * as fs from 'fs';
import { HrReviewQuestionsSeedService } from '../hr-review-questions-seed.service';
import * as assetPathUtil from '../../common/utils/asset-path.util';

describe('HrReviewQuestionsSeedService', () => {
  const createRepo = () => ({
    count: jest.fn(),
    create: jest.fn((dto) => ({ ...dto })),
    save: jest.fn(async (entity) => ({ id: 1, ...entity })),
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('skips seeding when review questions already exist', async () => {
    const repo = createRepo();
    repo.count.mockResolvedValue(5);
    const existsSpy = jest.spyOn(fs, 'existsSync');

    const service = new HrReviewQuestionsSeedService(repo as any);
    await service.seed();

    expect(repo.count).toHaveBeenCalledTimes(1);
    expect(existsSpy).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('seeds questions when table is empty and asset JSON is a non-empty array', async () => {
    const repo = createRepo();
    repo.count.mockResolvedValue(0);
    jest.spyOn(assetPathUtil, 'resolveCoreAsset').mockReturnValue('/fake/parsed_questions.json');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(
      JSON.stringify([
        { content: 'Câu hỏi mẫu Test 01', category: 'Kỹ năng', type: 'TEXT' },
        { content: 'Câu hỏi mẫu Test 02', category: 'Thái độ', type: 'RATING' },
      ]),
    );

    const service = new HrReviewQuestionsSeedService(repo as any);
    await service.seed();

    expect(repo.create).toHaveBeenCalledTimes(2);
    expect(repo.create).toHaveBeenNthCalledWith(1, {
      content: 'Câu hỏi mẫu Test 01',
      category: 'Kỹ năng',
      type: 'TEXT',
    });
    expect(repo.save).toHaveBeenCalledTimes(2);
  });

  it('skips gracefully when asset file does not exist', async () => {
    const repo = createRepo();
    repo.count.mockResolvedValue(0);
    jest.spyOn(assetPathUtil, 'resolveCoreAsset').mockReturnValue('/missing/parsed_questions.json');
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    const readSpy = jest.spyOn(fs, 'readFileSync');

    const service = new HrReviewQuestionsSeedService(repo as any);
    await service.seed();

    expect(readSpy).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('does nothing when parsed JSON is empty or not an array', async () => {
    const repo = createRepo();
    repo.count.mockResolvedValue(0);
    jest.spyOn(assetPathUtil, 'resolveCoreAsset').mockReturnValue('/fake/parsed_questions.json');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue('[]');

    const service = new HrReviewQuestionsSeedService(repo as any);
    await service.seed();

    expect(repo.save).not.toHaveBeenCalled();
  });

  it('rethrows error when repository or JSON parsing fails', async () => {
    const repo = createRepo();
    repo.count.mockRejectedValue(new Error('DB connection failed'));

    const service = new HrReviewQuestionsSeedService(repo as any);
    await expect(service.seed()).rejects.toThrow('DB connection failed');
  });
});
