import { Logger } from '@nestjs/common';

const logger = new Logger('ResendMail');

interface ResendConfig {
  apiKey: string;
  from: string;
}

export function resendConfig(): ResendConfig | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  return apiKey && from ? { apiKey, from } : null;
}

export async function sendResendEmail(
  config: ResendConfig,
  email: { to: string; subject: string; text: string; html?: string },
) {
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...email, from: config.from, to: [email.to] }),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    if (!response.ok) logger.warn(`Resend rejected an account email (HTTP ${response.status}).`);
    return response.ok;
  } catch {
    logger.warn('Resend could not complete an account email request.');
    return false;
  }
}
