// openapi.json does not define these answers. They match the server code of Module 01
// (docs/decisions/020-two-factor.md).
import { ServerError } from '../api/errors';

/** What a staff sign-in still has to do: set up the authenticator app, or enter a code. */
export type SecondFactorStep = 'enrol' | 'verify';

/** Reads the refusal `{"details": {"secondFactor": "enrol"}}`. Null for any other failure. */
export function secondFactorStep(error: unknown): SecondFactorStep | null {
  if (!(error instanceof ServerError) || error.status !== 403) return null;
  const step = error.details?.['secondFactor'];
  return step === 'enrol' || step === 'verify' ? step : null;
}

export interface Enrolment {
  /** To type into the authenticator app. */
  secret: string;
  /** The same, as the address that a QR code holds. */
  otpauthUrl: string;
  recoveryCodes: string[];
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** Reads the answer of `POST /auth/mfa/enrol`. Null when it is something else. */
export function enrolmentFrom(json: unknown): Enrolment | null {
  const { secret, otpauthUrl, recoveryCodes } = (json ?? {}) as Record<string, unknown>;
  return isText(secret) &&
    isText(otpauthUrl) &&
    otpauthUrl.startsWith('otpauth://') &&
    Array.isArray(recoveryCodes) &&
    recoveryCodes.length > 0 &&
    recoveryCodes.every(isText)
    ? { secret, otpauthUrl, recoveryCodes }
    : null;
}
