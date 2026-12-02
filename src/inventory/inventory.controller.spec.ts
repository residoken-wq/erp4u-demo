import { InventoryController } from './inventory.controller';

describe('InventoryController.getUnlinkedIssues', () => {
  const getUnlinkedIssues = jest.fn();
  const controller = new InventoryController({ getUnlinkedIssues } as any);

  beforeEach(() => {
    jest.resetAllMocks();
    getUnlinkedIssues.mockResolvedValue([]);
  });

  it('delegates without supplierId when query is omitted', async () => {
    await expect(controller.getUnlinkedIssues('8', undefined)).resolves.toEqual([]);
    expect(getUnlinkedIssues).toHaveBeenCalledWith(8, undefined);
  });

  it('parses positive integer supplierId and delegates to service', async () => {
    await expect(controller.getUnlinkedIssues('8', '12')).resolves.toEqual([]);
    expect(getUnlinkedIssues).toHaveBeenCalledWith(8, 12);
  });

  it.each(['', '   ', '0', '-5', '1.5', 'abc', '1e2'])(
    'rejects invalid supplierId query %p with 400',
    async (badValue) => {
      await expect(controller.getUnlinkedIssues('8', badValue)).rejects.toMatchObject({ status: 400 });
      expect(getUnlinkedIssues).not.toHaveBeenCalled();
    },
  );
});
