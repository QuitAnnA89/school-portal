import { AcademicYearsService } from '@/features/academic-years/index.js';
import { ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SchoolBreaksRepository } from './school-breaks.repository.js';
import { SchoolBreaksService } from './school-breaks.service.js';

function createSchoolBreaksRepositoryMock() {
  return {
    createSchoolBreak: vi.fn<SchoolBreaksRepository['createSchoolBreak']>(),
  };
}

function createAcademicYearsServiceMock() {
  return { getById: vi.fn<AcademicYearsService['getById']>() };
}

describe('SchoolBreaksService', () => {
  let repository: ReturnType<typeof createSchoolBreaksRepositoryMock>;
  let academicYearsService: ReturnType<typeof createAcademicYearsServiceMock>;
  let service: SchoolBreaksService;

  beforeEach(async () => {
    repository = createSchoolBreaksRepositoryMock();
    academicYearsService = createAcademicYearsServiceMock();

    const module = await Test.createTestingModule({
      providers: [
        SchoolBreaksService,
        { provide: SchoolBreaksRepository, useValue: repository },
        { provide: AcademicYearsService, useValue: academicYearsService },
      ],
    }).compile();
    service = module.get(SchoolBreaksService);
  });

  describe('createSchoolBreak', () => {
    it('отклоняет запись в закрытый год до проверки календарной даты', async () => {
      const academicYearId = 7;
      academicYearsService.getById.mockResolvedValue({
        id: academicYearId,
        start_year: 2026,
        status: 'closed',
      });

      await expect(
        service.createSchoolBreak(
          {
            academicYearId,
            name: 'Праздник',
            type: 'holiday',
            startDate: '2027-02-29',
            endDate: '2027-02-29',
          },
          ['deputy'],
          '00000000-0000-4000-8000-000000000002',
        ),
      ).rejects.toThrow(
        new ConflictException(
          'Нельзя изменять календарь закрытого учебного года',
        ),
      );
      expect(repository.createSchoolBreak).not.toHaveBeenCalled();
    });
  });
});
