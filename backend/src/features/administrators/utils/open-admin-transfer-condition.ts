import { admin_changes } from '@/infrastructure/db/schema/index.js';
import { and, eq, isNull } from 'drizzle-orm';

export function openAdminTransferCondition() {
  return and(
    eq(admin_changes.action, 'transfer'),
    isNull(admin_changes.accepted_at),
    isNull(admin_changes.cancelled_at),
  );
}
