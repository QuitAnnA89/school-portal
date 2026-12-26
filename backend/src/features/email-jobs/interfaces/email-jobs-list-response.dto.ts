import type { EmailJobResponse } from './email-job-response.dto.js';

export interface EmailJobsListResponse {
  items: EmailJobResponse[];
  total: number;
  page: number;
  limit: number;
}
