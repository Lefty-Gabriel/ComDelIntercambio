import { CoursesService } from './courses.service.js';
import { ForbiddenException } from '@nestjs/common';
const actor = (role = 'mentor') => ({ id: 'mentor', role }) as any;
function setup(assigned = true, targetRole = 'estudiante', category = 'Mentorías para becas') {
  let filter: any = {};
  let saved: any;
  const query: any = {
    select: () => query,
    eq: (key: string, value: any) => {
      filter[key] = value;
      return query;
    },
    maybeSingle: async () => ({
      data: { id: 'student', role: targetRole, category, docente_id: assigned ? 'mentor' : 'other' },
      error: null,
    }),
    upsert: (input: any) => {
      saved = input;
      return query;
    },
    single: async () => ({ data: saved, error: null }),
  };
  const service = new CoursesService({
    client: { schema: () => ({ from: () => query }) },
  } as any);
  return { service, saved: () => saved, filters: () => filter };
}
describe('mentor enrollment autonomy', () => {
  it('returns only student directory fields after checking the assigned course', async () => {
    let owner = 'mentor';
    const query: any = { select: vi.fn(() => query), eq: vi.fn(() => query), order: () => query,
      maybeSingle: async () => ({ data: { docente_id: owner, category: 'Mentorías para becas' } }),
      range: vi.fn(async () => ({ data: [{ id: 'student', full_name: 'Alumna', email: 'alumna@example.test' }], count: 1, error: null })) };
    const from = vi.fn(() => query);
    const service = new CoursesService({ client: { schema: () => ({ from }) } } as any);
    expect(await service.enrollmentCandidates('course', actor())).toEqual({ items: [{ id: 'student', fullName: 'Alumna', email: 'alumna@example.test' }], total: 1 });
    expect(query.eq).toHaveBeenCalledWith('role', 'estudiante');
    expect(query.range).toHaveBeenCalledWith(0, 49);
    from.mockClear();
    owner = 'other';
    await expect(service.enrollmentCandidates('course', actor())).rejects.toBeInstanceOf(ForbiddenException);
    expect(from).toHaveBeenCalledExactlyOnceWith('courses');
  });
  it('allows assigned mentors to enroll students and activate their enrollment', async () => {
    const { service, saved } = setup();
    await service.enroll('course', 'student', actor());
    expect(saved()).toMatchObject({
      course_id: 'course',
      student_id: 'student',
      granted_by: 'mentor',
      status: 'active',
    });
  });
  it('reserves business program enrollment for administrators, including enrollments by email', async () => {
    const { service, saved, filters } = setup(true, 'estudiante', 'Mentoría de emprendimiento');
    for (const operation of [
      () => service.enroll('course', 'student', actor()),
      () => service.enrollByEmail('course', 'student@example.com', actor()),
      () => service.enrollmentCandidates('course', actor()),
    ]) {
      await expect(operation()).rejects.toThrow('Solo Administración');
    }
    expect(saved()).toBeUndefined();
    expect(filters()).not.toHaveProperty('email');
    await service.enroll('course', 'student', actor('admin'));
    expect(saved()).toMatchObject({ course_id: 'course', student_id: 'student' });
  });
  it('denies a mentor access to another mentor course before looking up students', async () => {
    const { service, saved, filters } = setup(false);
    await expect(
      service.enrollByEmail('course', 'student@example.com', actor()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(saved()).toBeUndefined();
    expect(filters()).toEqual({ id: 'course' });
  });
  it.each(['mentor', 'admin', 'soporte'])(
    'does not enroll a target with role %s',
    async (role) => {
      const { service, saved } = setup(true, role);
      await expect(
        service.enroll('course', 'target', actor()),
      ).rejects.toThrow();
      expect(saved()).toBeUndefined();
    },
  );
  it('normalizes the exact email and restricts the lookup to student profiles', async () => {
    const { service, filters } = setup();
    await service.enrollByEmail('course', ' STUDENT@EXAMPLE.COM ', actor());
    expect(filters()).toMatchObject({
      email: 'student@example.com',
      role: 'estudiante',
    });
  });
  it.each(['estudiante', 'soporte'])(
    'denies %s enrollment management',
    async (role) => {
      await expect(
        setup().service.enroll('course', 'student', actor(role)),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );
});
