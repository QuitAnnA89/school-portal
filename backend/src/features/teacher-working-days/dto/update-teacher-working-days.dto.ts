import {
  SCHOOL_WEEKDAYS,
  type Weekday,
} from '@/infrastructure/db/schema/index.js';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn } from 'class-validator';

export class UpdateTeacherWorkingDaysDto {
  @IsArray()
  @ArrayMaxSize(SCHOOL_WEEKDAYS.length)
  @ArrayUnique()
  @IsIn(SCHOOL_WEEKDAYS, { each: true })
  weekdays: Weekday[];
}
