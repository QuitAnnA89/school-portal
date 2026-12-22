import { AcademicYearsService } from '@/features/academic-years/index.js';
import { SchoolBreaksService } from '@/features/school-breaks/index.js';
import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { BellTimesRepository } from './bell-times.repository.js';
import { BellTimesService } from './bell-times.service.js';

function createBellTimesRepositoryMock() {
  return {
    findSchedules: vi.fn<BellTimesRepository['findSchedules']>(),
    saveSchedules: vi.fn<BellTimesRepository['saveSchedules']>(),
  };
}

function createAcademicYearsServiceMock() {
  return { getById: vi.fn<AcademicYearsService['getById']>() };
}

function createSchoolBreaksServiceMock() {
  return { isSchoolDay: vi.fn<SchoolBreaksService['isSchoolDay']>() };
}

describe('BellTimesService', () => {
  let repository: ReturnType<typeof createBellTimesRepositoryMock>;
  let academicYearsService: ReturnType<typeof createAcademicYearsServiceMock>;
  let schoolBreaksService: ReturnType<typeof createSchoolBreaksServiceMock>;
  let service: BellTimesService;

  beforeEach(async () => {
    repository = createBellTimesRepositoryMock();
    academicYearsService = createAcademicYearsServiceMock();
    schoolBreaksService = createSchoolBreaksServiceMock();

    const module = await Test.createTestingModule({
      providers: [
        BellTimesService,
        { provide: BellTimesRepository, useValue: repository },
        { provide: AcademicYearsService, useValue: academicYearsService },
        { provide: SchoolBreaksService, useValue: schoolBreaksService },
      ],
    }).compile();
    service = module.get(BellTimesService);
  });

  describe('saveBellTimes', () => {
    it('отклоняет перекрывающиеся блоки до записи', async () => {
      const academicYearId = 7;
      academicYearsService.getById.mockResolvedValue({
        id: academicYearId,
        start_year: 2026,
        status: 'current',
      });

      await expect(
        service.saveBellTimes(
          {
            academicYearId,
            days: [
              {
                classId: '00000000-0000-4000-8000-000000000001',
                weekday: 'monday',
                effectiveFrom: '2026-09-07',
                oneOff: false,
                blocks: [
                  { type: 'lesson', startTime: '08:30', endTime: '09:10' },
                  { type: 'break', startTime: '09:05', endTime: '09:20' },
                ],
              },
            ],
          },
          ['deputy'],
        ),
      ).rejects.toThrow(
        new BadRequestException('Блоки расписания не должны пересекаться'),
      );
      expect(repository.saveSchedules).not.toHaveBeenCalled();
    });
  });

  describe('previewShortDay', () => {
    it('сохраняет время обеда и длительность короткого урока и допзанятия', async () => {
      const academicYearId = 7;
      const classId = '00000000-0000-4000-8000-000000000001';
      const date = '2026-09-07';
      academicYearsService.getById.mockResolvedValue({
        id: academicYearId,
        start_year: 2026,
        status: 'current',
      });
      schoolBreaksService.isSchoolDay.mockResolvedValue(true);
      const rows = [
        ['lesson', '08:30:00', '09:10:00'],
        ['lesson', '09:10:00', '09:30:00'],
        ['extra', '09:30:00', '10:10:00'],
        ['lunch', '10:10:00', '10:30:00'],
        ['lesson', '10:30:00', '11:10:00'],
      ] as const;
      repository.findSchedules.mockResolvedValue(
        rows.map(([type, start_time, end_time], index) => ({
          id: 8,
          class_id: classId,
          weekday: 'monday',
          effective_from: '2026-09-01',
          one_off: false,
          position: index + 1,
          type,
          start_time,
          end_time,
        })),
      );

      await expect(
        service.previewShortDay(
          {
            academicYearId,
            date,
            classIds: [classId],
            lessonMinutes: 30,
            keepLunchTime: true,
          },
          ['deputy'],
        ),
      ).resolves.toEqual({
        academicYearId,
        days: [
          {
            classId,
            weekday: 'monday',
            effectiveFrom: date,
            oneOff: true,
            blocks: [
              { type: 'lesson', startTime: '08:30', endTime: '09:00' },
              { type: 'lesson', startTime: '09:00', endTime: '09:20' },
              { type: 'extra', startTime: '09:20', endTime: '10:00' },
              { type: 'break', startTime: '10:00', endTime: '10:10' },
              { type: 'lunch', startTime: '10:10', endTime: '10:30' },
              { type: 'lesson', startTime: '10:30', endTime: '11:00' },
            ],
          },
        ],
      });
    });
  });
});
