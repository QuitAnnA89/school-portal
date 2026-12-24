import { IsUUID } from 'class-validator';

export class CreateParentStudentDto {
  @IsUUID()
  studentId: string;
}
