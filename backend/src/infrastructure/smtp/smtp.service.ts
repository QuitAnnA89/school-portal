import { Injectable, Logger } from '@nestjs/common';
import { isEmail, isUUID } from 'class-validator';
import { createTransport } from 'nodemailer';
import { getSmtpConfig } from './smtp.config.js';

export interface SmtpMessage {
  to: string;
  subject: string;
  text: string;
  messageId: string;
}

export type SmtpResult = 'sent' | 'temporary' | 'permanent' | 'configuration';

@Injectable()
export class SmtpService {
  private readonly config =
    process.env.SMTP_ENABLED === 'true' ? getSmtpConfig() : undefined;
  private readonly transport = this.config
    ? createTransport(this.config.transport)
    : undefined;

  constructor() {
    if (process.env.SMTP_ENABLED === 'true' && !this.enabled) {
      new Logger(SmtpService.name).error(
        'Ошибка настройки SMTP. Отправка почты отключена',
      );
    }
  }

  get enabled(): boolean {
    return this.transport !== undefined;
  }

  async send({
    to,
    subject,
    text,
    messageId,
  }: SmtpMessage): Promise<SmtpResult> {
    if (!this.config || !this.transport) {
      return 'configuration';
    }
    if (!isEmail(to) || !isUUID(messageId) || /[\r\n]/.test(subject)) {
      return 'permanent';
    }

    const { from } = this.config;
    const domain = from.slice(from.lastIndexOf('@') + 1);
    try {
      await this.transport.sendMail({
        from: { name: 'Школьный портал', address: from },
        to: { name: '', address: to },
        subject,
        text,
        messageId: `<${messageId}@${domain}>`,
      });
      return 'sent';
    } catch (error: unknown) {
      // Диагностика SMTP может содержать адрес, команду или текст письма.
      if (typeof error === 'object' && error !== null) {
        const status = 'responseCode' in error ? error.responseCode : undefined;
        if (typeof status === 'number' && status >= 400 && status < 500) {
          return 'temporary';
        }
        if (
          'code' in error &&
          (error.code === 'EAUTH' || error.code === 'ETLS')
        ) {
          return 'configuration';
        }
        if (typeof status === 'number' && status >= 500) {
          return 'permanent';
        }
      }
      return 'temporary';
    }
  }
}
