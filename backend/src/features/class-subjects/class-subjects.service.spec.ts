import { AcademicYearsService } from '@/features/academic-years/academic-years.service.js';
import { ClassesService } from '@/features/classes/classes.service.js';
import { SubjectsService } from '@/features/subjects/subjects.service.js';
import { UsersService } from '@/features/users/users.service.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ClassSubjectsRepository } from './class-subjects.repository.js';
import { ClassSubjectsService } from './class-subjects.service.js';

function createClassSubjectsRepositoryMock() {
  return {
    findByClassId: vi.fn<ClassSubjectsRepository['findByClassId']>(),
    findActiveById: vi.fn<ClassSubjectsRepository['findActiveById']>(),
    create: vi.fn<ClassSubjectsRepository['create']>(),
    update: vi.fn<ClassSubjectsRepository['update']>(),
  };
}

function createClassesServiceMock() {
  return { getById: vi.fn<ClassesService['getById']>() };
}

function createAcademicYearsServiceMock() {
  return { getById: vi.fn<AcademicYearsService['getById']>() };
}

function createSubjectsServiceMock() {
  return { getById: vi.fn<SubjectsService['getById']>() };
}

function createUsersServiceMock() {
  return { getActiveUserById: vi.fn<UsersService['getActiveUserById']>() };
}

const classId = 'class-1';
const year = { id: 7, start_year: 2026 };
const subject = { id: 10, name: 'Алгебра' };

describe('ClassSubjectsService', () => {
  let repository: ReturnType<typeof createClassSubjectsRepositoryMock>;
  let academicYearsService: ReturnType<typeof createAcademicYearsServiceMock>;
  let subjectsService: ReturnType<typeof createSubjectsServiceMock>;
  let usersService: ReturnType<typeof createUsersServiceMock>;
  let service: ClassSubjectsService;

  beforeEach(async () => {
    repository = createClassSubjectsRepositoryMock();
    const classesService = createClassesServiceMock();
    academicYearsService = createAcademicYearsServiceMock();
    subjectsService = createSubjectsServiceMock();
    usersService = createUsersServiceMock();

    classesService.getById.mockResolvedValue({
      id: classId,
      academicYearId: year.id,
    });
    academicYearsService.getById.mockResolvedValue({
      ...year,
      status: 'current',
    });

    const module = await Test.createTestingModule({
      providers: [
        ClassSubjectsService,
        { provide: ClassSubjectsRepository, useValue: repository },
        { provide: ClassesService, useValue: classesService },
        { provide: AcademicYearsService, useValue: academicYearsService },
        { provide: SubjectsService, useValue: subjectsService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();
    service = module.get(ClassSubjectsService);
  });

  describe('getByClassId', () => {
    it('разрешает читать черновик учителю с дополнительной ролью администратора', async () => {
      academicYearsService.getById.mockResolvedValue({
        ...year,
        status: 'draft',
      });
      repository.findByClassId.mockResolvedValue([]);

      const result = await service.getByClassId(classId, ['teacher', 'admin']);
      expect(result).toEqual([]);
      expect(repository.findByClassId).toHaveBeenCalledWith(classId);
    });
  });

  describe('create', () => {
    const dto = {
      subjectId: subject.id,
      lessonsPerWeek: 3,
      teacherId: 'user-1',
    };

    it('проверяет закрытый год раньше предмета и учителя', async () => {
      academicYearsService.getById.mockResolvedValue({
        ...year,
        status: 'closed',
      });

      await expect(service.create(classId, dto)).rejects.toThrow(
        new ConflictException(
          'Нельзя изменять предметы классов в закрытом учебном году',
        ),
      );
      expect(subjectsService.getById).not.toHaveBeenCalled();
      expect(usersService.getActiveUserById).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('не назначает вести предмет администратора без роли учителя', async () => {
      subjectsService.getById.mockResolvedValue(subject);
      usersService.getActiveUserById.mockResolvedValue({
        id: dto.teacherId,
        email: 'admin@school.test',
        login: null,
        name: 'Иван',
        middleName: null,
        lastName: 'Петров',
        roles: ['admin'],
      });

      await expect(service.create(classId, dto)).rejects.toThrow(
        new BadRequestException('Вести предмет может только учитель'),
      );
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    const rowId = 1;

    beforeEach(() => {
      repository.findActiveById.mockResolvedValue({ id: rowId });
    });

    it.each([
      ['меняет число уроков', { lessonsPerWeek: 4 }, { lessons_per_week: 4 }],
      ['снимает учителя', { teacherId: null }, { teacher_id: null }],
    ] as const)('%s без поиска пользователя', async (_, dto, changes) => {
      repository.update.mockResolvedValue({
        id: rowId,
        class_id: classId,
        subject,
        lessons_per_week: 4,
        teacher: null,
      });

      const result = await service.update(classId, rowId, dto);

      expect(result).toEqual({
        id: rowId,
        classId,
        subject,
        lessonsPerWeek: 4,
        teacher: null,
      });
      expect(usersService.getActiveUserById).not.toHaveBeenCalled();
      expect(repository.update.mock.calls).toStrictEqual([
        [year.id, classId, rowId, changes],
      ]);
    });

    it('сообщает о конфликте, если год закрылся после ранней проверки', async () => {
      repository.update.mockResolvedValue('year-closed');

      await expect(
        service.update(classId, rowId, { lessonsPerWeek: 4 }),
      ).rejects.toThrow(
        new ConflictException(
          'Нельзя изменять предметы классов в закрытом учебном году',
        ),
      );
    });
  });
});
