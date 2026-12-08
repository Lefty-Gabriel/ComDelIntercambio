import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import type { SupabaseService } from '../../common/supabase/supabase.service.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import {
  HotmartAdminController,
  HotmartController,
} from './hotmart.controller.js';
import { HotmartService, SaveHotmartOfferDto } from './hotmart.service.js';

const token = 'hotmart-test-secret';
const courseId = 'b83305fa-cb11-4fee-a8e2-ec9ccade9422';
const approvedAt = Date.now() - 60_000;
const approval = {
  version: '2.0.0',
  event: 'PURCHASE_APPROVED',
  creation_date: approvedAt + 1000,
  data: {
    product: { ucode: 'product-code' },
    purchase: {
      transaction: 'HP1234',
      status: 'APPROVED',
      offer: { code: 'offer-code' },
      approved_date: approvedAt,
    },
    buyer: { email: ' Student@example.test ' },
  },
};

describe('Hotmart payment endpoints', () => {
  let app: INestApplication;
  const rpc = vi.fn(async () => ({ data: null, error: null }));
  const single = vi.fn(async () => ({ data: { enabled: true }, error: null }));
  const upsert = vi.fn(() => ({ select: () => ({ single }) }));

  beforeAll(async () => {
    const supabase = {
      client: { schema: () => ({ rpc, from: () => ({ upsert }) }) },
    } as unknown as SupabaseService;
    const config = { get: () => token } as unknown as ConfigService;
    const hotmart = new HotmartService(config, supabase);
    Reflect.defineMetadata(
      'design:paramtypes',
      [HotmartService],
      HotmartController,
    );
    Reflect.defineMetadata(
      'design:paramtypes',
      [HotmartService],
      HotmartAdminController,
    );
    Reflect.defineMetadata(
      'design:paramtypes',
      [String, SaveHotmartOfferDto],
      HotmartAdminController.prototype,
      'save',
    );
    const module = await Test.createTestingModule({
      controllers: [HotmartController, HotmartAdminController],
      providers: [{ provide: HotmartService, useValue: hotmart }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: {
          switchToHttp(): {
            getRequest(): { headers: Record<string, string>; user?: object };
          };
        }) {
          const req = context.switchToHttp().getRequest();
          req.user = { id: 'account', role: req.headers['x-test-role'] };
          return Boolean(req.user && req.headers['x-test-role']);
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    rpc.mockClear();
    upsert.mockClear();
  });

  afterAll(async () => app.close());

  it('requires the Hotmart header and forwards only fields used for paid access', async () => {
    const path = '/payments/hotmart/webhook';
    await request(app.getHttpServer())
      .post(path)
      .send({ ...approval, hottok: token })
      .expect(401);
    expect(rpc).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .post(path)
      .set('x-hotmart-hottok', token)
      .send(approval)
      .expect(200, { received: true });
    expect(rpc).toHaveBeenCalledWith('process_hotmart_order', {
      p_transaction: 'HP1234',
      p_product: 'product-code',
      p_offer: 'offer-code',
      p_action: 'approve',
      p_buyer_email: 'student@example.test',
      p_approved_at: new Date(approvedAt).toISOString(),
    });
  });

  it('ignores unapproved payments and subscriptions and accepts reversals without buyer or offer', async () => {
    const post = (body: object) =>
      request(app.getHttpServer())
        .post('/payments/hotmart/webhook')
        .set('x-hotmart-hottok', token)
        .send(body);
    await post({ ...approval, event: 'PURCHASE_DELAYED' }).expect(200);
    await post({
      ...approval,
      data: { ...approval.data, subscription: { status: 'ACTIVE' } },
    }).expect(200);
    await post({
      ...approval,
      data: {
        ...approval.data,
        purchase: { ...approval.data.purchase, offer: undefined },
      },
    }).expect(400);
    expect(rpc).not.toHaveBeenCalled();

    await post({
      ...approval,
      event: 'PURCHASE_REFUNDED',
      data: {
        product: approval.data.product,
        purchase: { transaction: 'HP1234' },
      },
    }).expect(200);
    expect(rpc).toHaveBeenCalledWith(
      'process_hotmart_order',
      expect.objectContaining({
        p_action: 'revoke',
        p_buyer_email: null,
        p_offer: null,
      }),
    );
  });

  it('allows only administration to publish a direct Hotmart checkout', async () => {
    const path = '/admin/courses/' + courseId + '/hotmart';
    const input = {
      productUcode: 'product-code',
      checkoutUrl: 'https://pay.hotmart.com/A123B?off=offer-code',
      durationDays: 30,
      enabled: true,
    };
    await request(app.getHttpServer())
      .put(path)
      .set('x-test-role', 'mentor')
      .send(input)
      .expect(403);
    await request(app.getHttpServer())
      .put(path)
      .set('x-test-role', 'admin')
      .send({
        ...input,
        checkoutUrl: 'https://pay.hotmart.com.invalid/A123B?off=offer-code',
      })
      .expect(400);
    await request(app.getHttpServer())
      .put(path)
      .set('x-test-role', 'admin')
      .send({ ...input, durationDays: 0 })
      .expect(400);
    expect(upsert).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .put(path)
      .set('x-test-role', 'admin')
      .send(input)
      .expect(200);
    expect(upsert).toHaveBeenCalledWith(
      {
        course_id: courseId,
        product_ucode: 'product-code',
        offer_code: 'offer-code',
        checkout_url: input.checkoutUrl,
        duration_days: 30,
        enabled: true,
      },
      { onConflict: 'course_id' },
    );
  });
});
