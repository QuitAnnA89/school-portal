import {
  getCurrentEmailLinkToken,
  getPortalOrigin,
  isEmailLinkConfigured,
} from '@/common/security/index.js';
import { SmtpService, type SmtpMessage } from '@/infrastructure/smtp/index.js';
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
  EmailDelivery,
  EmailJobCompletion,
  EmailJobLease,
  EmailJobsListResponse,
  QueuedEmailJobResponse,
} from './interfaces/index.js';

const EMAIL_JOBS_PER_TICK = 10;
const EXPIRED_EMAIL_JOBS_PER_TICK = 100;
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
      (recipient) => typeof this.prepareMessage(id, recipient) !== 'string',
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
      await this.emailJobsRepository.cancelExpiredJobs(
        EXPIRED_EMAIL_JOBS_PER_TICK,
      );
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

  private prepareMessage(
    messageId: string,
    recipient: EmailDelivery,
  ): SmtpMessage | 'configuration' | 'unavailable' {
    const to = recipient.email;
    if (recipient.kind === 'test') {
      return {
        to,
        subject: 'Проверка почты школьного портала',
        text: 'Это тестовое письмо школьного портала.',
        messageId,
      };
    }
    if (recipient.kind === 'email_changed') {
      return {
        to,
        subject: 'Адрес почты изменён',
        text: 'В школьном портале изменён адрес вашей почты. Если вы не запрашивали изменение, свяжитесь с администрацией школы.',
        messageId,
      };
    }
    const origin = getPortalOrigin();
    if (!origin || !isEmailLinkConfigured()) {
      return 'configuration';
    }
    const reset = recipient.kind === 'reset_password';
    const token = getCurrentEmailLinkToken(
      reset ? 'reset-password' : 'verify-email',
      recipient.requestId,
      recipient.tokenHash,
    );
    if (!token) {
      return 'unavailable';
    }
    if (reset) {
      return {
        to,
        subject: 'Восстановление пароля',
        text: `Чтобы установить новый пароль для школьного портала, перейдите по ссылке. Она действует 15 минут с момента запроса.\n\n${origin}/login#reset-password=${token}\n\nЕсли вы не запрашивали восстановление, проигнорируйте это письмо. Ваш пароль останется прежним.`,
        messageId,
      };
    }
    return {
      to,
      subject: 'Подтверждение почты',
      text: `Чтобы подтвердить почту в школьном портале, перейдите по ссылке. Она действует 15 минут с момента запроса.\n\n${origin}/profile#verify-email=${token}\n\nЕсли вы не запрашивали подтверждение, проигнорируйте это письмо.`,
      messageId,
    };
  }

  private async processJob(job: EmailJobLease): Promise<void> {
    const recipient = await this.emailJobsRepository.findDeliveryRecipient(job);
    if (recipient === undefined) {
      return;
    }
    if (typeof recipient === 'string') {
      await this.emailJobsRepository.completeJob(job, {
        status: 'cancelled',
        errorCode: recipient,
      });
      return;
    }

    const message = this.prepareMessage(job.id, recipient);
    if (typeof message === 'string') {
      await this.emailJobsRepository.completeJob(
        job,
        message === 'configuration'
          ? { status: 'failed', errorCode: message }
          : { status: 'cancelled', errorCode: message },
      );
      return;
    }
    const outcome = await this.smtpService
      .send(message)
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
