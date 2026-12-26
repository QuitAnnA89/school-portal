import type { EmailJob } from '@/infrastructure/db/schema/index.js';

export interface EmailJobResponse {
  id: string;
  kind: EmailJob['kind'];
  status: EmailJob['status'];
  attempts: number;
  createdAt: Date;
  nextAttemptAt: Date | null;
  expiresAt: Date;
  sentAt: Date | null;
  errorCode: EmailJob['error_code'];
}
