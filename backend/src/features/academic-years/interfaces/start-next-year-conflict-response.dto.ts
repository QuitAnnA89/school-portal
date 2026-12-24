import type { NextYearPreviewResponse } from './next-year-preview-response.dto.js';

export interface StartNextYearConflictResponse {
  statusCode: 409;
  error: 'Conflict';
  message: string;
  preview: NextYearPreviewResponse;
}
