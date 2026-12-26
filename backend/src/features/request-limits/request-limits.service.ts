import { hashToken } from '@/common/security/index.js';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { performance } from 'node:perf_hooks';

const WINDOW_MS = 60_000;
const MAX_KEYS_PER_LIMIT = 10_000;

interface AttemptWindow {
  attempts: number;
  endsAt: number;
}

@Injectable()
export class RequestLimitsService {
  private readonly loginByIp = new Map<string, AttemptWindow>();
  private readonly loginByIdentifier = new Map<string, AttemptWindow>();
  private readonly passwordResets = new Map<string, AttemptWindow>();
  private readonly passwordChanges = new Map<string, AttemptWindow>();
  private readonly temporaryPasswordIssues = new Map<string, AttemptWindow>();
  private readonly emailRequests = new Map<string, AttemptWindow>();

  assertLogin(ip: string | undefined, identifier: string): void {
    const source = ip ?? '';
    this.assertAllowed(this.loginByIp, source, 180);
    this.assertAllowed(
      this.loginByIdentifier,
      hashToken(`${source}\0${identifier}`),
      10,
    );
  }

  allowPasswordReset(ip: string | undefined): boolean {
    return this.consume(this.passwordResets, ip ?? '', 60);
  }

  assertChangePassword(userId: string): void {
    this.assertAllowed(this.passwordChanges, userId, 10);
  }

  assertIssueTemporaryPassword(actorId: string): void {
    this.assertAllowed(this.temporaryPasswordIssues, actorId, 10);
  }

  assertEmailRequest(actorId: string): void {
    this.assertAllowed(this.emailRequests, actorId, 10);
  }

  private assertAllowed(
    windows: Map<string, AttemptWindow>,
    key: string,
    limit: number,
  ): void {
    if (!this.consume(windows, key, limit)) {
      throw new HttpException(
        'Слишком много запросов. Повторите через минуту.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private consume(
    windows: Map<string, AttemptWindow>,
    key: string,
    limit: number,
  ): boolean {
    const now = performance.now();
    // Окна имеют одинаковую длительность и хранятся в порядке создания.
    for (const [storedKey, window] of windows) {
      if (window.endsAt > now) {
        break;
      }
      windows.delete(storedKey);
    }

    const window = windows.get(key);
    if (window !== undefined) {
      if (window.attempts >= limit) {
        return false;
      }
      window.attempts += 1;
      return true;
    }

    if (windows.size >= MAX_KEYS_PER_LIMIT) {
      return false;
    }
    windows.set(key, { attempts: 1, endsAt: now + WINDOW_MS });
    return true;
  }
}
