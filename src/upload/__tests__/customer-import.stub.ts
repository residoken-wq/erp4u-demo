import { emailQuery } from '../../customers/__tests__/email-query.stub';

export function customerImportManager(query = emailQuery()) {
  const portalAuth = { delete: jest.fn() };
  return { createQueryBuilder: () => query, getRepository: () => portalAuth };
}
