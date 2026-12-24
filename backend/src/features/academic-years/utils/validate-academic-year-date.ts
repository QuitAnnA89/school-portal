import { parseCalendarDate } from '@/features/school-breaks/utils/index.js';
import { BadRequestException } from '@nestjs/common';
import { getAcademicYearBounds } from './get-academic-year-bounds.js';

export function validateAcademicYearDate(date: string, startYear: number) {
  const parsed = parseCalendarDate(date);
  if (parsed === undefined) {
    throw new BadRequestException('Указана несуществующая календарная дата');
  }
  const { minDate, maxDate } = getAcademicYearBounds(startYear);
  if (date < minDate || date > maxDate) {
    throw new BadRequestException(
      'Дата должна входить в границы учебного года',
    );
  }
  return { parsed, maxDate };
}
