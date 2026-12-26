// Адреса и хеш ссылки загружаются перед отправкой, в API заданий их нет.
export type EmailDelivery =
  | { kind: 'test'; email: string }
  | { kind: 'email_changed'; email: string }
  | {
      kind: 'verify_email' | 'reset_password';
      email: string;
      requestId: string;
      tokenHash: string;
    };
