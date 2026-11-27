import { AuthService } from '../auth/auth.service.js';
import { securityKey } from '../auth/login-security.js';
import { UsersService } from './users.service.js';

const admin = { id: 'administrator', email: 'admin@example.com', fullName: 'Admin', role: 'admin' } as const;
const student = { id: 'student', email: 'student@example.com', full_name: 'Test Student', role: 'estudiante' } as const;
const token = 'a'.repeat(56);
const challenge = 'b'.repeat(64);

function setup(role: 'estudiante' | 'mentor' = 'estudiante') {
  const profile = { ...student, role };
  let linkAvailable = true;
  const createUser = vi.fn(async () => ({ data: { user: { id: student.id } }, error: null }));
  const deleteUser = vi.fn();
  const generateLink = vi.fn(async () => {
    linkAvailable = true;
    return { data: { user: { id: student.id }, properties: { hashed_token: token } }, error: null };
  });
  const verifyOtp = vi.fn(async ({ token_hash }: { token_hash: string }) => {
    if (!linkAvailable || token_hash !== token) return { data: {}, error: { status: 403 } };
    linkAvailable = false;
    return { data: { user: { id: student.id, email: student.email }, session: {} }, error: null };
  });
  const updateUser = vi.fn(async () => ({ error: null }));
  const query = {
    update: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    insert: vi.fn(async () => ({ error: null })),
    single: vi.fn(async () => ({ data: profile, error: null })),
    maybeSingle: vi.fn(async () => ({ data: profile, error: null })),
  };
  const rpc = vi.fn(async () => ({ data: true, error: null }));
  const supabase = {
    client: { auth: { admin: { createUser, deleteUser, generateLink } }, schema: () => ({ rpc, from: () => query }) },
    anon: { auth: { verifyOtp, updateUser } },
  };
  const send = vi.fn(async () => new Response('{"id":"email"}'));
  vi.stubGlobal('fetch', send);
  return { createUser, deleteUser, generateLink, verifyOtp, updateUser, query, rpc, send,
    users: new UsersService(supabase as any), auth: new AuthService(supabase as any) };
}

describe('account invitations', () => {
  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'https://traction.example.com');
    vi.stubEnv('RESEND_API_KEY', 'test-resend-key');
    vi.stubEnv('RESEND_FROM_EMAIL', 'Traction <access@example.com>');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(['estudiante', 'mentor'] as const)('creates a %s profile and emails a password setup link', async (role) => {
    const { users, createUser, generateLink, query, send } = setup(role);
    const result = await users.create({ email: 'Student@Example.com', fullName: ' Test User ', role }, admin);
    expect(result).toEqual(expect.objectContaining({ id: student.id, role, invitationStatus: 'sent' }));
    expect(result).not.toHaveProperty('password');
    expect(result).not.toHaveProperty('token');
    expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ email: student.email, password: expect.any(String) }));
    expect(query.single.mock.invocationCallOrder[0]).toBeLessThan(generateLink.mock.invocationCallOrder[0]);
    expect(generateLink).toHaveBeenCalledWith({ type: 'recovery', email: student.email });
    const [[url, request]] = send.mock.calls as unknown as [[string, RequestInit]];
    expect(url).toBe('https://api.resend.com/emails');
    expect(JSON.parse(request.body as string)).toEqual(expect.objectContaining({
      to: [student.email],
      subject: 'Activa tu cuenta | Comunidad del Intercambio',
      text: expect.stringMatching(new RegExp(`/activar-cuenta#token=${token}&challenge=[a-f0-9]{64}`)),
      html: expect.stringMatching(new RegExp(`href="https://traction.example.com/activar-cuenta#token=${token}&amp;challenge=[a-f0-9]{64}"[^>]*>Crear mi contraseña</a>`)),
    }));
  });

  it('preserves the new account on email failure and allows an administrator to try again', async () => {
    const { users, createUser, deleteUser, query, send } = setup();
    send.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const result = await users.create({ email: student.email, fullName: student.full_name, role: 'estudiante' }, admin);
    expect(result).toHaveProperty('invitationStatus', 'failed');
    expect(deleteUser).not.toHaveBeenCalled();
    await expect(users.resendAccessInvitation(student.id, { ...admin, role: 'mentor' })).rejects.toMatchObject({ status: 403 });
    await expect(users.resendAccessInvitation(student.id, admin)).resolves.toEqual({ invitationStatus: 'sent' });
    expect(query.in).toHaveBeenCalledWith('role', ['estudiante', 'mentor']);
    expect(createUser).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sets a mentor password with a valid single-use invitation', async () => {
    const { auth, verifyOtp, updateUser, rpc } = setup('mentor');
    await expect(auth.activateAccount('an-invalid-token', 'Test-password1', challenge)).rejects.toMatchObject({ status: 401 });
    expect(updateUser).not.toHaveBeenCalled();
    await auth.activateAccount(token, 'Test-password1', challenge);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: token, type: 'recovery' });
    expect(rpc).toHaveBeenCalledWith('consume_recovery_challenge', {
      p_key: securityKey('access-invitation', challenge),
      p_account_key: securityKey('account', student.email),
    });
    expect(updateUser).toHaveBeenCalledWith({ password: 'Test-password1' });
    await expect(auth.activateAccount(token, 'Different-password2', challenge)).rejects.toMatchObject({ status: 401 });
    expect(updateUser).toHaveBeenCalledOnce();
  });
});
