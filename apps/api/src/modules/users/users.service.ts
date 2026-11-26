import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { SupabaseService } from '../../common/supabase/supabase.service.js';
import type { AuthenticatedUser, Role } from '../auth/auth.types.js';
import { INVITATION_ROLES, ROLES } from '../auth/auth.types.js';
import type { CreateUserDto } from './dto/create-user.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';
import { sendAccessInvitation } from './access-invitation.js';

interface ProfileRow {
  id: string;
  email: string;
  full_name: string;
  role: Role;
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

@Injectable()
export class UsersService {
  constructor(private readonly supabase: SupabaseService) {}

  async update(id: string, input: UpdateUserDto, user: AuthenticatedUser) {
    if (user.role !== 'admin') throw new ForbiddenException('Administrator access required');
    if (input.fullName.trim().length < 2) throw new BadRequestException('Escribe un nombre de al menos dos caracteres');
    const fields: Record<string, string> = { full_name: input.fullName.trim(), updated_at: new Date().toISOString() };
    for (const key of ['company', 'title', 'phone', 'location'] as const) {
      if (input[key] !== undefined) fields[key] = input[key].trim();
    }
    const { data, error } = await this.supabase.client.schema('iam').from('profiles')
      .update(fields).eq('id', id).select('*').maybeSingle();
    if (error) throw new BadRequestException('No se pudo guardar el perfil');
    if (!data) throw new NotFoundException('Usuario no encontrado');
    return this.mapProfile(data as ProfileRow);
  }

  async remove(id: string, user: AuthenticatedUser) {
    if (user.role !== 'admin') throw new ForbiddenException('Administrator access required');
    if (id === user.id) throw new ForbiddenException('No puedes eliminar tu propia cuenta administrativa');
    const { data, error } = await this.supabase.client.schema('iam').from('profiles')
      .select('id').eq('id', id).maybeSingle();
    if (error) throw new BadRequestException('No se pudo consultar la cuenta');
    if (!data) throw new NotFoundException('Usuario no encontrado');
    // Auth deletion cascades through the profile and its academic relations.
    const result = await this.supabase.client.auth.admin.deleteUser(id);
    if (result.error) throw new BadRequestException('No se pudo eliminar la cuenta. Revisa sus archivos asociados e intenta nuevamente.');
    return { deleted: true, id };
  }

  async list(user: AuthenticatedUser): Promise<AuthenticatedUser[]> {
    if (user.role !== 'admin')
      throw new ForbiddenException('Administrator access required');
    const { data, error } = await this.supabase.client
      .schema('iam')
      .from('profiles')
      .select(
        'id, email, full_name, role, title, company, phone, location, linkedin, website, bio, avatar_url, created_at',
      )
      .order('created_at', { ascending: false });

    if (error) throw new BadRequestException(error.message);
    const { data: assignments, error: assignmentError } = await this.supabase.client
      .schema('iam').from('student_mentors').select('student_id, mentor_id');
    if (assignmentError) throw new BadRequestException(assignmentError.message);
    const byStudent = new Map((assignments || []).map(row => [row.student_id, row.mentor_id]));
    return (data as ProfileRow[]).map((row) => ({ ...this.mapProfile(row), mentorId: byStudent.get(row.id) || null }));
  }

  async assignMentor(studentId: string, mentorId: string | null, user: AuthenticatedUser) {
    if (user.role !== 'admin') throw new ForbiddenException('Administrator access required');
    const { data: profiles, error: profileError } = await this.supabase.client
      .schema('iam').from('profiles').select('id, role').in('id', mentorId === null ? [studentId] : [studentId, mentorId]);
    if (profileError) throw new BadRequestException(profileError.message);
    if (!profiles?.some(row => row.id === studentId && row.role === 'estudiante') ||
        (mentorId !== null && !profiles?.some(row => row.id === mentorId && row.role === 'mentor')))
      throw new BadRequestException('Selecciona un estudiante y un mentor válidos');
    if (mentorId === null) {
      const { error } = await this.supabase.client.schema('iam').from('student_mentors').delete().eq('student_id', studentId);
      if (error) throw new BadRequestException(error.message);
      return { studentId, mentorId: null };
    }
    const { data, error } = await this.supabase.client.schema('iam').from('student_mentors')
      .upsert({ student_id: studentId, mentor_id: mentorId, assigned_by: user.id, updated_at: new Date().toISOString() }, { onConflict: 'student_id' })
      .select('student_id, mentor_id').single();
    if (error) throw new BadRequestException(error.message);
    return { studentId: data.student_id, mentorId: data.mentor_id };
  }

