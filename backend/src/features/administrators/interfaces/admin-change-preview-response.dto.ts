import type { AdultUserResponse } from '@/features/users/interfaces/index.js';
import type { AdminChangeAction } from '@/infrastructure/db/schema/index.js';

export class AdminChangePreviewResponse {
  action: AdminChangeAction;
  sender: AdultUserResponse;
  recipient: AdultUserResponse<string | null>;
  previewToken: string;
}
