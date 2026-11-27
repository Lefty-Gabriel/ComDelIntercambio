import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { accountEmail } from '../../common/account-email.js';
import { frontendOrigin } from '../../common/frontend-origin.js';
import { resendConfig, sendResendEmail } from '../../common/resend-mail.js';
import { SupabaseService } from '../../common/supabase/supabase.service.js';
import type { AuthenticatedUser } from './auth.types.js';
import { INVITATION_ROLES, ROLES } from './auth.types.js';
import type { LoginDto } from './dto/login.dto.js';
import type { UpdateProfileDto } from './dto/update-profile.dto.js';
import { LoginSecurity, securityKey } from './login-security.js';
import { consumePasswordChallenge, createPasswordChallenge } from './password-link-challenge.js';

interface ProfileRow {
  id: string;
  email: string;
  full_name: string;
  role: AuthenticatedUser['role'];
  title: string;
  company: string;
  phone: string;
  location: string;
  linkedin: string;
  website: string;
  bio: string;
  avatar_url: string;
  created_at: string;
}

const recoveryResponse = {
  message: 'Si el correo está registrado, recibirás un enlace para recuperar tu contraseña.',
};
const invalidRecovery = 'El enlace no es válido o ha vencido. Solicita uno nuevo.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(private readonly supabase: SupabaseService) {}
  async recoverPassword(email: string) {
    const frontend = frontendOrigin();
    if (!frontend) {
      throw new ServiceUnavailableException('La recuperación de contraseña no está configurada. Contacta con administración.');
    }
    const address = email.trim().toLowerCase();
    const { data: allowed, error } = await this.supabase.client.schema('iam')
      .rpc('allow_auth_request', {
        p_key: securityKey('recover-email', address),
        p_limit: 1,
        p_seconds: 60,
      });
    if (error) throw new ServiceUnavailableException('No se pudo preparar la recuperación. Intenta nuevamente.');

    // Return the same response without waiting for the account lookup or email delivery.
    if (allowed) {
      const config = process.env.PASSWORD_RECOVERY_PROVIDER?.trim() === 'resend' ? resendConfig() : null;
      const delivery = config
        ? this.sendRecoveryEmail(address, frontend, config)
        : this.sendSupabaseRecoveryEmail(address, frontend);
      void delivery.catch(() => {
        this.logger.warn('The password recovery email could not be prepared.');
      });
    }
    return recoveryResponse;
  }

  private async sendSupabaseRecoveryEmail(address: string, frontend: string) {
    const challenge = await createPasswordChallenge(this.supabase, 'recovery', address);
    const { error } = await this.supabase.anon.auth.resetPasswordForEmail(address, {
      redirectTo: `${frontend}/recuperar-contrasena?challenge=${challenge}`,
    });
    if (error) this.logger.warn(`Supabase could not send a password recovery email (${error.code ?? error.status ?? 'unknown error'}).`);
  }

  private async sendRecoveryEmail(email: string, frontend: string, config: NonNullable<ReturnType<typeof resendConfig>>) {
    const { data, error } = await this.supabase.client.auth.admin.generateLink({ type: 'recovery', email });
    if (error?.code === 'user_not_found' || error?.status === 404) return;
    if (error || !data.properties?.hashed_token) {
      this.logger.warn(`Supabase could not generate a password recovery link (${error?.status ?? 'unexpected response'}).`);
      return;
    }

    const challenge = await createPasswordChallenge(this.supabase, 'recovery', email);
    const link = new URL('/recuperar-contrasena', frontend);
    // Opening the link does not consume it. Verification starts when the form is submitted.
    link.hash = new URLSearchParams({ token: data.properties.hashed_token, challenge }).toString();
    await sendResendEmail(config, {
      to: email,
      ...accountEmail('recovery', link),
    });
  }

  async resetPassword(
    accessToken: string,
    password: string,
    challenge?: string,
  ) {
    const { data, error } = await this.supabase.anon.auth.getUser(accessToken);
    if (error || !data.user) throw new UnauthorizedException(invalidRecovery);
    return this.completePasswordRecovery(data.user, password, challenge);
  }

  async resetPasswordWithLink(token: string, password: string, challenge: string) {
    const user = await this.verifyPasswordLink(this.supabase.anon.auth, token, invalidRecovery);
    return this.completePasswordRecovery(user, password, challenge);
  }

  private async completePasswordRecovery(user: { id: string; email?: string }, password: string, challenge?: string) {
    if (!challenge || !user.email) {
      throw new UnauthorizedException(
        'Solicita un enlace de recuperación para cambiar la contraseña.',
      );
    }
    if (!await consumePasswordChallenge(this.supabase, 'recovery', user.email, challenge))
      throw new UnauthorizedException(
        'El enlace ya se utilizó o ha vencido. Solicita uno nuevo.',
      );
    const updated = await this.supabase.client.auth.admin.updateUserById(
      user.id,
      { password },
    );
    if (updated.error)
      throw new BadRequestException(
        'No se pudo actualizar la contraseña. Usa una contraseña diferente e intenta de nuevo.',
      );
    return { message: 'Contraseña actualizada. Ya puedes iniciar sesión.' };
  }

  async activateAccount(token: string, password: string, challenge: string) {
    const auth = this.supabase.anon.auth;
    const invalidLink = 'La invitación no es válida o ha vencido. Solicita otro enlace a administración.';
    const user = await this.verifyPasswordLink(auth, token, invalidLink);
    const profile = await this.getProfile(user.id);
    if (!INVITATION_ROLES.includes(profile.role)) throw new UnauthorizedException(invalidLink);
    if (!user.email || !await consumePasswordChallenge(this.supabase, 'access-invitation', user.email, challenge)) {
      throw new UnauthorizedException(invalidLink);
    }

    const updated = await auth.updateUser({ password });
    if (updated.error) {
      throw new BadRequestException('No se pudo guardar la contraseña. Solicita otro enlace a administración y elige una contraseña diferente.');
    }
    return { message: 'Contraseña guardada. Ya puedes iniciar sesión.' };
  }

  private async verifyPasswordLink(auth: SupabaseService['anon']['auth'], token: string, invalidLink: string) {
    const { data, error } = await auth.verifyOtp({ token_hash: token, type: 'recovery' });
    if (error && (!error.status || error.status >= 500)) {
      throw new ServiceUnavailableException('No se pudo verificar el enlace. Intenta nuevamente.');
    }
    if (error || !data.user || !data.session) throw new UnauthorizedException(invalidLink);
    return data.user;
  }

  async login(dto: LoginDto) {
    const security = new LoginSecurity(this.supabase);
    const attempt = await security.begin(dto.email);
    let result;
    try {
      result = await this.supabase.anon.auth.signInWithPassword({
        email: dto.email.trim().toLowerCase(),
        password: dto.password,
      });
    } catch {
      await security.finish(attempt, false, false);
      throw new ServiceUnavailableException(
        'No se pudo conectar al servicio de acceso. Intenta nuevamente.',
      );
    }
    const { data, error } = result;
    const invalid =
      error?.code === 'invalid_credentials' ||
      (!error?.code && error?.status === 400);
    const finished = await security.finish(
      attempt,
      !error && Boolean(data.session),
      invalid,
    );

    if (error || !data.session) {
      if (finished.blocked)
        throw new HttpException(
          'Acceso bloqueado temporalmente tras 5 intentos fallidos. Intenta de nuevo en 15 minutos.',
          429,
        );
      throw new UnauthorizedException('Correo o contraseña incorrectos.');
    }

    return {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresAt: data.session.expires_at,
      user: await this.getProfile(data.user.id),
    };
  }

  async getProfile(id: string): Promise<AuthenticatedUser> {
    const { data, error } = await this.supabase.client
      .schema('iam')
      .from('profiles')
      .select(
        'id, email, full_name, role, title, company, phone, location, linkedin, website, bio, avatar_url, created_at',
      )
      .eq('id', id)
      .single();

    if (error || !data) {
      throw new BadRequestException(error?.message ?? 'Profile not found');
    }

    const row = data as ProfileRow;
    if (!ROLES.includes(row.role))
      throw new UnauthorizedException('Invalid profile role');
    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      title: row.title,
      company: row.company,
      phone: row.phone,
      location: row.location,
      linkedin: row.linkedin,
      website: row.website,
      bio: row.bio,
      avatarUrl: row.avatar_url,
      createdAt: row.created_at,
    };
  }

  async updateProfile(
    id: string,
    dto: UpdateProfileDto,
  ): Promise<AuthenticatedUser> {
    const updates: Record<string, string> = {};
    if (dto.fullName !== undefined) updates.full_name = dto.fullName.trim();
    if (dto.title !== undefined) updates.title = dto.title.trim();
    if (dto.company !== undefined) updates.company = dto.company.trim();
    if (dto.phone !== undefined) updates.phone = dto.phone.trim();
    if (dto.location !== undefined) updates.location = dto.location.trim();
    if (dto.linkedin !== undefined) updates.linkedin = dto.linkedin.trim();
    if (dto.website !== undefined) updates.website = dto.website.trim();
    if (dto.bio !== undefined) updates.bio = dto.bio.trim();
    if (dto.avatarUrl !== undefined) updates.avatar_url = dto.avatarUrl.trim();
    if (dto.email !== undefined) {
      const current = await this.getProfile(id);
      if (dto.email.trim().toLowerCase() !== current.email.toLowerCase())
        throw new BadRequestException(
          'Por seguridad, el cambio de correo requiere verificación. Solicita el cambio al administrador.',
        );
    }
    updates.updated_at = new Date().toISOString();
    const { error } = await this.supabase.client
      .schema('iam')
      .from('profiles')
      .update(updates)
      .eq('id', id);
    if (error) throw new BadRequestException(error.message);
    return this.getProfile(id);
  }

  async uploadAvatar(
    id: string,
    file: { buffer: Buffer; mimetype: string; size: number },
  ): Promise<AuthenticatedUser> {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.mimetype))
      throw new BadRequestException('Formato de imagen no permitido');
    if (file.size > 5 * 1024 * 1024)
      throw new BadRequestException('La imagen no puede superar 5 MB');
    const extension =
      file.mimetype === 'image/jpeg' ? 'jpg' : file.mimetype.split('/')[1];
    const path = `${id}/avatar.${extension}`;
    const uploaded = await this.supabase.client.storage
      .from('profile-avatars')
      .upload(path, file.buffer, {
        contentType: file.mimetype,
        upsert: true,
        cacheControl: '3600',
      });
    if (uploaded.error) throw new BadRequestException(uploaded.error.message);
    const { data } = this.supabase.client.storage
      .from('profile-avatars')
      .getPublicUrl(path);
    return this.updateProfile(id, {
      avatarUrl: `${data.publicUrl}?v=${Date.now()}`,
    });
  }
}
