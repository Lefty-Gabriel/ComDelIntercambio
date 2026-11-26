import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { frontendOrigin } from '../../common/frontend-origin.js';
import { resendConfig, sendResendEmail } from '../../common/resend-mail.js';
import type { SupabaseService } from '../../common/supabase/supabase.service.js';
import { createPasswordChallenge } from '../auth/password-link-challenge.js';

const logger = new Logger('AccessInvitation');

export async function sendAccessInvitation(
  supabase: SupabaseService,
  account: { id: string; email: string },
) {
  const config = resendConfig();
  const origin = frontendOrigin();
  if (!config || !origin) {
    throw new ServiceUnavailableException('Configura el remitente, la clave de Resend y la URL de la plataforma en el servidor.');
  }

  try {
    const { data, error } = await supabase.client.auth.admin.generateLink({
      type: 'recovery',
      email: account.email,
    });
    if (error || data.user?.id !== account.id || !data.properties?.hashed_token) {
      logger.warn(`Supabase could not prepare an invitation (${error?.status ?? 'unexpected response'}).`);
      return false;
    }

    const challenge = await createPasswordChallenge(supabase, 'access-invitation', account.email);
    const link = new URL('/activar-cuenta', origin);
    link.hash = new URLSearchParams({ token: data.properties.hashed_token, challenge }).toString();
    return sendResendEmail(config, {
      to: account.email,
      subject: 'Configura tu acceso a Traction',
      text: `Hola,\n\nYa tienes una cuenta en Traction. Abre este enlace para elegir tu contraseña:\n\n${link.href}\n\nEl enlace vence y solo se puede usar una vez. Si necesitas otro, contacta con el administrador de la plataforma.`,
    });
  } catch {
    logger.warn('The invitation service could not complete the request.');
    return false;
  }
}
