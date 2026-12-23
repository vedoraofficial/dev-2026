import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ShiprocketService } from './shiprocket.service';
import { OrderStatus, PaymentMethod } from '../order/entity/order.entity';
import { ShipmentStatus } from './entity/shipment.entity';

describe('ShiprocketService.createAndAssignShipment', () => {
  let service: ShiprocketService;
  let mockOrderRepo: any;
  let mockShipmentRepo: any;
  let mockTxOrderRepo: any;
  let mockDataSource: any;
  let mockConfigService: any;
  const originalFetch = global.fetch;

  const baseOrder = {
    id: 45,
    userId: 10,
    quantity: 1,
    unitPrice: 120000,
    totalAmount: 120000,
    paymentMethod: PaymentMethod.WALLET,
    orderStatus: OrderStatus.CONFIRMED,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    user: {
      id: 10,
      name: 'Test Buyer',
      email: 'buyer@example.com',
      mobile: '+91 9876543210',
      profile: {
        addressLine1: '123 MG Road',
        addressLine2: 'Near Park',
        city: 'Pune',
        state: 'Maharashtra',
        pincode: '411001',
      },
    },
    product: { id: 2, name: 'Starter Kit' },
    shipment: null,
  };

  beforeEach(() => {
    mockOrderRepo = {
      findOne: vi.fn().mockResolvedValue({ ...baseOrder }),
    };

    mockShipmentRepo = {
      insert: vi.fn().mockResolvedValue({ identifiers: [{ id: 99 }] }),
      update: vi.fn().mockResolvedValue({}),
      findOneByOrFail: vi.fn().mockImplementation(async ({ id }) => ({
        id,
        orderId: 45,
        shiprocketOrderId: 'SR_NEW',
        shiprocketShipmentId: '1999999999',
        awbCode: 'AWB123456',
        courierName: 'Delhivery',
        currentStatus: ShipmentStatus.AWB_ASSIGNED,
      })),
    };

    mockTxOrderRepo = {
      update: vi.fn().mockResolvedValue({}),
    };

    mockDataSource = {
      transaction: vi.fn(async (cb: any) =>
        cb({
          getRepository: (entity: any) =>
            entity.name === 'Shipment' ? mockShipmentRepo : mockTxOrderRepo,
        }),
      ),
    };

    mockConfigService = {
      get: vi.fn((key: string) => {
        if (key === 'SHIPROCKET_EMAIL') return 'sr@example.com';
        if (key === 'SHIPROCKET_PASSWORD') return 'secret';
        if (key === 'SHIPROCKET_BASE_URL') return 'https://apiv2.shiprocket.in/v1/external';
        return null;
      }),
    };

    service = new ShiprocketService(
      mockDataSource,
      mockConfigService,
      mockShipmentRepo,
      mockOrderRepo,
    );
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('auto-recreates with a fresh order_id when Shiprocket returns a cancelled shipment on AWB assignment', async () => {
    const fetchMock = vi
      .fn()
      // 1. Auth
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ token: 'tok_123' }),
      })
      // 2. First create/adhoc -> returns old cancelled order #1723972030
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          order_id: 9001,
          shipment_id: 1723972030,
          status: 'NEW',
        }),
      })
      // 3. First AWB assign -> fails with "order is in cancelled state."
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ message: 'order is in cancelled state.', status_code: 500 }),
      })
      // 4. Retry create/adhoc with VED-ORD-45-R... -> returns fresh active order
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          order_id: 9002,
          shipment_id: 1999999999,
          status: 'NEW',
        }),
      })
      // 5. Retry AWB assign -> succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          awb_assign_status: 1,
          response: {
            data: {
              awb_code: 'AWB123456',
              courier_name: 'Delhivery',
              courier_company_id: 12,
            },
          },
        }),
      });

    global.fetch = fetchMock as any;

    const res = await service.createAndAssignShipment({ orderId: 45 });

    expect(fetchMock).toHaveBeenCalledTimes(5);
    const retryBody = JSON.parse(fetchMock.mock.calls[3][1].body);
    expect(retryBody.order_id).toMatch(/^VED-ORD-45-R\d+$/);
    expect(retryBody.billing_phone).toBe('9876543210');

    expect(mockShipmentRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 45,
        shiprocketOrderId: '9002',
        shiprocketShipmentId: '1999999999',
        awbCode: 'AWB123456',
        courierName: 'Delhivery',
        currentStatus: ShipmentStatus.AWB_ASSIGNED,
      }),
    );
    expect(mockTxOrderRepo.update).toHaveBeenCalledWith(45, {
      orderStatus: OrderStatus.SHIPPED,
    });
    expect(res.awbCode).toBe('AWB123456');
  });

  it('rejects cancelled Vedora orders before calling Shiprocket', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      ...baseOrder,
      orderStatus: OrderStatus.CANCELLED,
    });

    await expect(service.createAndAssignShipment({ orderId: 45 })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('returns awbError when AWB assignment fails for non-cancelled reasons (e.g. wallet balance)', async () => {
    mockShipmentRepo.findOneByOrFail.mockResolvedValue({
      id: 99,
      orderId: 45,
      shiprocketOrderId: '9003',
      shiprocketShipmentId: '1888888888',
      awbCode: null,
      courierName: null,
      currentStatus: ShipmentStatus.NEW,
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ token: 'tok_123' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ order_id: 9003, shipment_id: 1888888888, status: 'NEW' }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ message: 'Insufficient wallet balance.' }),
      });

    global.fetch = fetchMock as any;

    const res = await service.createAndAssignShipment({ orderId: 45 });

    expect(mockTxOrderRepo.update).toHaveBeenCalledWith(45, {
      orderStatus: OrderStatus.PROCESSING,
    });
    expect(res.awbCode).toBeNull();
    expect(res.awbError).toBe('Insufficient wallet balance.');
  });
});
