import { AcademicYearsService } from '@/features/academic-years/index.js';
import { UsersService } from '@/features/users/index.js';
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
    findWithYearById: vi.fn<ClassesRepository['findWithYearById']>(),
    create: vi.fn<ClassesRepository['create']>(),
    updateHomeroomTeacher: vi.fn<ClassesRepository['updateHomeroomTeacher']>(),
  };
}

function createAcademicYearsServiceMock() {
  return { getById: vi.fn<AcademicYearsService['getById']>() };
}

function createUsersServiceMock() {
  return {
    getActiveUserNameAndRoles:
      vi.fn<UsersService['getActiveUserNameAndRoles']>(),
  };
}

type YearResult = Awaited<ReturnType<AcademicYearsService['getById']>>;

describe('ClassesService', () => {
  let repository: ReturnType<typeof createClassesRepositoryMock>;
  let academicYearsService: ReturnType<typeof createAcademicYearsServiceMock>;
  let usersService: ReturnType<typeof createUsersServiceMock>;
  let service: ClassesService;

  beforeEach(async () => {
    repository = createClassesRepositoryMock();
    academicYearsService = createAcademicYearsServiceMock();
    usersService = createUsersServiceMock();

    const module = await Test.createTestingModule({
      providers: [
        ClassesService,
        { provide: ClassesRepository, useValue: repository },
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
        repository.findByAcademicYearId.mockResolvedValue([]);

        await expect(
          service.getByAcademicYear(2, ['teacher', 'admin']),
        ).resolves.toEqual([]);
        expect(repository.findByAcademicYearId).toHaveBeenCalledWith(2);
      },
    );
  });

  describe('create', () => {
    it.each([
      [
        'учебный год не найден',
        undefined,
        NotFoundException,
        'Учебный год не найден',
      ],
      [
        'учебный год закрыт',
        { id: 1, status: 'closed', start_year: 2026 } satisfies YearResult,
        ConflictException,
        'Нельзя создавать классы в закрытом учебном году',
      ],
    ] as const)(
      'проверяет год раньше поиска учителя: %s',
      async (_label, year, Exception, message) => {
        academicYearsService.getById.mockResolvedValue(year);

        await expect(
          service.create({
            classNumber: 5,
            academicYearId: 1,
            homeroomTeacherId: 'teacher-1',
          }),
        ).rejects.toThrow(new Exception(message));
        expect(usersService.getActiveUserNameAndRoles).not.toHaveBeenCalled();
        expect(repository.create).not.toHaveBeenCalled();
      },
    );

    it('не назначает администратора без роли teacher', async () => {
      academicYearsService.getById.mockResolvedValue({
        id: 1,
        status: 'current',
        start_year: 2026,
      });
      usersService.getActiveUserNameAndRoles.mockResolvedValue({
        id: 'admin-1',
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
      expect(repository.create).not.toHaveBeenCalled();
    });

    it.each([
      ['year-not-found', NotFoundException, 'Учебный год не найден'],
      [
        'year-closed',
        ConflictException,
        'Нельзя создавать классы в закрытом учебном году',
      ],
    ] as const)(
      'обрабатывает результат репозитория %s',
      async (result, Exception, message) => {
        academicYearsService.getById.mockResolvedValue({
          id: 1,
          status: 'current',
          start_year: 2026,
        });
        repository.create.mockResolvedValue(result);

        await expect(
          service.create({ classNumber: 5, academicYearId: 1 }),
        ).rejects.toThrow(new Exception(message));
      },
    );
  });

  describe('updateHomeroomTeacher', () => {
    it('проверяет закрытый год раньше поиска учителя', async () => {
      repository.findWithYearById.mockResolvedValue({
        academic_year_id: 1,
        year_status: 'closed',
      });

      await expect(
        service.updateHomeroomTeacher('class-1', 'teacher-1'),
      ).rejects.toThrow(
        new ConflictException('Нельзя изменять классы в закрытом учебном году'),
      );
      expect(usersService.getActiveUserNameAndRoles).not.toHaveBeenCalled();
      expect(repository.updateHomeroomTeacher).not.toHaveBeenCalled();
    });

    it('снимает классного руководителя при null без поиска пользователя', async () => {
      repository.findWithYearById.mockResolvedValue({
        academic_year_id: 1,
        year_status: 'current',
      });
      repository.updateHomeroomTeacher.mockResolvedValue({
        id: 'class-1',
        class_number: 5,
        academic_year_id: 1,
      });

      const result = await service.updateHomeroomTeacher('class-1', null);

      expect(academicYearsService.getById).not.toHaveBeenCalled();
      expect(usersService.getActiveUserNameAndRoles).not.toHaveBeenCalled();
      expect(repository.updateHomeroomTeacher).toHaveBeenCalledWith(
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

    it.each([
      ['year-not-found', NotFoundException, 'Учебный год не найден'],
      [
        'year-closed',
        ConflictException,
        'Нельзя изменять классы в закрытом учебном году',
      ],
      [undefined, NotFoundException, 'Класс не найден'],
    ] as const)(
      'обрабатывает результат репозитория %s',
      async (result, Exception, message) => {
        repository.findWithYearById.mockResolvedValue({
          academic_year_id: 1,
          year_status: 'current',
        });
        repository.updateHomeroomTeacher.mockResolvedValue(result);

        await expect(
          service.updateHomeroomTeacher('class-1', null),
        ).rejects.toThrow(new Exception(message));
      },
    );
  });
});
