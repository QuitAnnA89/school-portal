import type { User } from '@/infrastructure/db/schema/index.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  ChildResponse,
  ParentResponse,
  ParentStudentResponse,
} from './interfaces/index.js';
import { ParentStudentsRepository } from './parent-students.repository.js';

@Injectable()
export class ParentStudentsService {
  constructor(
    private readonly parentStudentsRepository: ParentStudentsRepository,
  ) {}

  async getChildren(parentId: string): Promise<ChildResponse[]> {
    const rows = await this.parentStudentsRepository.findChildren(parentId);
    if (rows.length === 0) {
      throw new NotFoundException('Родитель не найден');
    }

    return rows.flatMap(({ child }) =>
      child === null ? [] : [this.toFamilyMemberResponse(child)],
    );
  }

  async getParents(studentId: string): Promise<ParentResponse[]> {
    const rows = await this.parentStudentsRepository.findParents(studentId);
    if (rows.length === 0) {
      throw new NotFoundException('Ученик не найден');
    }

    return rows.flatMap(({ parent }) =>
      parent === null || parent.email === null
        ? []
        : [{ ...this.toFamilyMemberResponse(parent), email: parent.email }],
    );
  }

  async createLink(
    parentId: string,
    studentId: string,
    actorId: string,
  ): Promise<ParentStudentResponse> {
    const ids = this.getEditableLink(parentId, studentId, actorId);
    const link = await this.parentStudentsRepository.createLink(
      ids.parentId,
      ids.studentId,
      ids.actorId,
    );
    if (link === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (link === 'parent-not-found') {
      throw new NotFoundException('Родитель не найден');
    }
    if (link === 'student-not-found') {
      throw new NotFoundException('Ученик не найден');
    }

    return link;
  }

  async deleteLink(
    parentId: string,
    studentId: string,
    actorId: string,
  ): Promise<void> {
    const ids = this.getEditableLink(parentId, studentId, actorId);
    const result = await this.parentStudentsRepository.deleteLink(
      ids.parentId,
      ids.studentId,
      ids.actorId,
    );
    if (result === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (result === 'link-not-found') {
      throw new NotFoundException('Семейная связь не найдена');
    }
  }

  private getEditableLink(
    parentId: string,
    studentId: string,
    actorId: string,
  ) {
    const ids = {
      parentId: parentId.toLowerCase(),
      studentId: studentId.toLowerCase(),
      actorId: actorId.toLowerCase(),
    };
    if (ids.parentId === ids.studentId) {
      throw new BadRequestException(
        'Родитель и ученик должны быть разными пользователями',
      );
    }
    return ids;
  }

  private toFamilyMemberResponse(
    user: Pick<User, 'id' | 'name' | 'last_name' | 'middle_name'>,
  ): ChildResponse {
    return {
      id: user.id,
      name: user.name,
      lastName: user.last_name,
      middleName: user.middle_name,
    };
  }
}
