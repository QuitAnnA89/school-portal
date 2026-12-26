import { SmtpService } from '@/infrastructure/smtp/index.js';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { GetEmailJobsQueryDto } from './dto/index.js';
import { EmailJobsRepository } from './email-jobs.repository.js';
import type {
  EmailJobCompletion,
  EmailJobLease,
  EmailJobsListResponse,
  QueuedEmailJobResponse,
} from './interfaces/index.js';

const EMAIL_JOBS_PER_TICK = 10;
const RETRY_DELAYS_SECONDS = [30, 120, 300];

@Injectable()
export class EmailJobsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EmailJobsService.name);
  private processing = false;

  constructor(
    private readonly emailJobsRepository: EmailJobsRepository,
    private readonly smtpService: SmtpService,
  ) {}

  onApplicationBootstrap(): void {
    void this.processScheduled();
  }

  async createTest(userId: string): Promise<QueuedEmailJobResponse> {
    this.assertMailEnabled();
    const job = await this.emailJobsRepository.createTest(userId.toLowerCase());
    if (job === undefined) {
      throw new ConflictException('Почта администратора недоступна');
    }
    return job;
  }

  async getJobs(dto: GetEmailJobsQueryDto): Promise<EmailJobsListResponse> {
    const { rows, total } = await this.emailJobsRepository.findJobs(dto);
    return { items: rows, total, page: dto.page, limit: dto.limit };
  }

  async retryJob(id: string, actorId: string): Promise<QueuedEmailJobResponse> {
    this.assertMailEnabled();
    const result = await this.emailJobsRepository.retryJob(
      id.toLowerCase(),
      actorId.toLowerCase(),
    );
    if (result === 'not-found') {
      throw new NotFoundException('Задание не найдено');
    }
    if (result === 'forbidden') {
      throw new ForbiddenException('Forbidden resource');
    }
    if (result === 'retry-unavailable') {
      throw new ConflictException('Повторная отправка недоступна');
    }
    return result;
  }

  @Cron('*/10 * * * * *', { name: 'email-jobs', waitForCompletion: true })
  async processScheduled(): Promise<void> {
    try {
      await this.processPending();
    } catch {
      this.logger.error('Не удалось обработать почтовые задания');
    }
  }

  async processPending(): Promise<void> {
    if (!this.smtpService.enabled || this.processing) {
      return;
    }

    this.processing = true;
    try {
      for (let processed = 0; processed < EMAIL_JOBS_PER_TICK; processed += 1) {
        const job = await this.emailJobsRepository.claimNextJob();
        if (job === undefined) {
          break;
        }
        if (job !== 'settled') {
          await this.processJob(job);
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private assertMailEnabled(): void {
    if (!this.smtpService.enabled) {
      throw new ServiceUnavailableException('Отправка почты отключена');
    }
  }

  private async processJob(job: EmailJobLease): Promise<void> {
    const recipient = await this.emailJobsRepository.findDeliveryRecipient(job);
    if (recipient === undefined) {
      return;
    }
    if (recipient.expired || recipient.email === null) {
      await this.emailJobsRepository.completeJob(job, {
        status: 'cancelled',
        errorCode: recipient.expired ? 'expired' : 'unavailable',
      });
      return;
    }

    const outcome = await this.smtpService
      .send({
        to: recipient.email,
        subject: 'Проверка почты школьного портала',
        text: 'Это тестовое письмо школьного портала.',
        messageId: job.id,
      })
      .catch(() => 'temporary' as const);

    const delaySeconds = RETRY_DELAYS_SECONDS[job.attempts - 1];
    let completion: EmailJobCompletion;
    if (outcome === 'sent') {
      completion = { status: 'sent' };
    } else if (outcome === 'temporary' && delaySeconds !== undefined) {
      completion = { status: 'pending', errorCode: 'temporary', delaySeconds };
    } else {
      completion = { status: 'failed', errorCode: outcome };
    }
    await this.emailJobsRepository.completeJob(job, completion);
  }
}
