// For tests that sign in as staff: what a person with an authenticator app does.
import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/** The 6-digit code an app shows for a base32 secret. Written apart from the code under test. */
export function appCode(secret: string, offset = 0, now = Date.now()): string {
  const bits = [...secret]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000) + offset));
  const mac = createHmac('sha1', key).update(counter).digest();
  const at = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Enrols a new staff member's session and gives the second factor. */
export async function passSecondFactor(app: INestApplication, accessToken: string): Promise<void> {
  const post = (path: string) =>
    request(app.getHttpServer())
      .post(`/api/v1/auth/mfa/${path}`)
      .set('Authorization', `Bearer ${accessToken}`);
  const { body } = await post('enrol').expect(200);
  await post('verify')
    .send({ code: appCode(body.secret as string) })
    .expect(200);
}
