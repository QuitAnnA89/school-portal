import { DeputyResponse } from './deputy-response.dto.js';

export class DeputyPreviewResponse extends DeputyResponse<string | null> {
  previewToken: string;
}
