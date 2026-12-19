import { AcademicYearsService } from '@/features/academic-years/academic-years.service.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TermsRepository } from './terms.repository.js';
import { TermsService } from './terms.service.js';

function createTermsRepositoryMock() {
  return {
    findByAcademicYearId: vi.fn<TermsRepository['findByAcademicYearId']>(),
    save: vi.fn<TermsRepository['save']>(),
  };
}

function createAcademicYearsServiceMock() {
  return {
    getById: vi.fn<AcademicYearsService['getById']>(),
  };
}

type YearRow = NonNullable<
  Awaited<ReturnType<AcademicYearsService['getById']>>
>;
type TermInput = { number: number; startDate: string; endDate: string };

const term = (
  number: number,
  startDate: string,
  endDate: string,
): TermInput => ({ number, startDate, endDate });

function validTerms(startYear = 2026): TermInput[] {
  return [
    term(1, `${startYear}-09-01`, `${startYear}-11-22`),
    term(2, `${startYear}-11-23`, `${startYear + 1}-02-28`),
    term(3, `${startYear + 1}-03-01`, `${startYear + 1}-05-31`),
  ];
}

function changeTerm(
  terms: TermInput[],
  index: number,
  overrides: Partial<TermInput>,
): TermInput[] {
  return terms.map((item, i) =>
    i === index ? { ...item, ...overrides } : item,
  );
}

