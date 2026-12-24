import { IsUUID } from 'class-validator';

export class CreateAccountBlockDto {
  @IsUUID()
  userId: string;
}
