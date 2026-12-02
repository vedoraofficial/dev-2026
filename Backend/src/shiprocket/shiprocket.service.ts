import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Shipment, ShipmentStatus, TrackingActivity } from './entity/shipment.entity';
import { Order, OrderStatus } from '../order/entity/order.entity';
import { CreateShipmentDto } from './dto/create-shipment.dto';
import {
  OrderTrackingResponseDto,
  TrackingActivityDto,
  TrackingStepper,
} from './dto/tracking-response.dto';

@Injectable()
export class ShiprocketService {
  private readonly logger = new Logger(ShiprocketService.name);

  private readonly email: string;
  private readonly password: string;
  private readonly baseUrl: string;

  // In-memory token cache
  private cachedToken: string | null = null;
  private tokenExpiresAt: number = 0;

  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    @InjectRepository(Shipment)
    private readonly shipmentRepo: Repository<Shipment>,
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
  ) {
    this.email = this.configService.get<string>('SHIPROCKET_EMAIL') || '';
    this.password = this.configService.get<string>('SHIPROCKET_PASSWORD') || '';
    this.baseUrl =
      this.configService.get<string>('SHIPROCKET_BASE_URL') ||
      'https://apiv2.shiprocket.in/v1/external';
  }

  /**
   * Generates or retrieves cached Bearer Token from Shiprocket
   */
  async getAuthToken(): Promise<string> {
    const now = Date.now();
    // Return cached token if valid for at least 5 more minutes
    if (this.cachedToken && this.tokenExpiresAt > now + 300000) {
      return this.cachedToken;
    }

    if (!this.email || !this.password) {
      this.logger.warn(
        'Shiprocket credentials (SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD) are not set in .env. Real API calls will fail.',
      );
      throw new BadRequestException(
        'Shiprocket credentials are not configured in system environment.',
      );
    }

    try {
      this.logger.log('Authenticating with Shiprocket API...');
      const response = await fetch(`${this.baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: this.email,
          password: this.password,
        }),
      });

      const data = await response.json();
      if (!response.ok || !data.token) {
        this.logger.error(`Shiprocket auth failed: ${JSON.stringify(data)}`);
        throw new BadRequestException(
          data.message || 'Failed to authenticate with Shiprocket API.',
        );
      }

      const token: string = data.token;
      this.cachedToken = token;
      // Shiprocket token valid for 10 days, refresh in 9 days
      this.tokenExpiresAt = now + 9 * 24 * 60 * 60 * 1000;
      this.logger.log('Shiprocket token successfully acquired and cached.');
      return token;
    } catch (error: any) {
      this.logger.error(`Shiprocket auth error: ${error.message}`);
      throw new InternalServerErrorException(
        error.message || 'Error communicating with Shiprocket auth server.',
      );
    }
  }

  /**
   * Normalizes phone number to 10 digits for Shiprocket India shipments
   */
  private normalizeIndianPhone(phone?: string | null): string {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length > 10 ? digits.slice(-10) : digits;
  }

  /**
   * Calls Shiprocket /orders/create/adhoc and extracts order/shipment IDs and cancelled state
   */
  private async postShiprocketAdhocOrder(
    token: string,
    orderPayload: Record<string, any>,
  ): Promise<{ createData: any; srOrderId: string; srShipmentId: string; isCancelled: boolean }> {
    this.logger.log(`Creating Shiprocket order for ${orderPayload.order_id}...`);
    const createRes = await fetch(`${this.baseUrl}/orders/create/adhoc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(orderPayload),
    });

    if (createRes.status === 401) {
      this.cachedToken = null;
      this.tokenExpiresAt = 0;
    }

    const createData = await createRes.json();
    if (!createRes.ok || !createData.order_id) {
      this.logger.error(`Shiprocket order create error: ${JSON.stringify(createData)}`);
      throw new BadRequestException(
        createData.message || 'Failed to create order in Shiprocket.',
      );
    }

    const srOrderId = String(createData.order_id);
    const srShipmentId = String(createData.shipment_id);
    const srStatus = String(createData.status || '').toUpperCase();
    const isCancelled = srStatus.includes('CANCEL') || Number(createData.status_code) === 5;

    this.logger.log(
      `Shiprocket order ${orderPayload.order_id} -> order_id=${srOrderId}, shipment_id=${srShipmentId}, status=${createData.status ?? 'N/A'}`,
    );

    return { createData, srOrderId, srShipmentId, isCancelled };
  }

  /**
   * Calls Shiprocket /courier/assign/awb and extracts AWB or error details
   */
  private async requestAwbAssignment(
    token: string,
    srShipmentId: string,
    courierId?: number,
  ): Promise<{
    awbCode: string | null;
    courierName: string | null;
    courierCompanyId: number | null;
    errorMessage: string | null;
    isCancelled: boolean;
  }> {
    let awbCode: string | null = null;
    let courierName: string | null = null;
    let courierCompanyId: number | null = courierId || null;
    let errorMessage: string | null = null;

    try {
      this.logger.log(`Assigning AWB for Shiprocket shipment #${srShipmentId}...`);
      const awbPayload: any = { shipment_id: srShipmentId };
      if (courierId) awbPayload.courier_id = courierId;

      const awbRes = await fetch(`${this.baseUrl}/courier/assign/awb`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(awbPayload),
      });

      const awbData = await awbRes.json();
      if (awbRes.ok && awbData.response?.data?.awb_code) {
        awbCode = String(awbData.response.data.awb_code);
        courierName = awbData.response.data.courier_name || null;
        courierCompanyId = awbData.response.data.courier_company_id || courierCompanyId;
      } else {
        errorMessage =
          awbData?.response?.data?.awb_assign_error ||
          awbData?.message ||
          (!awbRes.ok ? `HTTP ${awbRes.status}` : 'Courier auto-assignment did not return an AWB.');
        this.logger.warn(`AWB auto-assignment response: ${JSON.stringify(awbData)}`);
      }
    } catch (awbErr: any) {
      errorMessage = awbErr.message || 'AWB assignment request failed.';
      this.logger.warn(`AWB assignment warning: ${errorMessage}`);
    }

    const isCancelled = String(errorMessage || '').toLowerCase().includes('cancel');
    return { awbCode, courierName, courierCompanyId, errorMessage, isCancelled };
  }

  /**
   * Creates an Adhoc Order in Shiprocket and generates AWB courier assignment
   */
  async createAndAssignShipment(dto: CreateShipmentDto): Promise<Shipment & { awbError?: string | null }> {
    const order = await this.orderRepo.findOne({
      where: { id: dto.orderId },
      relations: {
        user: { profile: true },
        product: true,
        shipment: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order #${dto.orderId} not found.`);
    }

    if (order.orderStatus === OrderStatus.CANCELLED) {
      throw new BadRequestException(`Order #${dto.orderId} is cancelled and cannot be shipped.`);
    }

    if (order.shipment && order.shipment.awbCode) {
      throw new BadRequestException(
        `Shipment already exists for Order #${dto.orderId} with AWB: ${order.shipment.awbCode}`,
      );
    }

    const profile = order.user?.profile;

    // The joining order can ship somewhere other than the buyer's own (billing) address — set at
    // registration time (see RegisterWithOrderDto.shipping*). Falls back to the billing address.
    const hasCustomShipping = !!(
      order.shippingAddressLine1 &&
      order.shippingCity &&
      order.shippingState &&
      order.shippingPincode
    );
    const hasProfileAddress = !!(
      profile?.addressLine1 &&
      profile?.pincode &&
      profile?.city &&
      profile?.state
    );

    if (!hasCustomShipping && !hasProfileAddress) {
      throw new BadRequestException(
        'Customer address details (addressLine1, city, state, pincode) are missing from their profile. Cannot create shipment.',
      );
    }

    const token = await this.getAuthToken();
    const pickupLocation =
      this.configService.get<string>('SHIPROCKET_PICKUP_LOCATION')?.trim() || 'Primary';

    const billingAddress = hasProfileAddress ? profile!.addressLine1 : order.shippingAddressLine1!;
    const billingAddress2 = hasProfileAddress
      ? profile!.addressLine2 || ''
      : [order.shippingLandmark, order.shippingArea].filter(Boolean).join(', ');
    const billingCity = hasProfileAddress ? profile!.city : order.shippingCity!;
    const billingPincode = hasProfileAddress ? profile!.pincode : order.shippingPincode!;
    const billingState = hasProfileAddress ? profile!.state : order.shippingState!;
    const billingPhone = this.normalizeIndianPhone(order.user.mobile || order.shippingMobile);

    // 1. Create Order in Shiprocket
    const orderDate = new Date(order.createdAt).toISOString().replace('T', ' ').substring(0, 19);
    const orderPayload: Record<string, any> = {
      order_id: `VED-ORD-${order.id}`,
      order_date: orderDate,
      pickup_location: pickupLocation,
      billing_customer_name: order.user.name,
      billing_last_name: '',
      billing_address: billingAddress,
      billing_address_2: billingAddress2,
      billing_city: billingCity,
      billing_pincode: billingPincode,
      billing_state: billingState,
      billing_country: 'India',
      billing_email: order.user.email,
      billing_phone: billingPhone,
      shipping_is_billing: !hasCustomShipping || !hasProfileAddress,
      ...(hasCustomShipping && hasProfileAddress
        ? {
            shipping_customer_name: order.shippingName || order.user.name,
            shipping_last_name: '',
            shipping_address: order.shippingAddressLine1,
            shipping_address_2: [order.shippingLandmark, order.shippingArea].filter(Boolean).join(', '),
            shipping_city: order.shippingCity,
            shipping_pincode: order.shippingPincode,
            shipping_state: order.shippingState,
            shipping_country: 'India',
            shipping_email: order.user.email,
            shipping_phone: this.normalizeIndianPhone(order.shippingMobile || order.user.mobile),
          }
        : {}),
      order_items: [
        {
          name: order.product.name,
          sku: `PROD-${order.product.id}`,
          units: order.quantity,
          selling_price: Math.max(1, Math.round(Number(order.unitPrice) / 100)),
          discount: 0,
          tax: 0,
        },
      ],
      payment_method: order.paymentMethod === 'CASH' ? 'COD' : 'Prepaid',
      sub_total: Math.max(1, Math.round(Number(order.totalAmount) / 100)),
      length: dto.length || 10,
      breadth: dto.breadth || 10,
      height: dto.height || 10,
      weight: dto.weight || 0.5,
    };

    let { srOrderId, srShipmentId, isCancelled } = await this.postShiprocketAdhocOrder(
      token,
      orderPayload,
    );

    // 2. Generate AWB (skip initial AWB call if Shiprocket already flagged the order as cancelled)
    let awbResult = isCancelled
      ? {
          awbCode: null,
          courierName: null,
          courierCompanyId: dto.courierId || null,
          errorMessage: 'order is in cancelled state.',
          isCancelled: true,
        }
      : await this.requestAwbAssignment(token, srShipmentId, dto.courierId);

    // Shiprocket channel order IDs (e.g. VED-ORD-45) cannot be un-cancelled once cancelled on
    // Shiprocket's side; calling /orders/create/adhoc again with the same order_id returns the
    // dead cancelled shipment. Re-create with a fresh unique suffix so the order appears as a new
    // active order in Shiprocket and can be assigned a courier.
    if (awbResult.isCancelled) {
      const retryChannelOrderId = `VED-ORD-${order.id}-R${Date.now().toString().slice(-6)}`;
      this.logger.warn(
        `Shiprocket order ${orderPayload.order_id} (shipment #${srShipmentId}) is in cancelled state. ` +
          `Creating fresh Shiprocket order ${retryChannelOrderId}...`,
      );
      orderPayload.order_id = retryChannelOrderId;
      const retryCreate = await this.postShiprocketAdhocOrder(token, orderPayload);
      srOrderId = retryCreate.srOrderId;
      srShipmentId = retryCreate.srShipmentId;

      if (!retryCreate.isCancelled) {
        awbResult = await this.requestAwbAssignment(token, srShipmentId, dto.courierId);
      }
    }

    const { awbCode, courierName, courierCompanyId, errorMessage } = awbResult;

    // 3. Save Shipment + update Order status together — both or neither, so a crash mid-save
    // (e.g. the dev server hot-reloading) can never leave the AWB saved but the order status stale.
    // Plain .update()/.insert() with column values only — Shipment's `order` is a @JoinColumn
    // relation, and TypeORM's save() resolves order_id from that relation object rather than the
    // plain orderId column; an entity eager-loaded outside this transaction can carry a stale/unset
    // relation and save() would then null out order_id on an existing row. Bypassing save() avoids
    // that resolution entirely.
    const shipmentColumns = {
      shiprocketOrderId: srOrderId,
      shiprocketShipmentId: srShipmentId,
      awbCode,
      courierName,
      courierCompanyId,
      currentStatus: awbCode ? ShipmentStatus.AWB_ASSIGNED : ShipmentStatus.NEW,
      trackingUrl: awbCode ? `https://shiprocket.co/tracking/${awbCode}` : null,
    };

    const savedShipment = await this.dataSource.transaction(async (manager) => {
      const shipmentRepo = manager.getRepository(Shipment);
      let shipmentId = order.shipment?.id;

      if (shipmentId) {
        await shipmentRepo.update(shipmentId, shipmentColumns);
      } else {
        const inserted = await shipmentRepo.insert({ orderId: order.id, ...shipmentColumns });
        shipmentId = inserted.identifiers[0].id;
      }

      // Update Order status to SHIPPED or PROCESSING
      await manager
        .getRepository(Order)
        .update(order.id, { orderStatus: awbCode ? OrderStatus.SHIPPED : OrderStatus.PROCESSING });

      return (await shipmentRepo.findOneByOrFail({ id: shipmentId })) as Shipment;
    });

    if (!awbCode && errorMessage) {
      return Object.assign(savedShipment, { awbError: errorMessage });
    }
    return savedShipment;
  }

  /**
   * Fetches real-time tracking data by AWB code from Shiprocket API and updates local DB
   */
  async syncTrackingByAwb(awbCode: string): Promise<Shipment | null> {
    const shipment = await this.shipmentRepo.findOne({
      where: { awbCode },
      relations: { order: true },
    });

    if (!shipment) {
      this.logger.warn(`Shipment with AWB ${awbCode} not found in database.`);
      return null;
    }

    const token = await this.getAuthToken();
    try {
      this.logger.log(`Fetching live tracking for AWB: ${awbCode}...`);
      const response = await fetch(`${this.baseUrl}/courier/track/awb/${awbCode}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();
      if (!response.ok || !data.tracking_data) {
        this.logger.warn(`Live tracking fetch returned: ${JSON.stringify(data)}`);
        return shipment;
      }

      const trackingData = data.tracking_data;
      const track = trackingData.shipment_track?.[0];
      const rawActivities = trackingData.shipment_track_activities || [];

      if (track) {
        shipment.courierName = track.courier_name || shipment.courierName;
        shipment.currentStatus = this.normalizeStatus(track.current_status);
        shipment.currentLocation = track.destination || shipment.currentLocation;
        if (track.edd) {
          shipment.etd = new Date(track.edd);
        }
      }

      if (rawActivities.length > 0) {
        const parsedActivities: TrackingActivity[] = rawActivities.map((act: any) => ({
          date: act.date || '',
          status: act.status || '',
          activity: act.activity || '',
          location: act.location || '',
          srStatus: String(act['sr-status'] || ''),
        }));
        shipment.activities = parsedActivities;
        if (parsedActivities[0]?.location) {
          shipment.currentLocation = parsedActivities[0].location;
        }
      }

      const updatedShipment = await this.shipmentRepo.save(shipment);

      // Synchronize Order status
      if (shipment.order) {
        if (shipment.currentStatus === ShipmentStatus.DELIVERED) {
          shipment.order.orderStatus = OrderStatus.DELIVERED;
          await this.orderRepo.save(shipment.order);
        } else if (shipment.currentStatus === ShipmentStatus.RTO_DELIVERED) {
          shipment.order.orderStatus = OrderStatus.RTO;
          await this.orderRepo.save(shipment.order);
        }
      }

      return updatedShipment;
    } catch (error: any) {
      this.logger.error(`Error syncing tracking for AWB ${awbCode}: ${error.message}`);
      return shipment;
    }
  }

  /**
   * Processes incoming Shiprocket tracking webhook
   */
  async processWebhook(payload: any): Promise<{ received: boolean }> {
    this.logger.log(`Received Shiprocket Webhook: ${JSON.stringify(payload)}`);

    const awb = payload.awb || payload.awb_code;
    const shipmentId = payload.shipment_id;

    if (!awb && !shipmentId) {
      this.logger.warn('Webhook payload missing awb and shipment_id');
      return { received: false };
    }

    let shipment: Shipment | null = null;
    if (awb) {
      shipment = await this.shipmentRepo.findOne({
        where: { awbCode: String(awb) },
        relations: { order: true },
      });
    }
    if (!shipment && shipmentId) {
      shipment = await this.shipmentRepo.findOne({
        where: { shiprocketShipmentId: String(shipmentId) },
        relations: { order: true },
      });
    }

    if (!shipment) {
      this.logger.warn(`No shipment found matching webhook AWB: ${awb} / ShipmentID: ${shipmentId}`);
      return { received: true };
    }

    const rawStatus = payload.current_status || payload.status;
    if (rawStatus) {
      shipment.currentStatus = this.normalizeStatus(rawStatus);
    }

    if (payload.courier_name) {
      shipment.courierName = payload.courier_name;
    }
    if (payload.etd) {
      shipment.etd = new Date(payload.etd);
    }
    if (payload.location) {
      shipment.currentLocation = payload.location;
    }

    // Process scans / activities
    const rawScans = payload.scans || payload.activities || [];
    if (Array.isArray(rawScans) && rawScans.length > 0) {
      const newActivities: TrackingActivity[] = rawScans.map((scan: any) => ({
        date: scan.date || new Date().toISOString(),
        status: scan.status || rawStatus || '',
        activity: scan.activity || scan.status_details || '',
        location: scan.location || '',
      }));
      shipment.activities = newActivities;
    }

    await this.shipmentRepo.save(shipment);

    // Update parent order status
    if (shipment.order) {
      if (shipment.currentStatus === ShipmentStatus.DELIVERED) {
        shipment.order.orderStatus = OrderStatus.DELIVERED;
        await this.orderRepo.save(shipment.order);
      } else if (shipment.currentStatus === ShipmentStatus.RTO_DELIVERED) {
        shipment.order.orderStatus = OrderStatus.RTO;
        await this.orderRepo.save(shipment.order);
      }
    }

    return { received: true };
  }

  /**
   * Customer tracking view: returns formatted timeline and stepper for an Order
   */
  async getOrderTracking(
    orderId: number,
    userId?: number,
    isAdmin: boolean = false,
  ): Promise<OrderTrackingResponseDto> {
    const order = await this.orderRepo.findOne({
      where: { id: orderId },
      relations: { shipment: true },
    });

    if (!order) {
      throw new NotFoundException(`Order #${orderId} not found.`);
    }

    if (userId && !isAdmin && order.userId !== userId) {
      throw new ForbiddenException('You do not have permission to view tracking for this order.');
    }

    let shipment = order.shipment;

    // If shipment has AWB, check if we should refresh live data
    if (shipment && shipment.awbCode) {
      const lastUpdated = new Date(shipment.updatedAt).getTime();
      const isStale = Date.now() - lastUpdated > 30 * 60 * 1000; // 30 minutes
      const isNotFinal =
        shipment.currentStatus !== ShipmentStatus.DELIVERED &&
        shipment.currentStatus !== ShipmentStatus.CANCELLED;

      if (isStale && isNotFinal) {
        // Refresh asynchronously or synchronously
        const refreshed = await this.syncTrackingByAwb(shipment.awbCode);
        if (refreshed) shipment = refreshed;
      }
    }

    const currentStatus = shipment?.currentStatus || order.orderStatus;
    const stepper = this.calculateStepper(order, shipment);
    const activities: TrackingActivityDto[] = (shipment?.activities || []).map((a) => ({
      date: a.date,
      status: a.status,
      activity: a.activity,
      location: a.location,
    }));

    return {
      orderId: order.id,
      awbCode: shipment?.awbCode || null,
      courierName: shipment?.courierName || null,
      currentStatus,
      estimatedDeliveryDate: shipment?.etd ? shipment.etd.toISOString() : null,
      currentLocation: shipment?.currentLocation || null,
      trackingUrl: shipment?.trackingUrl || null,
      stepper,
      activities,
      lastSyncedAt: shipment?.updatedAt ? shipment.updatedAt.toISOString() : order.updatedAt.toISOString(),
    };
  }

  /**
   * Public tracking by AWB code
   */
  async getPublicTracking(awbCode: string): Promise<OrderTrackingResponseDto> {
    let shipment = await this.shipmentRepo.findOne({
      where: { awbCode },
      relations: { order: true },
    });

    if (!shipment) {
      // Try to query Shiprocket directly if not in DB
      shipment = await this.syncTrackingByAwb(awbCode);
      if (!shipment) {
        throw new NotFoundException(`No shipment found with AWB: ${awbCode}`);
      }
    }

    return this.getOrderTracking(shipment.orderId, undefined, true);
  }

  /**
   * Helper to normalize raw courier status strings into uniform enum
   */
  private normalizeStatus(rawStatus?: string): string {
    if (!rawStatus) return ShipmentStatus.NEW;
    const s = rawStatus.toUpperCase().trim();

    if (s.includes('DELIVERED') && !s.includes('OUT') && !s.includes('RTO')) return ShipmentStatus.DELIVERED;
    if (s.includes('OUT FOR DELIVERY') || s.includes('OFD')) return ShipmentStatus.OUT_FOR_DELIVERY;
    if (s.includes('IN TRANSIT') || s.includes('TRANSIT') || s.includes('REACHED')) return ShipmentStatus.IN_TRANSIT;
    if (s.includes('PICKED UP') || s.includes('PICKEDUP')) return ShipmentStatus.PICKED_UP;
    if (s.includes('PICKUP SCHEDULED')) return ShipmentStatus.PICKUP_SCHEDULED;
    if (s.includes('AWB ASSIGNED') || s.includes('ASSIGNED')) return ShipmentStatus.AWB_ASSIGNED;
    if (s.includes('RTO DELIVERED')) return ShipmentStatus.RTO_DELIVERED;
    if (s.includes('RTO')) return ShipmentStatus.RTO_INITIATED;
    if (s.includes('CANCEL')) return ShipmentStatus.CANCELLED;
    if (s.includes('LOST')) return ShipmentStatus.LOST;

    return s;
  }

  /**
   * Generates completed/timestamp flags for UI progress bars
   */
  private calculateStepper(order: Order, shipment?: Shipment | null): TrackingStepper {
    const status = (shipment?.currentStatus || order.orderStatus).toUpperCase();
    const orderCreatedAt = order.createdAt ? new Date(order.createdAt).toISOString() : null;
    const shipmentCreatedAt = shipment?.createdAt ? new Date(shipment.createdAt).toISOString() : null;
    const updatedAt = shipment?.updatedAt ? new Date(shipment.updatedAt).toISOString() : null;

    const isShipped = [
      ShipmentStatus.AWB_ASSIGNED,
      ShipmentStatus.PICKUP_SCHEDULED,
      ShipmentStatus.PICKED_UP,
      ShipmentStatus.IN_TRANSIT,
      ShipmentStatus.OUT_FOR_DELIVERY,
      ShipmentStatus.DELIVERED,
      OrderStatus.SHIPPED,
    ].some((st) => status.includes(st));

    const isInTransit = [
      ShipmentStatus.IN_TRANSIT,
      ShipmentStatus.OUT_FOR_DELIVERY,
      ShipmentStatus.DELIVERED,
    ].some((st) => status.includes(st));

    const isOutForDelivery = [
      ShipmentStatus.OUT_FOR_DELIVERY,
      ShipmentStatus.DELIVERED,
    ].some((st) => status.includes(st));

    const isDelivered = status === ShipmentStatus.DELIVERED || order.orderStatus === OrderStatus.DELIVERED;

    return {
      orderPlaced: {
        completed: true,
        timestamp: orderCreatedAt,
      },
      processing: {
        completed: order.orderStatus !== OrderStatus.PENDING,
        timestamp: orderCreatedAt,
      },
      shipped: {
        completed: isShipped,
        timestamp: isShipped ? shipmentCreatedAt : null,
      },
      inTransit: {
        completed: isInTransit,
        timestamp: isInTransit ? updatedAt : null,
      },
      outForDelivery: {
        completed: isOutForDelivery,
        timestamp: isOutForDelivery ? updatedAt : null,
      },
      delivered: {
        completed: isDelivered,
        timestamp: isDelivered ? updatedAt : null,
      },
    };
  }
}
