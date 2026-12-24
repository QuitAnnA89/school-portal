export const STUDENT_ARCHIVE_STATUSES = ['withdrawn', 'graduated'] as const;

export type StudentArchiveStatus = (typeof STUDENT_ARCHIVE_STATUSES)[number];
