import { BadRequestException, type PipeTransform } from '@nestjs/common';

export class EmptyBodyPipe implements PipeTransform<unknown, void> {
  transform(value: unknown): void {
    if (value === undefined) {
      return;
    }
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      Object.keys(value).length > 0
    ) {
      throw new BadRequestException('Тело запроса должно быть пустым');
    }
  }
}
