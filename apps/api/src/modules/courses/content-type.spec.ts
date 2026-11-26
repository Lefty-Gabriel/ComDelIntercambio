import { validate } from 'class-validator';
import { CreateCourseDto } from './dto/create-course.dto.js';

describe('course content type validation', () => {
  it('accepts custom and existing types and rejects empty or oversized values', async () => {
    for (const contentType of ['Diplomado', 'course', 'masterclass', 'workshop']) {
      const dto = Object.assign(new CreateCourseDto(), { title: 'Programa', contentType });
      expect(await validate(dto)).toHaveLength(0);
    }
    for (const contentType of ['', '   ', 'a'.repeat(81)]) {
      const dto = Object.assign(new CreateCourseDto(), { title: 'Programa', contentType });
      expect((await validate(dto)).some(error => error.property === 'contentType')).toBe(true);
    }
  });
});
