import { BadRequestException } from '@nestjs/common';
import type { BellBlockDto } from '../dto/index.js';

export function validateBellBlocks(blocks: BellBlockDto[]): void {
  let lessons = 0;
  let extras = 0;
  let lunches = 0;
  let previousEnd: string | undefined;
  for (const { type, startTime, endTime } of blocks) {
    if (startTime >= endTime) {
      throw new BadRequestException(
        'Начало блока должно быть раньше окончания',
      );
    }
    if (previousEnd !== undefined && startTime < previousEnd) {
      throw new BadRequestException('Блоки расписания не должны пересекаться');
    }
    if (previousEnd !== undefined && startTime > previousEnd) {
      throw new BadRequestException(
        'Укажите перемену между блоками расписания',
      );
    }
    previousEnd = endTime;
    if (type === 'lesson') lessons++;
    if (type === 'extra') extras++;
    if (type === 'lunch') lunches++;
  }
  if (lessons + extras === 0) {
    throw new BadRequestException(
      'Добавьте хотя бы один урок или дополнительное занятие',
    );
  }
  if (lessons > 10) {
    throw new BadRequestException(
      'В расписании не может быть больше 10 уроков',
    );
  }
  if (lunches > 1) {
    throw new BadRequestException('В расписании может быть только один обед');
  }
}
