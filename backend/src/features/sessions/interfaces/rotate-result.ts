export type RotateResult =
  | { status: 'relogin' }
  | { status: 'reuse-conflict' }
  | {
      status: 'rotated';
      sessionId: string;
      userId: string;
      rememberMe: boolean;
      expiresAt: Date;
    };
