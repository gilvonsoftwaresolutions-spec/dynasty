// Used by phone OTP (task 3). Signature PROPOSED: the guide names the port only.
export interface SmsMessage {
  /** International format, for example +254700000000. */
  to: string;
  text: string;
}

export interface SmsSender {
  /** Rejects when `to` is not in international format. */
  send(message: SmsMessage): Promise<{ messageId: string }>;
}
