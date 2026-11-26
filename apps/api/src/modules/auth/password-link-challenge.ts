import { ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { SupabaseService } from '../../common/supabase/supabase.service.js';
import { securityKey } from './login-security.js';

type PasswordLinkPurpose = 'recovery' | 'access-invitation';

export async function createPasswordChallenge(supabase: SupabaseService, purpose: PasswordLinkPurpose, email: string) {
  const challenge = randomBytes(32).toString('hex');
  const stored = await supabase.client.schema('iam').from('password_recovery_challenges').insert({
    key: securityKey(purpose, challenge),
    account_key: securityKey('account', email),
  });
  if (stored.error) throw new ServiceUnavailableException('No se pudo preparar el enlace. Intenta nuevamente.');
  return challenge;
}

export async function consumePasswordChallenge(
  supabase: SupabaseService, purpose: PasswordLinkPurpose, email: string, challenge: string,
) {
  const { data, error } = await supabase.client.schema('iam').rpc('consume_recovery_challenge', {
    p_key: securityKey(purpose, challenge),
    p_account_key: securityKey('account', email),
  });
  return !error && Boolean(data);
}
