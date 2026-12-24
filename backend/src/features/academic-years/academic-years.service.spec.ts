import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AcademicYearsRepository } from './academic-years.repository.js';
import { AcademicYearsService } from './academic-years.service.js';

function createAcademicYearsRepositoryMock() {
  return {
    findCurrentAndDraftYears:
      vi.fn<AcademicYearsRepository['findCurrentAndDraftYears']>(),
    startNextYear: vi.fn<AcademicYearsRepository['startNextYear']>(),
  };
}

type YearRow = Awaited<
  ReturnType<AcademicYearsRepository['findCurrentAndDraftYears']>
>[number];

function makeYear(overrides: Partial<YearRow> = {}): YearRow {
  return {
    id: 1,
    start_year: 2026,
    status: 'current',
    max_class_number: 7,
    ...overrides,
  };
}

describe('AcademicYearsService', () => {
  let repository: ReturnType<typeof createAcademicYearsRepositoryMock>;
  let service: AcademicYearsService;

  beforeEach(async () => {
    repository = createAcademicYearsRepositoryMock();

    const module = await Test.createTestingModule({
      providers: [
        AcademicYearsService,
        {
          provide: AcademicYearsRepository,
          useValue: repository,
        },
      ],
    }).compile();
    service = module.get(AcademicYearsService);
  });

  describe('getAccessibleYears', () => {
    it('выбирает текущий год и черновик по статусу независимо от порядка строк', async () => {
      repository.findCurrentAndDraftYears.mockResolvedValue([
        makeYear({
          id: 2,
          start_year: 2027,
          status: 'draft',
          max_class_number: 9,
        }),
        makeYear({ id: 1, start_year: 2026, status: 'current' }),
      ]);

      const years = await service.getAccessibleYears(['director']);

      expect(years).toEqual({
        current: { id: 1, startYear: 2026, maxClassNumber: 7 },
        draft: { id: 2, startYear: 2027, maxClassNumber: 9 },
      });
    });

    it.each<[string, YearRow[]]>([
      [
        'нет текущего года',
        [makeYear({ id: 2, start_year: 2027, status: 'draft' })],
      ],
      [
        'нет черновика',
        [makeYear({ id: 1, start_year: 2026, status: 'current' })],
      ],
    ])('выбрасывает NotFoundException, если %s', async (_label, rows) => {
      repository.findCurrentAndDraftYears.mockResolvedValue(rows);

      await expect(service.getAccessibleYears(['deputy'])).rejects.toThrow(
        new NotFoundException('Текущий учебный год или черновик не создан'),
      );
    });

    it('отклоняет черновик не следующего учебного года', async () => {
      repository.findCurrentAndDraftYears.mockResolvedValue([
        makeYear({ id: 1, start_year: 2026, status: 'current' }),
        makeYear({ id: 2, start_year: 2028, status: 'draft' }),
      ]);

      await expect(service.getAccessibleYears(['deputy'])).rejects.toThrow(
        new ConflictException(
          'Нет корректного черновика следующего учебного года',
        ),
      );
    });
  });

  describe('startNextYear', () => {
    it.each([
      ['not-current', 'Указанный учебный год больше не текущий'],
      ['invalid-draft', 'Нет корректного черновика следующего учебного года'],
    ] as const)(
      'преобразует результат репозитория %s в ошибку',
      async (result, message) => {
        repository.startNextYear.mockResolvedValue(result);

        await expect(
          service.startNextYear({ currentYearId: 1 }, 'actor-id'),
        ).rejects.toThrow(new ConflictException(message));
      },
    );
  });
});
