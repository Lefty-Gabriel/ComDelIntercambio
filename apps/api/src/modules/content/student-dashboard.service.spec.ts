import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { StudentDashboardService } from './student-dashboard.service.js';

const student: AuthenticatedUser = {
  id: 'student-1',
  email: 'student@example.com',
  fullName: 'Student One',
  role: 'estudiante',
};

function progressPersistence() {
  let savedProgress: Record<string, unknown> | undefined;

  const database = {
    client: {
      schema: () => ({
        from: (table: string) => {
          const query: any = {
            select: () => query,
            eq: () => query,
            upsert: (input: Record<string, unknown>) => {
              savedProgress = input;
              return query;
            },
            maybeSingle: async () => ({
              data:
                table === 'lessons'
                  ? { id: 'lesson-1', module_id: 'module-1' }
                  : { course_id: 'course-1' },
              error: null,
            }),
            single: async () => ({
              data: {
                lesson_id: savedProgress?.lesson_id,
                completed: savedProgress?.completed,
                completed_at: savedProgress?.completed_at,
                updated_at: savedProgress?.updated_at,
              },
              error: null,
            }),
          };
          return query;
        },
      }),
    },
  } as any;

  return {
    database,
    getSavedProgress: () => savedProgress,
  };
}

function resourcePersistence(
  source: { storagePath?: string; externalUrl?: string } = {
    storagePath: 'course-1/guide.pdf',
  },
) {
  let requestedBucket = '';
  const database = {
    client: {
      schema: () => ({
        from: (table: string) => {
          const query: any = {
            select: () => query,
            eq: () => query,
            maybeSingle: async () => ({
              data:
                table === 'lesson_resources'
                  ? {
                      id: 'resource-1',
                      lesson_id: 'lesson-1',
                      title: 'Guide',
                      storage_path: source.storagePath ?? null,
                      external_url: source.externalUrl ?? null,
                    }
                  : table === 'lessons'
                    ? { id: 'lesson-1', module_id: 'module-1' }
                    : { course_id: 'course-1' },
              error: null,
            }),
          };
          return query;
        },
      }),
      storage: {
        from: (bucket: string) => {
          requestedBucket = bucket;
          return {
            createSignedUrl: async () => ({
              data: { signedUrl: 'https://storage.example.com/guide.pdf' },
              error: null,
            }),
          };
        },
      },
    },
  } as any;
  return { database, getRequestedBucket: () => requestedBucket };
}

