import { hashToken } from '@/common/security/index.js';
import { toUserNameResponse } from '@/features/users/utils/index.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateStaffDismissalDto,
  PreviewStaffDismissalDto,
} from './dto/index.js';
import type {
  StaffDismissalPreviewResponse,
  StaffDismissalResponse,
} from './interfaces/index.js';
import { StaffDismissalsRepository } from './staff-dismissals.repository.js';

type DismissalSnapshot = Awaited<
  ReturnType<StaffDismissalsRepository['findPreview']>
>;

@Injectable()
export class StaffDismissalsService {
  constructor(
    private readonly staffDismissalsRepository: StaffDismissalsRepository,
  ) {}

  async preview(
    dto: PreviewStaffDismissalDto,
    actorId: string,
  ): Promise<StaffDismissalPreviewResponse> {
    const directorId = actorId.toLowerCase();
    const userId = dto.userId.toLowerCase();
    const snapshot = await this.staffDismissalsRepository.findPreview(
      directorId,
      userId,
    );
    return {
      ...this.getPreviewData(directorId, userId, snapshot),
      previewToken: this.getPreviewToken(directorId, userId, snapshot),
    };
  }

  async create(
    dto: CreateStaffDismissalDto,
    actorId: string,
  ): Promise<StaffDismissalResponse> {
    const directorId = actorId.toLowerCase();
    const userId = dto.userId.toLowerCase();
    const homerooms = dto.homerooms.map(({ classId, teacherId }) => ({
      classId: classId.toLowerCase(),
      teacherId: teacherId?.toLowerCase() ?? null,
    }));
    const classSubjects = dto.classSubjects.map(({ id, teacherId }) => ({
      id,
      teacherId: teacherId?.toLowerCase() ?? null,
    }));

    return this.staffDismissalsRepository.create(
      directorId,
      userId,
      { homerooms, classSubjects },
      (snapshot, activeTeachers) => {
        const { removedRoles, remainingRoles } = this.getPreviewData(
          directorId,
          userId,
          snapshot,
        );
        if (
          dto.previewToken !==
          this.getPreviewToken(directorId, userId, snapshot)
        ) {
          throw new ConflictException('Предварительный просмотр устарел');
        }

        const homeroomIds = new Set(homerooms.map(({ classId }) => classId));
        const classSubjectIds = new Set(classSubjects.map(({ id }) => id));
        if (
          homeroomIds.size !== homerooms.length ||
          homeroomIds.size !== snapshot.homerooms.length ||
          snapshot.homerooms.some(({ classId }) => !homeroomIds.has(classId)) ||
          classSubjectIds.size !== classSubjects.length ||
          classSubjectIds.size !== snapshot.classSubjects.length ||
          snapshot.classSubjects.some(({ id }) => !classSubjectIds.has(id))
        ) {
          throw new BadRequestException(
            'Укажите каждое назначение сотрудника ровно один раз',
          );
        }
        if (
          [...homerooms, ...classSubjects].some(
            ({ teacherId }) =>
              teacherId !== null &&
              (teacherId === userId || !activeTeachers.has(teacherId)),
          )
        ) {
          throw new BadRequestException('Укажите другого действующего учителя');
        }
        return { removedRoles, remainingRoles };
      },
    );
  }

  private getPreviewData(
    actorId: string,
    userId: string,
    snapshot: DismissalSnapshot,
  ): Omit<StaffDismissalPreviewResponse, 'previewToken'> {
    const { actor, employee, history, homerooms, classSubjects } = snapshot;
    if (
      !actor.some(
        ({ actorLoginAllowed, active, role }) =>
          actorLoginAllowed && active && role === 'director',
      )
    ) {
      throw new ForbiddenException(
        'Недостаточно прав для увольнения сотрудника',
      );
    }
    if (
      actorId === userId ||
      employee.some(({ role }) => role === 'director')
    ) {
      throw new ForbiddenException('Нельзя уволить директора');
    }
    const profile = employee.at(0)?.profile;
    if (
      profile == null ||
      profile.email === null ||
      employee.some(({ role }) => role === 'student')
    ) {
      throw new NotFoundException('Сотрудник не найден');
    }
    if (employee.some(({ role }) => role === 'admin')) {
      throw new ConflictException(
        'Сначала передайте полномочия администратора',
      );
    }
    if (history.incomingAdminTransfer) {
      throw new ConflictException(
        'Сначала отмените передачу полномочий администратора',
      );
    }
    const removed = employee.filter(
      ({ role, active, future }) =>
        (role === 'teacher' && active) ||
        (role === 'deputy' && (active || future)),
    );
    if (removed.length === 0) {
      throw new ConflictException('У сотрудника нет рабочих ролей');
    }
    const deputy = removed.find(({ role }) => role === 'deputy');
    return {
      user: {
        ...toUserNameResponse(profile),
        email: profile.email,
        roles: employee.flatMap(({ role, active }) =>
          role !== null && active ? [role] : [],
        ),
      },
      removedRoles: removed.flatMap(({ role }) =>
        role === 'teacher' || role === 'deputy' ? [role] : [],
      ),
      remainingRoles: employee.some(
        ({ role, active }) => role === 'parent' && active,
      )
        ? ['parent']
        : [],
      deputyTerm:
        deputy?.startDate != null && deputy.endDate !== null
          ? { startDate: deputy.startDate, endDate: deputy.endDate }
          : null,
      homerooms,
      classSubjects,
    };
  }

  private getPreviewToken(
    actorId: string,
    userId: string,
    snapshot: DismissalSnapshot,
  ) {
    return hashToken(JSON.stringify({ actorId, userId, snapshot }));
  }
}
