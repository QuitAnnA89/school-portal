import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AcademicYearCopyRepository } from './academic-year-copy.repository.js';
import { AcademicYearCopyService } from './academic-year-copy.service.js';

function createAcademicYearCopyRepositoryMock() {
  return {
    findSnapshot: vi.fn<AcademicYearCopyRepository['findSnapshot']>(),
  };
}

describe('AcademicYearCopyService', () => {
  let repository: ReturnType<typeof createAcademicYearCopyRepositoryMock>;
  let service: AcademicYearCopyService;

  beforeEach(async () => {
    repository = createAcademicYearCopyRepositoryMock();
    const module = await Test.createTestingModule({
      providers: [
        AcademicYearCopyService,
        { provide: AcademicYearCopyRepository, useValue: repository },
      ],
    }).compile();
    service = module.get(AcademicYearCopyService);
  });

  describe('preview', () => {
    it('отказывает директору в копировании звонков до чтения учебных лет', async () => {
      await expect(
        service.preview(
          2,
          { sourceYearId: 1, classNumbers: [5], bellTimes: true },
          ['director'],
        ),
      ).rejects.toThrow(
        new ForbiddenException('Копировать звонки может только завуч'),
      );
      expect(repository.findSnapshot).not.toHaveBeenCalled();
    });
  });
});
