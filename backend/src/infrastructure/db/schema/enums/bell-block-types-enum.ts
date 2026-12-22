import { pgEnum } from 'drizzle-orm/pg-core';

export const bellBlockTypeEnum = pgEnum('bell_block_types', [
  'lesson',
  'extra',
  'break',
  'lunch',
]);

export type BellBlockType = (typeof bellBlockTypeEnum.enumValues)[number];
