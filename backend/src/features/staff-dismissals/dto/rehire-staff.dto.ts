import { ArrayNotEmpty, ArrayUnique, IsArray, IsIn } from 'class-validator';

export const REHIRE_ROLES = ['teacher', 'deputy'] as const;
export type StaffRehireRole = (typeof REHIRE_ROLES)[number];

export class RehireStaffDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(REHIRE_ROLES, { each: true })
  roles: StaffRehireRole[];
}
