export type EmailJobCompletion =
  | { status: 'pending'; errorCode: 'temporary'; delaySeconds: number }
  | { status: 'sent' }
  | {
      status: 'failed';
      errorCode: 'temporary' | 'permanent' | 'configuration' | 'interrupted';
    }
  | { status: 'cancelled'; errorCode: 'expired' | 'unavailable' };
