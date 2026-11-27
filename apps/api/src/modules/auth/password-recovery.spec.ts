import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { securityKey } from './login-security.js';
const recoveryToken = (method = 'recovery') =>
  'eyJhbGciOiJIUzI1NiJ9.' +
  Buffer.from(JSON.stringify({ amr: [{ method }] })).toString('base64url') +
  '.signature';
describe('password recovery', () => {
  beforeEach(() => {
    vi.stubEnv('PASSWORD_RECOVERY_PROVIDER', '');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('RESEND_FROM_EMAIL', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function setup() {
    const resetPasswordForEmail = vi.fn(async () => ({ error: null }));
    const getUser = vi.fn(async () => ({
      data: { user: { id: 'verified-user', email: 'user@example.com' } },
      error: null,
    }));
    const updateUserById = vi.fn(async () => ({ error: null }));
    const token = 'c'.repeat(56);
    const generateLink = vi.fn(async () => ({ data: { properties: { hashed_token: token } }, error: null }));
    const verifyOtp = vi.fn(async () => ({
      data: { user: { id: 'verified-user', email: 'user@example.com' }, session: {} }, error: null,
    }));
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    const insert = vi.fn(async () => ({ error: null }));
    return {
      rpc,
      resetPasswordForEmail,
      getUser,
      generateLink,
      verifyOtp,
      token,
      insert,
      updateUserById,
      service: new AuthService({
        anon: { auth: { resetPasswordForEmail, getUser, verifyOtp } },
        client: {
          schema: () => ({ rpc, from: () => ({ insert }) }),
          auth: { admin: { updateUserById, generateLink } },
        },
      } as any),
    };
  }
  it('uses Supabase SMTP by default when Resend is configured for invitations', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('RESEND_FROM_EMAIL', 'Traction <access@example.com>');
    const { service, resetPasswordForEmail, generateLink, rpc } = setup();
    expect(await service.recoverPassword(' User@Example.com ')).toEqual({
      message: expect.stringContaining('Si el correo está registrado'),
    });
    await vi.waitFor(() => expect(resetPasswordForEmail).toHaveBeenCalledWith('user@example.com', {
      redirectTo: expect.stringMatching(
        /\/recuperar-contrasena\?challenge=[a-f0-9]{64}$/,
      ),
    }));
    expect(generateLink).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await service.recoverPassword('user@example.com');
    expect(resetPasswordForEmail).toHaveBeenCalledOnce();
  });
  it('sends recovery links to the configured public frontend', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FRONTEND_URL', 'https://comunidad-front.vercel.app');
    try {
      const { service, resetPasswordForEmail } = setup();
      await service.recoverPassword('user@example.com');
      await vi.waitFor(() => expect(resetPasswordForEmail).toHaveBeenCalledWith('user@example.com', {
        redirectTo: expect.stringMatching(/^https:\/\/comunidad-front\.vercel\.app\/recuperar-contrasena\?challenge=[a-f0-9]{64}$/),
      }));
    } finally { vi.unstubAllEnvs(); }
  });
  it('does not send localhost links in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5174');
    try {
      const { service, resetPasswordForEmail } = setup();
      await expect(service.recoverPassword('user@example.com')).rejects.toThrow('La recuperación de contraseña no está configurada');
      expect(resetPasswordForEmail).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });
  it('updates only the identity verified by Supabase', async () => {
    const { service, getUser, updateUserById } = setup();
    await service.resetPassword(
      recoveryToken(),
      'new-password',
      'a'.repeat(64),
    );
    expect(getUser).toHaveBeenCalledWith(recoveryToken());
    expect(updateUserById).toHaveBeenCalledWith('verified-user', {
      password: 'new-password',
    });
  });
  it('rejects invalid or expired recovery credentials before any password change', async () => {
    const { service, getUser, updateUserById } = setup();
    getUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: 'expired' },
    } as any);
    await expect(
      service.resetPassword('invalid-token', 'new-password'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(updateUserById).not.toHaveBeenCalled();
  });
  it('rejects an ordinary login token even if its identity is valid', async () => {
    const { service, updateUserById } = setup();
    await expect(
      service.resetPassword(recoveryToken('password'), 'new-password'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(updateUserById).not.toHaveBeenCalled();
  });
  it('rejects an expired, used or other-account challenge', async () => {
    const { service, rpc, updateUserById } = setup();
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(
      service.resetPassword(recoveryToken(), 'new-password', 'a'.repeat(64)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it.each([
    ['production', 'https://comunidad-front.vercel.app'],
    ['development', 'http://localhost:5174'],
  ])('mails a %s recovery link and verifies its token and account-bound challenge', async (environment, frontend) => {
    const { service, rpc, generateLink, resetPasswordForEmail, updateUserById, verifyOtp, token, insert } = setup();
    vi.stubEnv('PASSWORD_RECOVERY_PROVIDER', 'resend');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('RESEND_FROM_EMAIL', 'Traction <access@example.com>');
    vi.stubEnv('NODE_ENV', environment);
    vi.stubEnv('FRONTEND_URL', frontend);
    const send = vi.fn(async (_url: string, _request: RequestInit) => new Response('{"id":"sent"}'));
    vi.stubGlobal('fetch', send);

    const message = await service.recoverPassword(' User@Example.com ');
    expect(message.message).toContain('Si el correo está registrado');
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(generateLink).toHaveBeenCalledWith({ type: 'recovery', email: 'user@example.com' });
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
    const email = JSON.parse(String(send.mock.calls[0][1].body));
    expect(email.subject).toBe('Restablece tu contraseña | Comunidad del Intercambio');
    const link = String(email.text).split('\n').find((line) => line.startsWith(`${frontend}/recuperar-contrasena#`));
    expect(link).toBeDefined();
    expect(email.html).toContain(`href="${link!.replaceAll('&', '&amp;')}"`);
    expect(email.html).toContain('>Restablecer mi contraseña</a>');
    const params = new URLSearchParams(new URL(link!).hash.slice(1));
    const challenge = params.get('challenge')!;
    expect(challenge).toMatch(/^[a-f0-9]{64}$/);
    expect(params.get('token')).toBe(token);
    expect(insert).toHaveBeenCalledWith({ key: securityKey('recovery', challenge), account_key: securityKey('account', 'user@example.com') });

    await service.resetPasswordWithLink(token, 'new-password', challenge);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: token, type: 'recovery' });
    expect(rpc).toHaveBeenCalledWith('consume_recovery_challenge', {
      p_key: securityKey('recovery', challenge), p_account_key: securityKey('account', 'user@example.com'),
    });
    expect(updateUserById).toHaveBeenCalledWith('verified-user', { password: 'new-password' });
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(service.resetPasswordWithLink(token, 'new-password', challenge)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(updateUserById).toHaveBeenCalledOnce();
  });

  it('keeps the public response the same for an unknown address or repeated request', async () => {
    const { service, generateLink, insert, rpc } = setup();
    vi.stubEnv('PASSWORD_RECOVERY_PROVIDER', 'resend');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('RESEND_FROM_EMAIL', 'Traction <access@example.com>');
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    generateLink.mockResolvedValueOnce({ data: null, error: { status: 404 } } as any);
    const unknown = await service.recoverPassword('unknown@example.com');
    rpc.mockResolvedValueOnce({ data: false, error: null });
    const repeated = await service.recoverPassword('unknown@example.com');
    expect(repeated).toEqual(unknown);
    expect(generateLink).toHaveBeenCalledOnce();
    expect(insert).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
