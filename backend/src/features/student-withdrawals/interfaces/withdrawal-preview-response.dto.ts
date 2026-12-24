import type { UserNameResponse } from '@/features/users/interfaces/index.js';
import type { WithdrawalResponse } from './withdrawal-response.dto.js';

export interface WithdrawalPreviewResponse extends Omit<
  WithdrawalResponse,
  'id' | 'studentId'
> {
  student: UserNameResponse;
  classNumber: number;
  parents: UserNameResponse[];
  previewToken: string;
}
