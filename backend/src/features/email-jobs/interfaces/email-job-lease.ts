import type { EmailJob } from '@/infrastructure/db/schema/index.js';

export interface EmailJobLease {
  id: string;
  kind: EmailJob['kind'];
  leaseId: string;
  attempts: number;
}
