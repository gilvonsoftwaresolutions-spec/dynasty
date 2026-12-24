// Push adapter for FCM and APNs. "Tokens are passed in by the caller" (guide, task 157).
// The rest of the signature is PROPOSED.
export interface PushMessage {
  tokens: string[];
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushResult {
  delivered: string[];
  failed: { token: string; reason: string }[];
}

export interface PushSender {
  /** Every token ends up in exactly one of `delivered` or `failed`. */
  send(message: PushMessage): Promise<PushResult>;
}
