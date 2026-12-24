import { PersonName } from '../utils/index.js';

export class SuggestStudentLoginDto {
  @PersonName()
  name: string;

  @PersonName()
  lastName: string;
}
