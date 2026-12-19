import { AcademicYearsService } from '@/features/academic-years/academic-years.service.js';
import { UsersService } from '@/features/users/users.service.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ClassesRepository } from './classes.repository.js';
import { ClassesService } from './classes.service.js';

function createClassesRepositoryMock() {
  return {
    findByAcademicYearId: vi.fn<ClassesRepository['findByAcademicYearId']>(),
    findById: vi.fn<ClassesRepository['findById']>(),
    create: vi.fn<ClassesRepository['create']>(),
    updateHomeroomTeacher: vi.fn<ClassesRepository['updateHomeroomTeacher']>(),
  };
}

function createAcademicYearsServiceMock() {
  return {
    getById: vi.fn<AcademicYearsService['getById']>(),
  };
}

function createUsersServiceMock() {
  return {
    getActiveUserById: vi.fn<UsersService['getActiveUserById']>(),
  };
}

type YearResult = Awaited<ReturnType<AcademicYearsService['getById']>>;

describe('ClassesService', () => {
  let classesRepository: ReturnType<typeof createClassesRepositoryMock>;
  let academicYearsService: ReturnType<typeof createAcademicYearsServiceMock>;
  let usersService: ReturnType<typeof createUsersServiceMock>;
  let service: ClassesService;

  beforeEach(async () => {
    classesRepository = createClassesRepositoryMock();
    academicYearsService = createAcademicYearsServiceMock();
    usersService = createUsersServiceMock();

    const module = await Test.createTestingModule({
      providers: [
        ClassesService,
        { provide: ClassesRepository, useValue: classesRepository },
        { provide: AcademicYearsService, useValue: academicYearsService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get(ClassesService);
  });

  describe('getByAcademicYear', () => {
    it.each(['draft', 'closed'] as const)(
      'разрешает читать год со статусом %s учителю с ролью администратора',
      async (status) => {
        academicYearsService.getById.mockResolvedValue({
          id: 2,
          status,
          start_year: 2027,
        });
        classesRepository.findByAcademicYearId.mockResolvedValue([]);

        await expect(
          service.getByAcademicYear(2, ['teacher', 'admin']),
        ).resolves.toEqual([]);
        expect(classesRepository.findByAcademicYearId).toHaveBeenCalledWith(2);
      },
    );
  });

  describe('create', () => {
    it.each<[string, YearResult, Error]>([
      [
        'учебный год не найден',
        undefined,
        new NotFoundException('Учебный год не найден'),
      ],
      [
        'учебный год закрыт',
        { id: 1, status: 'closed', start_year: 2026 },
        new ConflictException(
          'Нельзя создавать классы в закрытом учебном году',
        ),
      ],
    ])(
      'проверяет год раньше поиска учителя: %s',
      async (_label, year, error) => {
        academicYearsService.getById.mockResolvedValue(year);

        await expect(
          service.create({
            classNumber: 5,
            academicYearId: 1,
            homeroomTeacherId: 'teacher-1',
          }),
        ).rejects.toThrow(error);
        expect(usersService.getActiveUserById).not.toHaveBeenCalled();
        expect(classesRepository.create).not.toHaveBeenCalled();
      },
    );

    it('не назначает администратора без роли teacher', async () => {
      academicYearsService.getById.mockResolvedValue({
        id: 1,
        status: 'current',
        start_year: 2026,
      });
      usersService.getActiveUserById.mockResolvedValue({
        id: 'admin-1',
        email: 'admin@school.test',
        login: null,
        name: 'Сергей',
        middleName: null,
        lastName: 'Админов',
        roles: ['admin'],
      });

      await expect(
        service.create({
          classNumber: 5,
          academicYearId: 1,
          homeroomTeacherId: 'admin-1',
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'Классным руководителем может быть только учитель',
        ),
      );
      expect(classesRepository.create).not.toHaveBeenCalled();
    });

    it.each<['year-not-found' | 'year-closed', Error]>([
      ['year-not-found', new NotFoundException('Учебный год не найден')],
      [
        'year-closed',
        new ConflictException(
          'Нельзя создавать классы в закрытом учебном году',
        ),
      ],
    ])('обрабатывает результат репозитория %s', async (result, error) => {
      academicYearsService.getById.mockResolvedValue({
        id: 1,
        status: 'current',
        start_year: 2026,
      });
      classesRepository.create.mockResolvedValue(result);

      await expect(
        service.create({ classNumber: 5, academicYearId: 1 }),
      ).rejects.toThrow(error);
    });
  });

  describe('updateHomeroomTeacher', () => {
    it('проверяет закрытый год раньше поиска учителя', async () => {
      classesRepository.findById.mockResolvedValue({
        id: 'class-1',
        academic_year_id: 1,
      });
      academicYearsService.getById.mockResolvedValue({
        id: 1,
        status: 'closed',
        start_year: 2026,
      });

      await expect(
        service.updateHomeroomTeacher('class-1', 'teacher-1'),
      ).rejects.toThrow(
        new ConflictException('Нельзя изменять классы в закрытом учебном году'),
      );
      expect(usersService.getActiveUserById).not.toHaveBeenCalled();
      expect(classesRepository.updateHomeroomTeacher).not.toHaveBeenCalled();
    });

    it('снимает классного руководителя при null без поиска пользователя', async () => {
      classesRepository.findById.mockResolvedValue({
        id: 'class-1',
        academic_year_id: 1,
      });
      academicYearsService.getById.mockResolvedValue({
        id: 1,
        status: 'current',
        start_year: 2026,
      });
      classesRepository.updateHomeroomTeacher.mockResolvedValue({
        id: 'class-1',
        class_number: 5,
        academic_year_id: 1,
      });

      const result = await service.updateHomeroomTeacher('class-1', null);

      expect(usersService.getActiveUserById).not.toHaveBeenCalled();
      expect(classesRepository.updateHomeroomTeacher).toHaveBeenCalledWith(
        'class-1',
        1,
        null,
      );
      expect(result).toEqual({
        id: 'class-1',
        classNumber: 5,
        academicYearId: 1,
        homeroomTeacher: null,
      });
    });

    it.each<['year-not-found' | 'year-closed' | undefined, Error]>([
      ['year-not-found', new NotFoundException('Учебный год не найден')],
      [
        'year-closed',
        new ConflictException('Нельзя изменять классы в закрытом учебном году'),
      ],
      [undefined, new NotFoundException('Класс не найден')],
    ])('обрабатывает результат репозитория %s', async (result, error) => {
      classesRepository.findById.mockResolvedValue({
        id: 'class-1',
        academic_year_id: 1,
      });
      academicYearsService.getById.mockResolvedValue({
        id: 1,
        status: 'current',
        start_year: 2026,
      });
      classesRepository.updateHomeroomTeacher.mockResolvedValue(result);

      await expect(
        service.updateHomeroomTeacher('class-1', null),
      ).rejects.toThrow(error);
    });
  });
});