describe('TermsService', () => {
  let termsRepository: ReturnType<typeof createTermsRepositoryMock>;
  let academicYearsService: ReturnType<typeof createAcademicYearsServiceMock>;
  let service: TermsService;

  beforeEach(async () => {
    termsRepository = createTermsRepositoryMock();
    academicYearsService = createAcademicYearsServiceMock();
    const module = await Test.createTestingModule({
      providers: [
        TermsService,
        { provide: TermsRepository, useValue: termsRepository },
        { provide: AcademicYearsService, useValue: academicYearsService },
      ],
    }).compile();
    service = module.get(TermsService);
  });

  function makeYear(overrides: Partial<YearRow> = {}): YearRow {
    return { id: 1, status: 'current', start_year: 2026, ...overrides };
  }

  const saveTerms = (terms: TermInput[], academicYearId = 1) =>
    service.save({ academicYearId, terms });

  describe('getByAcademicYear', () => {
    it.each(['draft', 'closed'] as const)(
      'разрешает читать год со статусом %s учителю с ролью администратора',
      async (status) => {
        academicYearsService.getById.mockResolvedValue(makeYear({ status }));
        termsRepository.findByAcademicYearId.mockResolvedValue([]);

        await expect(
          service.getByAcademicYear(1, ['teacher', 'admin']),
        ).resolves.toEqual([]);
        expect(termsRepository.findByAcademicYearId).toHaveBeenCalledWith(1);
      },
    );
  });

  describe('save', () => {
    it.each<[string, YearRow | undefined, Error]>([
      [
        'учебный год не найден',
        undefined,
        new NotFoundException('Учебный год не найден'),
      ],
      [
        'учебный год закрыт',
        makeYear({ status: 'closed' }),
        new ConflictException(
          'Нельзя изменять триместры в закрытом учебном году',
        ),
      ],
    ])('проверяет год раньше триместров: %s', async (_label, year, error) => {
      academicYearsService.getById.mockResolvedValue(year);
      const terms = changeTerm(validTerms(), 0, { endDate: '2026-09-01' });

      await expect(saveTerms(terms)).rejects.toThrow(error);
      expect(termsRepository.save).not.toHaveBeenCalled();
    });

    it.each<[string, number, Partial<TermInput>, string]>([
      [
        'номер повторяется',
        1,
        { number: 1 },
        'Необходимо передать триместры с номерами 1, 2 и 3 по одному разу',
      ],
      [
        'номер пропущен',
        2,
        { number: 4 },
        'Необходимо передать триместры с номерами 1, 2 и 3 по одному разу',
      ],
      [
        '31 сентября',
        0,
        { endDate: '2026-09-31' },
        'Указана несуществующая календарная дата',
      ],
      [
        '29 февраля 2027',
        1,
        { endDate: '2027-02-29' },
        'Указана несуществующая календарная дата',
      ],
      [
        '13-й месяц',
        2,
        { startDate: '2027-13-01' },
        'Указана несуществующая календарная дата',
      ],
      [
        'начало до 1 сентября',
        0,
        { startDate: '2026-08-31' },
        'Даты триместров должны входить в границы учебного года',
      ],
      [
        'конец позже 31 августа',
        2,
        { endDate: '2027-09-01' },
        'Даты триместров должны входить в границы учебного года',
      ],
      [
        'начало равно концу',
        0,
        { startDate: '2026-11-22' },
        'Начало триместра должно быть раньше его конца',
      ],
      [
        'начало позже конца',
        2,
        { startDate: '2027-06-01' },
        'Начало триместра должно быть раньше его конца',
      ],
      [
        'второй на конце первого',
        1,
        { startDate: '2026-11-22' },
        'Следующий триместр должен начинаться после окончания предыдущего',
      ],
      [
        'третий до конца второго',
        2,
        { startDate: '2027-02-15' },
        'Следующий триместр должен начинаться после окончания предыдущего',
      ],
    ])(
      'выбрасывает BadRequestException, если %s',
      async (_label, index, overrides, message) => {
        academicYearsService.getById.mockResolvedValue(makeYear());
        const terms = changeTerm(validTerms(), index, overrides);

        await expect(saveTerms(terms)).rejects.toThrow(
          new BadRequestException(message),
        );
        expect(termsRepository.save).not.toHaveBeenCalled();
      },
    );

    it('сортирует триместры и допускает перерывы и 29 февраля високосного года', async () => {
      academicYearsService.getById.mockResolvedValue(
        makeYear({ id: 7, status: 'draft', start_year: 2027 }),
      );
      const terms = [
        term(1, '2027-09-01', '2027-09-30'),
        term(2, '2027-10-15', '2028-02-29'),
        term(3, '2028-03-01', '2028-08-31'),
      ];
      termsRepository.save.mockResolvedValue([
        {
          id: 11,
          academic_year_id: 7,
          number: 1,
          start_date: '2027-09-01',
          end_date: '2027-09-30',
        },
        {
          id: 12,
          academic_year_id: 7,
          number: 2,
          start_date: '2027-10-15',
          end_date: '2028-02-29',
        },
        {
          id: 13,
          academic_year_id: 7,
          number: 3,
          start_date: '2028-03-01',
          end_date: '2028-08-31',
        },
      ]);

      const result = await saveTerms([terms[2], terms[0], terms[1]], 7);

      expect(termsRepository.save).toHaveBeenCalledWith(7, [
        { number: 1, start_date: '2027-09-01', end_date: '2027-09-30' },
        { number: 2, start_date: '2027-10-15', end_date: '2028-02-29' },
        { number: 3, start_date: '2028-03-01', end_date: '2028-08-31' },
      ]);
      expect(result).toEqual([
        { id: 11, academicYearId: 7, ...terms[0] },
        { id: 12, academicYearId: 7, ...terms[1] },
        { id: 13, academicYearId: 7, ...terms[2] },
      ]);
    });

    it.each<['year-not-found' | 'year-closed', Error]>([
      ['year-not-found', new NotFoundException('Учебный год не найден')],
      [
        'year-closed',
        new ConflictException(
          'Нельзя изменять триместры в закрытом учебном году',
        ),
      ],
    ])(
      'выбрасывает ошибку при результате репозитория %s',
      async (result, error) => {
        academicYearsService.getById.mockResolvedValue(makeYear());
        termsRepository.save.mockResolvedValue(result);

        await expect(saveTerms(validTerms())).rejects.toThrow(error);
      },
    );
  });
});
