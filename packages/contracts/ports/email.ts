// Used by email verification (task 2). Signature PROPOSED: the guide names the port only.
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSender {
  /** Rejects when `to` is not an email address. */
  send(message: EmailMessage): Promise<{ messageId: string }>;
}
