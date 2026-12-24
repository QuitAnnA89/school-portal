import { IsIn } from 'class-validator';
import { ADULT_ROLES, type AdultRole } from '../utils/index.js';

export class GrantRoleDto {
  @IsIn(ADULT_ROLES)
  role: AdultRole;
}
