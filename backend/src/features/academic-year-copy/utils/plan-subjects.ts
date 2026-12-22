import type { PreviewAcademicYearCopyDto } from '../dto/index.js';
import type { CopyPlan, CopySnapshot } from '../interfaces/index.js';

export function planSubjects(
  plan: CopyPlan,
  snapshot: CopySnapshot,
  dto: PreviewAcademicYearCopyDto,
): void {
  const replace = dto.mode === 'replace';
  const target = new Map<string, CopySnapshot['subjects'][number]>();
  for (const row of snapshot.subjects) {
    if (row.yearId !== dto.sourceYearId)
      target.set(`${row.classNumber}:${row.subjectId}`, row);
  }

  for (const row of snapshot.subjects) {
    if (row.yearId !== dto.sourceYearId || row.deleted) continue;
    const { classNumber, subjectId, name } = row;
    const key = `${classNumber}:${subjectId}`;
    const existing = target.get(key);
    target.delete(key);
    const current = existing && !existing.deleted ? existing : undefined;
    if (!current && !dto.subjects) {
      if (row.teacherId)
        plan.warnings.push(
          `${classNumber}-й класс, ${name}. Добавьте предмет для назначения учителя`,
        );
      continue;
    }
    if (existing?.deleted && !replace) {
      plan.warnings.push(
        `${classNumber}-й класс, ${name}. Снятый в черновике предмет не восстановлен`,
      );
      continue;
    }

    const before = current
      ? { lessonsPerWeek: current.lessonsPerWeek, teacherId: current.teacherId }
      : null;
    const lessonsPerWeek =
      current && (!replace || !dto.subjects)
        ? current.lessonsPerWeek
        : row.lessonsPerWeek;
    let teacherId = current?.teacherId ?? null;
    if (dto.teachers && (replace || !teacherId)) {
      if (row.teacherId && !row.teacherActive) {
        plan.warnings.push(
          `${classNumber}-й класс, ${name}. Учитель больше не преподаёт, назначение не перенесено`,
        );
        teacherId = null;
      } else {
        teacherId = row.teacherId;
      }
    }
    if (
      before?.lessonsPerWeek === lessonsPerWeek &&
      before.teacherId === teacherId
    )
      continue;
    plan.subjects.push({
      classNumber,
      subjectId,
      name,
      before,
      after: { lessonsPerWeek, teacherId },
    });
  }

  if (!replace) return;
  for (const {
    classNumber,
    subjectId,
    name,
    lessonsPerWeek,
    teacherId,
    deleted,
  } of target.values()) {
    if (deleted || (!dto.subjects && !teacherId)) continue;
    plan.subjects.push({
      classNumber,
      subjectId,
      name,
      before: { lessonsPerWeek, teacherId },
      after: dto.subjects ? null : { lessonsPerWeek, teacherId: null },
    });
  }
}
