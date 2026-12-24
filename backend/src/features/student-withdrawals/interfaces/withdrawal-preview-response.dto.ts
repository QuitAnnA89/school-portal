import type { ResponseUser } from '@/features/users/interfaces/index.js';
import type { WithdrawalResponse } from './withdrawal-response.dto.js';

type Person = Pick<ResponseUser, 'id' | 'name' | 'lastName' | 'middleName'>;

export interface WithdrawalPreviewResponse extends Omit<
  WithdrawalResponse,
  'id' | 'studentId'
> {
  student: Person;
  classNumber: number;
  parents: Person[];
  previewToken: string;
}
