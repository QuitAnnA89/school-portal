import { IsUUID } from 'class-validator';

export class PreviewStaffDismissalDto {
  @IsUUID()
  userId: string;
}
