import { ClassesService } from '@/features/classes/index.js';
import { SubjectsService } from '@/features/subjects/index.js';
import { UsersService } from '@/features/users/index.js';
import { ConflictException } from '@nestjs/common';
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
  return { getYearForClass: vi.fn<ClassesService['getYearForClass']>() };
}

function createSubjectsServiceMock() {
  return { getById: vi.fn<SubjectsService['getById']>() };
}

function createUsersServiceMock() {
  return { getActiveUserRoles: vi.fn<UsersService['getActiveUserRoles']>() };
}

const classId = 'class-1';
const yearId = 7;
const subject = { id: 10, name: 'Алгебра' };

describe('ClassSubjectsService', () => {
  let repository: ReturnType<typeof createClassSubjectsRepositoryMock>;
  let classesService: ReturnType<typeof createClassesServiceMock>;
  let subjectsService: ReturnType<typeof createSubjectsServiceMock>;
  let usersService: ReturnType<typeof createUsersServiceMock>;
  let service: ClassSubjectsService;

  beforeEach(async () => {
    repository = createClassSubjectsRepositoryMock();
    classesService = createClassesServiceMock();
    subjectsService = createSubjectsServiceMock();
    usersService = createUsersServiceMock();

    classesService.getYearForClass.mockResolvedValue({
      id: yearId,
      status: 'current',
    });

    const module = await Test.createTestingModule({
      providers: [
        ClassSubjectsService,
        { provide: ClassSubjectsRepository, useValue: repository },
        { provide: ClassesService, useValue: classesService },
        { provide: SubjectsService, useValue: subjectsService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();
    service = module.get(ClassSubjectsService);
  });

  describe('getByClassId', () => {
    it('разрешает читать черновик учителю с дополнительной ролью администратора', async () => {
      classesService.getYearForClass.mockResolvedValue({
        id: yearId,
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
      classesService.getYearForClass.mockResolvedValue({
        id: yearId,
        status: 'closed',
      });

      await expect(service.create(classId, dto)).rejects.toThrow(
        new ConflictException(
          'Нельзя изменять предметы классов в закрытом учебном году',
        ),
      );
      expect(subjectsService.getById).not.toHaveBeenCalled();
      expect(usersService.getActiveUserRoles).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it.each([
      ['меняет число уроков', { lessonsPerWeek: 4 }, { lessons_per_week: 4 }],
      ['снимает учителя', { teacherId: null }, { teacher_id: null }],
    ] as const)('%s без поиска пользователя', async (_, dto, changes) => {
      const rowId = 1;
      repository.findActiveById.mockResolvedValue({ id: rowId });
      repository.update.mockResolvedValue({
        id: rowId,
        class_id: classId,
        subject,
        lessons_per_week: 4,
        teacher: null,
      });

      await service.update(classId, rowId, dto);

      expect(usersService.getActiveUserRoles).not.toHaveBeenCalled();
      expect(repository.update.mock.calls).toStrictEqual([
        [yearId, classId, rowId, changes],
      ]);
    });
  });
});