describe('StudentDashboardService', () => {
  it.each([true, false])('uses the single personal mentor across courses (assigned: %s)', async (assigned) => {
    const rows = ['course-1', 'course-2'].map((id, index) => ({ course: {
      id, title: id, docente_id: index ? 'other-teacher' : null,
      created_at: '2026-10-30T00:00:00Z',
    } }));
    const query: any = { select: () => query, eq: () => query,
      then: (resolve: any) => Promise.resolve({ data: rows, error: null }).then(resolve) };
    const service: any = new StudentDashboardService({ client: { schema: () => ({ from: () => query }) } } as any, {} as any);
    for (const method of ['loadModules', 'loadUpcomingClasses', 'loadAnnouncements', 'loadLessons',
      'loadProgress', 'loadResources', 'loadNotes', 'loadQuestions']) service[method] = async () => [];
    service.loadAssignedMentor = async () => assigned ? [{ id: 'personal', full_name: 'Mentor personal', title: 'Guía', avatar_url: '' }] : [];
    const dashboard = await service.getDashboard(student);
    expect(dashboard.mentors).toHaveLength(assigned ? 1 : 0);
    expect(dashboard.courses).toHaveLength(2);
    for (const course of dashboard.courses) {
      expect(course.mentorName).toBe(assigned ? 'Mentor personal' : 'Mentor por asignar');
      expect(course.mentorAvatar).toBe('');
    }
    expect(dashboard.courses.find((course: any) => course.id === 'course-2').docenteId).toBe('other-teacher');
  });
  it('rejects dashboard access for non-student roles', async () => {
    const service = new StudentDashboardService({} as any, {} as any);
    await expect(
      service.getDashboard({ ...student, role: 'mentor' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('loads lessons and materials only from the assigned modules', async () => {
    const rows = [{
      allowed_module_ids: ['allowed'],
      course: { id: 'course-1', title: 'Program', created_at: '2026-12-04' },
    }];
    const query: any = { select: () => query, eq: () => query,
      then: (resolve: any) => Promise.resolve({ data: rows, error: null }).then(resolve) };
    const service: any = new StudentDashboardService(
      { client: { schema: () => ({ from: () => query }) } } as any, {} as any,
    );
    const allowed = { id: 'allowed', course_id: 'course-1', title: 'Allowed', position: 0 };
    service.loadModules = async () => [allowed, { ...allowed, id: 'hidden' }];
    service.loadLessons = vi.fn().mockResolvedValue([]);
    for (const method of ['loadAssignedMentor', 'loadUpcomingClasses', 'loadAnnouncements',
      'loadProgress', 'loadResources', 'loadNotes', 'loadQuestions']) service[method] = async () => [];
    const dashboard = await service.getDashboard(student);
    expect(service.loadLessons).toHaveBeenCalledWith([allowed]);
    expect(dashboard.courses[0].modules.map((module: any) => module.id)).toEqual(['allowed']);
  });

  it.each([true, false])('restores the older enrollment query only on a legacy database (%s)', async (legacy) => {
    const selections: string[] = [];
    const rows = [{ course: { id: 'course-1', title: 'Course', created_at: '2026-12-04' } }];
    const query: any = { eq: () => query, select: (columns: string) => {
      selections.push(columns);
      return query;
    }, then: (resolve: any) => Promise.resolve(selections.at(-1)?.includes('allowed_module_ids')
      ? { data: null, error: { code: '42703', message: 'column active_enrollments.allowed_module_ids does not exist' } }
      : { data: rows, error: null }).then(resolve) };
    const service: any = new StudentDashboardService(
      { client: { schema: () => ({ from: () => query }) } } as any,
      { isLegacyModuleSchema: async () => legacy } as any,
    );
    for (const method of ['loadModules', 'loadLessons', 'loadResources', 'loadProgress', 'loadNotes',
      'loadQuestions', 'loadAssignedMentor', 'loadUpcomingClasses', 'loadAnnouncements']) service[method] = async () => [];
    const dashboard = service.getDashboard(student);
    if (legacy) {
      expect((await dashboard).courses[0].id).toBe('course-1');
      expect(selections).toHaveLength(2);
    } else {
      await expect(dashboard).rejects.toBeInstanceOf(BadRequestException);
      expect(selections).toHaveLength(1);
    }
  });

  it('rejects progress updates outside enrolled courses', async () => {
    const { database } = progressPersistence();
    const service = new StudentDashboardService(database, {
      contentEnrollment: async () => null,
    } as any);

    await expect(
      service.updateLessonProgress(student, 'lesson-1', true),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('persists progress for an enrolled student', async () => {
    const { database, getSavedProgress } = progressPersistence();
    const service = new StudentDashboardService(database, {
      contentEnrollment: async () => ({ allowed_module_ids: null }),
    } as any);

    const result = await service.updateLessonProgress(
      student,
      'lesson-1',
      true,
    );

    expect(getSavedProgress()).toMatchObject({
      student_id: student.id,
      lesson_id: 'lesson-1',
      completed: true,
    });
    expect(result).toMatchObject({ lessonId: 'lesson-1', completed: true });
  });

  it('rejects resource access outside enrolled courses', async () => {
    const { database } = resourcePersistence();
    const service = new StudentDashboardService(database, {
      contentEnrollment: async () => null,
    } as any);

    await expect(
      service.getResourceAccess(student, 'resource-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies a direct material request for a module excluded from the enrollment', async () => {
    const { database, getRequestedBucket } = resourcePersistence();
    const service = new StudentDashboardService(database, {
      contentEnrollment: async () => ({ allowed_module_ids: ['another-module'] }),
    } as any);
    await expect(service.getResourceAccess(student, 'resource-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(getRequestedBucket()).toBe('');
  });

  it('creates a temporary URL for a private course resource', async () => {
    const { database, getRequestedBucket } = resourcePersistence();
    const service = new StudentDashboardService(database, {
      contentEnrollment: async () => ({ allowed_module_ids: ['module-1'] }),
    } as any);

    const result = await service.getResourceAccess(student, 'resource-1');

    expect(getRequestedBucket()).toBe('course-resources');
    expect(result).toMatchObject({
      url: 'https://storage.example.com/guide.pdf',
      sourceType: 'storage',
      expiresIn: 600,
    });
  });

  it('rejects unsafe external resource protocols', async () => {
    const { database } = resourcePersistence({
      externalUrl: 'javascript:alert(1)',
    });
    const service = new StudentDashboardService(database, {
      contentEnrollment: async () => ({ allowed_module_ids: null }),
    } as any);

    await expect(
      service.getResourceAccess(student, 'resource-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('persists a private lesson note for an enrolled student', async () => {
    let saved: Record<string, unknown> | undefined;
    const query: any = {
      upsert: (input: Record<string, unknown>) => {
        saved = input;
        return query;
      },
      select: () => query,
      single: async () => ({
        data: {
          lesson_id: saved?.lesson_id,
          content: saved?.content,
          updated_at: saved?.updated_at,
        },
        error: null,
      }),
    };
    const service = new StudentDashboardService(
      { client: { schema: () => ({ from: () => query }) } } as any,
      {} as any,
    ) as any;
    service.assertStudentLessonAccess = async () => 'course-1';

    const result = await service.saveLessonNote(
      student,
      'lesson-1',
      'My private note',
    );

    expect(saved).toMatchObject({
      student_id: student.id,
      lesson_id: 'lesson-1',
      content: 'My private note',
    });
    expect(result).toMatchObject({
      lessonId: 'lesson-1',
      content: 'My private note',
    });
  });

  it('persists a lesson question for an enrolled student', async () => {
    let saved: Record<string, unknown> | undefined;
    const query: any = {
      insert: (input: Record<string, unknown>) => {
        saved = input;
        return query;
      },
      select: () => query,
      single: async () => ({
        data: {
          id: 'question-1',
          lesson_id: saved?.lesson_id,
          question: saved?.question,
          status: 'pending',
          mentor_reply: null,
          answered_at: null,
          created_at: '2026-10-23T12:00:00.000Z',
          updated_at: '2026-10-23T12:00:00.000Z',
        },
        error: null,
      }),
    };
    const service = new StudentDashboardService(
      { client: { schema: () => ({ from: () => query }) } } as any,
      {} as any,
    ) as any;
    service.assertStudentLessonAccess = async () => 'course-1';

    const result = await service.createLessonQuestion(
      student,
      'lesson-1',
      ' How does this work? ',
    );

    expect(saved).toMatchObject({
      student_id: student.id,
      lesson_id: 'lesson-1',
      question: 'How does this work?',
    });
    expect(result).toMatchObject({
      id: 'question-1',
      status: 'pending',
    });
  });
});
