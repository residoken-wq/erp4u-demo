import { HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { EntitlementGuard } from '../../common/packages/entitlement.guard';
import { PackageKey } from '../../common/packages/package.registry';
import { UploadController } from '../upload.controller';

describe('UploadController package requirements', () => {
  const isEnabled = jest.fn();
  const guard = new EntitlementGuard(new Reflector(), {
    isEnabled, getLimits: jest.fn(), list: jest.fn(),
  });

  function check(handler: keyof UploadController) {
    return guard.canActivate(new ExecutionContextHost(
      [], UploadController, UploadController.prototype[handler],
    ));
  }

  beforeEach(() => {
    isEnabled.mockReset().mockResolvedValue(false);
  });

  it('blocks the shared sales preview and import handler without SALES', async () => {
    await expect(check('uploadSales')).rejects.toMatchObject({
      status: HttpStatus.PAYMENT_REQUIRED,
      response: { code: 'PACKAGE_REQUIRED', package: PackageKey.SALES },
    });
  });

  it('allows the sales handler with SALES', async () => {
    isEnabled.mockResolvedValue(true);
    await expect(check('uploadSales')).resolves.toBe(true);
    expect(isEnabled).toHaveBeenCalledWith(PackageKey.SALES);
  });

  it.each(['uploadFile', 'uploadImage'] as const)('keeps %s in CORE', async handler => {
    await expect(check(handler)).resolves.toBe(true);
    expect(isEnabled).not.toHaveBeenCalled();
  });
});