  async create(dto: CreateUserDto, user: AuthenticatedUser) {
    if (user.role !== 'admin') throw new ForbiddenException('Administrator access required');
    if (!ROLES.includes(dto.role)) throw new BadRequestException('Invalid profile role');
    const fullName = dto.fullName.trim();
    if (fullName.length < 2) throw new BadRequestException('Escribe un nombre de al menos dos caracteres');
    const invite = INVITATION_ROLES.includes(dto.role) && dto.password === undefined;
    if (!invite && !dto.password) throw new BadRequestException('Escribe una contraseña para esta cuenta.');
    const { data, error } = await this.supabase.client.auth.admin.createUser({
      email: dto.email.trim().toLowerCase(),
      password: invite ? `Aa1!${randomBytes(32).toString('base64url')}` : dto.password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (error?.code === 'email_exists' || error?.code === 'user_already_exists')
      throw new ConflictException('Ya existe una cuenta con este correo. Puedes consultar sus opciones de acceso en la lista de usuarios.');
    if (error || !data.user)
      throw new BadRequestException(error?.message ?? 'Could not create user');
    const { data: profile, error: profileError } = await this.supabase.client
      .schema('iam')
      .from('profiles')
      .update({
        role: dto.role,
        company: dto.company?.trim() ?? '',
        updated_at: new Date().toISOString(),
      })
      .eq('id', data.user.id)
      .select(
        'id, email, full_name, role, title, company, phone, location, linkedin, website, bio, avatar_url, created_at',
      )
      .single();
    if (profileError || !profile) {
      const cleanup = await this.supabase.client.auth.admin.deleteUser(
        data.user.id,
      );
      if (cleanup.error)
        throw new BadRequestException(
          'No se pudo completar el perfil. Revisa la cuenta creada antes de reintentar.',
        );
      throw new BadRequestException(
        profileError?.message ?? 'Could not create profile',
      );
    }
    const account = this.mapProfile(profile as ProfileRow);
    if (!invite) return account;

    let sent = false;
    try {
      sent = await sendAccessInvitation(this.supabase, account);
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
    }
    return { ...account, invitationStatus: sent ? 'sent' : 'failed' };
  }

  async resendAccessInvitation(id: string, user: AuthenticatedUser) {
    if (user.role !== 'admin') throw new ForbiddenException('Administrator access required');
    const { data, error } = await this.supabase.client.schema('iam').from('profiles')
      .select('id, email').eq('id', id).in('role', INVITATION_ROLES).maybeSingle();
    if (error) throw new ServiceUnavailableException('No se pudo consultar la cuenta. Intenta nuevamente.');
    if (!data) throw new NotFoundException('No se encontró una cuenta de estudiante o mentor con ese identificador.');
    if (!await sendAccessInvitation(this.supabase, data)) {
      throw new ServiceUnavailableException('No se pudo enviar la invitación. Revisa la configuración de Resend e intenta nuevamente.');
    }
    return { invitationStatus: 'sent' };
  }

  async updateRole(
    id: string,
    role: Role,
    user: AuthenticatedUser,
  ): Promise<AuthenticatedUser> {
    if (user.role !== 'admin')
      throw new ForbiddenException('Administrator access required');
    if (id === user.id && role !== 'admin')
      throw new ForbiddenException(
        'No puedes retirar tu propio acceso administrativo',
      );
    if (!ROLES.includes(role)) throw new BadRequestException('Invalid role');
    const { data, error } = await this.supabase.client
      .schema('iam')
      .from('profiles')
      .update({ role, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select(
        'id, email, full_name, role, title, company, phone, location, linkedin, website, bio, avatar_url, created_at',
      )
      .single();

    if (error || !data) {
      throw new BadRequestException(error?.message ?? 'Profile not found');
    }
    return this.mapProfile(data as ProfileRow);
  }

  private mapProfile(row: ProfileRow): AuthenticatedUser {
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
}
