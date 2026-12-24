import { DomainError } from '@dm/contracts';
import {
  Idempotent,
  IdempotencyTx,
  PageQueryPipe,
  toPage,
  ZodPipe,
  type PageParams,
  type Transaction,
} from '@dm/platform';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Injectable,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { tap } from 'rxjs';
import { z } from 'zod';
import type { AccessStore } from '../application/access.js';
import type { PasswordHasher } from '../application/accounts.js';
import { unusablePasswordHash, type StaffMember, type StaffStore } from '../application/staff.js';
import { ACCESS_STORE, PermissionGuard } from './permission.guard.js';
import { inviteStaffSchema, staffListSchema, staffRolesSchema } from './schemas.js';
import type { Caller } from './signed-in.guard.js';

export const STAFF_STORE = Symbol('STAFF_STORE');
export const STAFF_PASSWORDS = Symbol('STAFF_PASSWORDS');
export const INVITATIONS = Symbol('INVITATIONS');

/** Sends the invited person a code with which to choose a password. */
export interface Invitations {
  request(to: string): Promise<void>;
}

/**
 * Sends the invitation once the account is saved, so the code is never sent for an account that
 * was not. It must be outside `@Idempotent()` (written below it), and skips a repeated request.
 */
@Injectable()
export class SendInvitation implements NestInterceptor {
  constructor(@Inject(INVITATIONS) private readonly invitations: Invitations) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const response = context.switchToHttp().getResponse<{ getHeader(name: string): unknown }>();
    return next.handle().pipe(
      tap(async (result) => {
        if (response.getHeader('Idempotent-Replayed')) return;
        const { email, phone } = (result as { staff: StaffMember }).staff;
        // The account exists either way. "Forgot password" sends a new code.
        await this.invitations.request((email ?? phone)!).catch(() => {});
      }),
    );
  }
}

const nothing = z.strictObject({});

@Controller('admin')
@UseGuards(PermissionGuard)
export class StaffController {
  constructor(
    @Inject(STAFF_STORE) private readonly staff: StaffStore,
    @Inject(STAFF_PASSWORDS) private readonly hasher: PasswordHasher,
    @Inject(ACCESS_STORE) private readonly access: AccessStore,
  ) {}

  @Get('roles')
  async roles(@Query(new ZodPipe(nothing)) _query: unknown) {
    return { data: await this.access.listRoles() };
  }

  @Get('staff')
  @Header('Cache-Control', 'no-store')
  async list(
    @Query(new ZodPipe(staffListSchema)) _known: unknown,
    @Query(new PageQueryPipe()) page: PageParams,
  ) {
    const { staff, total } = await this.staff.list(page);
    return toPage(staff, total, page);
  }

  @Post('staff')
  @HttpCode(200)
  @Idempotent()
  @UseInterceptors(SendInvitation)
  async invite(
    @Body(new ZodPipe(inviteStaffSchema)) body: z.output<typeof inviteStaffSchema>,
    @Req() request: { caller: Caller },
    @IdempotencyTx() tx: Transaction | undefined,
  ) {
    const { email = null, phone = null, roles } = body;
    const passwordHash = await unusablePasswordHash(this.hasher);
    const invitedBy = request.caller.userId;
    return { staff: await this.staff.create({ email, phone, roles, passwordHash, invitedBy }, tx) };
  }

  /** Replaces the roles. Sending it again changes nothing, so it needs no Idempotency-Key. */
  @Patch('staff')
  async setRoles(
    @Body(new ZodPipe(staffRolesSchema)) body: z.output<typeof staffRolesSchema>,
    @Req() request: { caller: Caller },
  ) {
    const staff = await this.staff.setRoles(body.userId, body.roles, request.caller.userId);
    if (!staff) throw new DomainError('NOT_FOUND', 'Unknown staff member');
    return { staff };
  }
}
