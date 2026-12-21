export const subjectNames = [
  'Русский язык',
  'Литературное чтение',
  'Литература',
  'Математика',
  'Окружающий мир',
  'Английский язык',
  'Изобразительное искусство',
  'Технология',
  'Физическая культура',
  'Шахматы',
  'Музыка',
  'Информатика',
  'Хореография',
  'Биология',
  'География',
  'История',
];

export const gradeTypes = [
  { name: 'Ответ на уроке', weight: 1, is_paired: false, applies_to_all: true },
  { name: 'Контрольная', weight: 2, is_paired: false, applies_to_all: true },
  { name: 'Проверочная', weight: 3, is_paired: false, applies_to_all: true },
  { name: 'Диктант', weight: 2, is_paired: true, applies_to_all: false },
  { name: 'Изложение', weight: 2, is_paired: true, applies_to_all: false },
  { name: 'Сочинение', weight: 2, is_paired: true, applies_to_all: false },
];

export const initialAssignments = [
  { subject: 'Русский язык', types: ['Диктант', 'Изложение', 'Сочинение'] },
  { subject: 'Литература', types: ['Изложение', 'Сочинение'] },
];
