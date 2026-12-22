import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PlanningService } from '../planning.service';

describe('PlanningService.requestAdditionalMaterial', () => {
  const request = { material_id: 7, requested_qty: 2, note: 'Thiếu vải' };

  function setup(plan: any = { id: 2, mrp_data: null, material_requirements: [] }) {
    const requirements = {
      findOne: jest.fn(),
      create: jest.fn(row => row),
      save: jest.fn(async row => row),
    };
    const plans = {
      findOne: jest.fn().mockResolvedValue(plan),
      manager: { getRepository: () => requirements },
      save: jest.fn(),
    };
    const components = jest.fn().mockResolvedValue([
      { child_product: { id: 7, sku: 'DEMO-BTP', name: 'BTP Demo', product_type: 'SEMI_FINISHED' }, quantity: '1.50' },
    ]);
    const orders = { manager: { find: components }, find: jest.fn().mockResolvedValue([
      { items: [{ product_id: 10, product: { sku: 'DEMO-01' }, quantity: 3, pfo_id: 2 }] },
    ]) };
    const products = { getBomByProductSku: jest.fn().mockResolvedValue([
      { material: { id: 7, code: 'NL07', name: 'Vải Demo' }, quantity: '2.0000' },
    ]) };
    const service = new PlanningService(...[
      plans, {}, {}, {}, orders, {}, {}, products, {}, {}, {},
    ] as unknown as ConstructorParameters<typeof PlanningService>);
    return { service, plans, requirements, orders, components };
  }

  it('uses the outsourcing BOM when S04 has no saved requirements or MRP', async () => {
    const { service, requirements, orders } = setup();
    await service.requestAdditionalMaterial(2, request);
    expect(orders.find).toHaveBeenCalledWith(expect.objectContaining({
      where: { pfo_id: 2, type: 'OUTSOURCING' },
    }));
    expect(requirements.save).toHaveBeenCalledWith(expect.objectContaining({
      pfo_id: 2, material_id: 7, planned_quantity: 8, actual_order_quantity: 8,
      note: 'Bổ sung: 2 - Thiếu vải',
    }));
  });

  it('uses the outsourcing component even after an NPL request with the same numeric ID', async () => {
    const material = { material_id: 7, planned_quantity: 8 };
    const { service, requirements, components } = setup({ id: 2, mrp_data: null, material_requirements: [material] });
    await service.requestAdditionalMaterial(2, { product_id: 7, requested_qty: 2, note: 'Thiếu BTP' });
    expect(components).toHaveBeenCalledWith('ProductComponent', {
      where: { parent_product: { id: 10 }, child_product: { id: 7 } }, relations: ['child_product'],
    });
    expect(requirements.save).toHaveBeenCalledWith({
      pfo_id: 2, product_id: 7, material_code: 'DEMO-BTP', material_name: 'BTP Demo',
      planned_quantity: 6.5, actual_order_quantity: 6.5, note: 'Bổ sung: 2 - Thiếu BTP',
    });
    expect(material.planned_quantity).toBe(8);
  });

  it('updates saved BTP quantities and notes without changing NPL rows', async () => {
    const product = { product_id: 7, planned_quantity: 6, actual_order_quantity: 4, note: 'Demo' };
    const material = { material_id: 7, net_requirement: 3 };
    const { service, requirements, plans, orders } = setup({
      id: 2, material_requirements: [product],
      mrp_data: JSON.stringify([material, { product_id: 7, gross_requirement: 6, net_requirement: 4 }]),
    });
    const result = await service.requestAdditionalMaterial(2, { product_id: 7, quantity: 2, note: 'Thiếu' });
    expect(requirements.save).toHaveBeenCalledWith({
      product_id: 7, planned_quantity: 8, actual_order_quantity: 6, note: 'Demo | Bổ sung: 2 - Thiếu',
    });
    expect(result.mrp_data).toEqual([material, {
      product_id: 7, gross_requirement: 8, net_requirement: 6, note: 'Bổ sung: 2 - Thiếu',
    }]);
    expect(plans.save).toHaveBeenCalledTimes(1);
    expect(orders.find).not.toHaveBeenCalled();
  });

  it.each([{}, { material_id: 7, product_id: 7 }, { product_id: -1 }, { product_id: 1.5 }])(
    'rejects missing, ambiguous or invalid IDs %p', async ids => {
      const { service, plans } = setup();
      await expect(service.requestAdditionalMaterial(2, { ...ids, requested_qty: 2 }))
        .rejects.toThrow(BadRequestException);
      expect(plans.findOne).not.toHaveBeenCalled();
    },
  );

  it('returns 400 for a BTP outside the outsourcing components', async () => {
    const { service, requirements, components } = setup();
    components.mockResolvedValue([]);
    await expect(service.requestAdditionalMaterial(2, { product_id: 9, requested_qty: 2 }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('Bán thành phẩm này không nằm trong định mức') });
    expect(requirements.save).not.toHaveBeenCalled();
  });

  it('returns 404 for a missing PFO', async () => {
    await expect(setup(null).service.requestAdditionalMaterial(2, request)).rejects.toThrow(NotFoundException);
  });

  it('rejects materials outside the BOM without saving', async () => {
    const { service, requirements } = setup();
    await expect(service.requestAdditionalMaterial(2, { ...request, material_id: 9 }))
      .rejects.toThrow('NPL này không nằm trong định mức');
    expect(requirements.save).not.toHaveBeenCalled();
  });

  it.each([undefined, null, 'abc', 1.5, 2147483648])('rejects material_id=%p before querying integer columns', async material_id => {
    const { service, plans } = setup();
    await expect(service.requestAdditionalMaterial(2, { ...request, material_id } as any))
      .rejects.toThrow(BadRequestException);
    expect(plans.findOne).not.toHaveBeenCalled();
  });

  it('skips null MRP entries instead of throwing TypeError', async () => {
    const { service } = setup({ id: 2, mrp_data: [null, { material_id: 7, net_requirement: 6 }] });
    const result = await service.requestAdditionalMaterial(2, request);
    expect(result.mrp_data[1].net_requirement).toBe(8);
  });

  it('rejects malformed MRP quantities before writing either source', async () => {
    const { service, plans, requirements } = setup({
      id: 2, mrp_data: [{ material_id: 7, net_requirement: 'invalid' }],
      material_requirements: [{ material_id: 7, planned_quantity: 6 }],
    });
    await expect(service.requestAdditionalMaterial(2, request)).rejects.toThrow(BadRequestException);
    expect(requirements.save).not.toHaveBeenCalled();
    expect(plans.save).not.toHaveBeenCalled();
  });

  it('does not override a saved PFO requirement list with the product BOM', async () => {
    const { service, orders } = setup({ id: 2, mrp_data: null, material_requirements: [{ material_id: 8 }] });
    await expect(service.requestAdditionalMaterial(2, request)).rejects.toThrow(BadRequestException);
    expect(orders.find).not.toHaveBeenCalled();
  });
});
