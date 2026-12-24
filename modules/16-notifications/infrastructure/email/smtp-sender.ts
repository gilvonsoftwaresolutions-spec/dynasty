import type { ConnectionOptions } from 'node:tls';
import type { EmailMessage, EmailSender } from '@dm/contracts';
import { createTransport } from 'nodemailer';
import {
  EMAIL_FAILURE,
  EmailSendError,
  isEmailAddress,
  parseEmailMessage,
  type EmailFailure,
} from '../../domain/email.js';

/** From the email service's SMTP settings. */
export interface EmailSettings {
  host: string;
  /** Usually 587 (STARTTLS) or 465 (TLS from the start). */
  port: number;
  user: string;
  password: string;
  /** The address the emails come from. */
  from: string;
  /** TLS from the start of the connection. Default: only on port 465. Otherwise STARTTLS. */
  secure?: boolean;
  /** How long to wait for the whole send. Default 10 seconds. */
  timeoutMs?: number;
  /** Only tests change this. */
  tls?: ConnectionOptions;
}

/** What the mail library puts on its errors. */
interface SmtpError {
  code?: string;
  /** The system's own code, kept when the library replaces `code`. */
  originalCode?: string;
  command?: string;
  responseCode?: number;
}

/** The library reports a bad certificate as a socket error; only the system code tells. */
const TLS_PROBLEM = /CERT|UNABLE_TO_|^ERR_(TLS|SSL)/;

function reasonFor({ code, originalCode, command, responseCode = 0 }: SmtpError): EmailFailure {
  if (code === 'ETIMEDOUT') return EMAIL_FAILURE.TIMED_OUT;
  if (code === 'ETLS' || TLS_PROBLEM.test(originalCode ?? '')) return EMAIL_FAILURE.INSECURE;
  if (responseCode >= 400 && responseCode < 500) return EMAIL_FAILURE.UNAVAILABLE;
  if (code === 'EAUTH' || responseCode === 530 || responseCode === 535) {
    return EMAIL_FAILURE.AUTHENTICATION;
  }
  if (responseCode >= 500) {
    return command === 'RCPT TO' ? EMAIL_FAILURE.ADDRESS_REFUSED : EMAIL_FAILURE.REJECTED;
  }
  return code === 'EMESSAGE' ? EMAIL_FAILURE.REJECTED : EMAIL_FAILURE.UNAVAILABLE;
}

/**
 * The real EmailSender, over SMTP, which email services support. It resolves only when the server
 * accepted the message, which is not yet proof that it reached the inbox. Bad input rejects with
 * `DomainError`, every other failure with `EmailSendError`. The connection is always encrypted.
 * It never retries. Missing settings fail here, at start. For tests use `FakeEmailSender`.
 */
export function createEmailSender({
  host,
  port,
  user,
  password,
  from,
  secure = port === 465,
  timeoutMs = 10_000,
  tls,
}: EmailSettings): EmailSender {
  if (!host?.trim()) throw new Error('Email needs an SMTP host');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('The SMTP port must be from 1 to 65535');
  }
  if (!user?.trim() || !password?.trim()) throw new Error('Email needs a user and a password');
  if (!isEmailAddress(from)) throw new Error('The email "from" setting must be an email address');
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('The email timeout must be a positive whole number of milliseconds');
  }

  const transport = createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass: password },
    tls,
    dnsTimeout: timeoutMs,
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  return {
    async send(message: EmailMessage): Promise<{ messageId: string }> {
      const checked = parseEmailMessage(message);
      let timer: NodeJS.Timeout | undefined;
      // The library's limits are per step, so a slow server could stretch them. This one is not.
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new EmailSendError(EMAIL_FAILURE.TIMED_OUT)), timeoutMs);
      });
      try {
        const info = await Promise.race([transport.sendMail({ from, ...checked }), deadline]);
        return { messageId: info.messageId };
      } catch (error) {
        if (error instanceof EmailSendError) throw error;
        // The library's error can repeat addresses and server text, so only the reason is kept.
        const failure = error as SmtpError;
        throw new EmailSendError(reasonFor(failure), failure.responseCode || undefined);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
