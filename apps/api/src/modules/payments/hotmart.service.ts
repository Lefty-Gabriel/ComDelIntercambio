import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IsBoolean,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  isEmail,
} from 'class-validator';
import { createHash, timingSafeEqual } from 'node:crypto';
import { SupabaseService } from '../../common/supabase/supabase.service.js';

const codePattern = /^[A-Za-z0-9_-]{1,100}$/;
const reversedEvents = new Set([
  'PURCHASE_CANCELED',
  'PURCHASE_REFUNDED',
  'PURCHASE_CHARGEBACK',
]);
const offerFields = 'product_ucode,checkout_url,duration_days,enabled';

export class SaveHotmartOfferDto {
  @IsString()
  @Matches(codePattern)
  productUcode!: string;

  @IsString()
  @MaxLength(2048)
  checkoutUrl!: string;

  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays!: number;

  @IsBoolean()
  enabled!: boolean;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function code(value: unknown): string | null {
  return typeof value === 'string' && codePattern.test(value) ? value : null;
}

function checkout(value: string) {
  const invalid = () =>
    new BadRequestException(
      'Copia el enlace directo de la oferta de Hotmart, con su parámetro off.',
    );
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  const offers = url.searchParams.getAll('off');
  const offerCode = offers.length === 1 ? code(offers[0]) : null;
  if (
    url.origin !== 'https://pay.hotmart.com' ||
    url.username ||
    url.password ||
    !/^\/[A-Za-z0-9]+\/?$/.test(url.pathname) ||
    !offerCode
  ) {
    throw invalid();
  }
  const directUrl = new URL(url.pathname, url.origin);
  directUrl.searchParams.set('off', offerCode);
  return { offerCode, url: directUrl.href };
}

const digest = (value: string) => createHash('sha256').update(value).digest();

@Injectable()
export class HotmartService {
  constructor(
    private readonly config: ConfigService,
    private readonly supabase: SupabaseService,
  ) {}

  private get db() {
    return this.supabase.client.schema('courses');
  }

  private get token() {
    return this.config.get<string>('HOTMART_WEBHOOK_TOKEN')?.trim();
  }

  private unavailable() {
    return new ServiceUnavailableException(
      'La conexión con Hotmart no está disponible temporalmente.',
    );
  }

  async catalog(studentId: string) {
    if (!this.token) return [];
    const { data, error } = await this.db.rpc('hotmart_catalog', {
      p_student_id: studentId,
    });
    if (error) throw this.unavailable();
    return data ?? [];
  }

  async configuration(courseId: string) {
    const [offer, reviews] = await Promise.all([
      this.db
        .from('hotmart_offers')
        .select(offerFields)
        .eq('course_id', courseId)
        .maybeSingle(),
      this.db
        .from('hotmart_orders')
        .select('transaction_code,state,updated_at')
        .eq('course_id', courseId)
        .in('state', ['awaiting_account', 'manual_access'])
        .order('updated_at', { ascending: false })
        .limit(20),
    ]);
    if (offer.error || reviews.error) throw this.unavailable();
    return {
      ready: Boolean(this.token),
      offer: offer.data,
      reviews: reviews.data ?? [],
    };
  }

  async save(courseId: string, input: SaveHotmartOfferDto) {
    const direct = checkout(input.checkoutUrl);
    if (input.enabled && !this.token) {
      throw new ConflictException(
        'Configura primero la verificación de Hotmart en el servidor.',
      );
    }
    const { data, error } = await this.db
      .from('hotmart_offers')
      .upsert(
        {
          course_id: courseId,
          product_ucode: input.productUcode,
          offer_code: direct.offerCode,
          checkout_url: direct.url,
          duration_days: input.durationDays,
          enabled: input.enabled,
        },
        { onConflict: 'course_id' },
      )
      .select(offerFields)
      .single();
    if (error?.code === '23505')
      throw new ConflictException(
        'Esta oferta de Hotmart ya está vinculada a otro programa.',
      );
    if (error?.code === '23503')
      throw new BadRequestException('El programa ya no está disponible.');
    if (error) throw this.unavailable();
    return data;
  }

  async receive(headerToken: string | undefined, payload: unknown) {
    const token = this.token;
    if (!token) throw this.unavailable();
    if (
      typeof headerToken !== 'string' ||
      !timingSafeEqual(digest(headerToken), digest(token))
    ) {
      throw new UnauthorizedException(
        'No se pudo verificar el origen del evento.',
      );
    }

    const envelope = object(payload);
    if (envelope.version !== '2.0.0' || typeof envelope.event !== 'string') {
      throw new BadRequestException('Se requiere un evento Hotmart 2.0.0.');
    }
    const approved = envelope.event === 'PURCHASE_APPROVED';
    if (!approved && !reversedEvents.has(envelope.event))
      return { received: true };

    const data = object(envelope.data);
    const purchase = object(data.purchase);
    const transaction = code(purchase.transaction);
    const product = code(object(data.product).ucode);
    const offer = code(object(purchase.offer).code);
    if (!transaction || !product)
      throw new BadRequestException('Evento de compra incompleto.');
    const recurrence = purchase.recurrence_number;
    if (
      approved &&
      (data.subscription || (typeof recurrence === 'number' && recurrence > 0))
    ) {
      return { received: true };
    }

    const buyer = object(data.buyer);
    const email =
      typeof buyer.email === 'string' ? buyer.email.trim().toLowerCase() : '';
    const purchaseDate = purchase.approved_date ?? envelope.creation_date;
    let approvedAt: string | null = null;
    if (approved) {
      if (
        purchase.status !== 'APPROVED' ||
        !offer ||
        email.length > 254 ||
        !isEmail(email) ||
        typeof purchaseDate !== 'number' ||
        !Number.isSafeInteger(purchaseDate) ||
        purchaseDate <= 0 ||
        purchaseDate > Date.now() + 5 * 60_000
      )
        throw new BadRequestException('Faltan datos para confirmar la compra.');
      approvedAt = new Date(purchaseDate).toISOString();
    }

    const { error } = await this.db.rpc('process_hotmart_order', {
      p_transaction: transaction,
      p_product: product,
      p_offer: offer,
      p_action: approved ? 'approve' : 'revoke',
      p_buyer_email: approved ? email : null,
      p_approved_at: approvedAt,
    });
    if (error) throw this.unavailable();
    return { received: true };
  }
}
