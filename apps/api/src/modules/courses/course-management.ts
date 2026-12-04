import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';

type CourseAssignment = {
  docente_id: string | null;
  category?: string | null;
};

export function isBusinessCategory(category?: string | null): boolean {
  const normalized = (category ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  return /^(habilidades empresariales|emprendimiento|mentorias? de emprendimiento)$/.test(normalized);
}

export function assertCourseManagement(
  user: AuthenticatedUser,
  course: CourseAssignment | null,
): void {
  if (user.role === 'admin') return;
  if (user.role !== 'mentor' || !course || course.docente_id !== user.id) {
    throw new ForbiddenException('Solo puedes gestionar los cursos que impartes');
  }
  if (isBusinessCategory(course.category)) {
    throw new ForbiddenException('Solo Administración puede gestionar los cursos de Habilidades empresariales.');
  }
}
