// Module 22 (task 219): the addresses for uploading a file and getting a link to it.
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { DomainError, type Role } from '@dm/contracts';
import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  type CanActivate,
  type DynamicModule,
  type ExecutionContext,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { createPool } from './database.js';
import { FileStorage, MAX_FILE_BYTES, PgFileRecords, type FileRecords } from './files.js';
import { Idempotent } from './idempotency.js';
import { ZodPipe } from './validation.js';

export interface SignedInCaller {
  userId: string;
  roles: readonly Role[];
}

/** Says who is calling, from a verified sign-in. Sign-in (task 5) will supply the real one. */
export interface SignInResolver {
  resolve(request: unknown): Promise<SignedInCaller | null>;
}

const SIGN_IN = Symbol('SIGN_IN');
/** Used until then: nobody is signed in, so nothing can be uploaded or linked. */
const NOBODY: SignInResolver = { resolve: async () => null };

/** Any signed-in user. Runs before the upload is read, so strangers cannot send files. */
@Injectable()
class SignedInGuard implements CanActivate {
  constructor(@Inject(SIGN_IN) private readonly callers: SignInResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ caller?: SignedInCaller }>();
    const caller = await this.callers.resolve(request);
    if (!caller) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
    request.caller = caller;
    return true;
  }
}

const fileId = z.uuid('is not a valid file').toLowerCase();
const linkQuery = z.strictObject({
  expires: z.string().regex(/^[0-9]{1,12}$/, 'is not valid'),
  signature: z.string().max(100, 'is not valid'),
});

interface Upload {
  buffer: Buffer;
  mimetype: string;
}

@Controller('files')
class FilesController {
  constructor(@Inject(FileStorage) private readonly files: FileStorage) {}

  /** multipart/form-data with one part named "file". */
  @Post()
  @HttpCode(200)
  @UseGuards(SignedInGuard)
  // Above the upload interceptor on purpose: the file is read first, then compared.
  @Idempotent()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0, parts: 1 },
    }),
  )
  async upload(@UploadedFile() upload: Upload | undefined, @Req() req: { caller: SignedInCaller }) {
    if (!upload) {
      throw new DomainError('VALIDATION_FAILED', 'The request is not valid', {
        fields: { file: 'send one file in a part named "file"' },
      });
    }
    const saved = await this.files.save(req.caller.userId, upload.buffer, upload.mimetype);
    // Named one by one, so that nothing else a record holds is ever sent out.
    const { id, contentType, size, createdAt } = saved;
    return { file: { id, contentType, size, createdAt } };
  }

  /** Over the API only the uploader gets a link. Modules grant reviewers through FileStorage. */
  @Get(':id/url')
  @UseGuards(SignedInGuard)
  @Header('Cache-Control', 'no-store')
  async url(@Param('id', new ZodPipe(fileId)) id: string, @Req() req: { caller: SignedInCaller }) {
    const file = await this.files.find(id);
    // Someone else's file looks the same as one that does not exist.
    if (!file || file.ownerId !== req.caller.userId) {
      throw new DomainError('NOT_FOUND', 'Unknown file');
    }
    return this.files.signedLink(file.id);
  }

  /** Public: the signature in the link is the permission. */
  @Get(':id/content')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async content(
    @Param('id', new ZodPipe(fileId)) id: string,
    @Query(new ZodPipe(linkQuery)) query: z.output<typeof linkQuery>,
  ) {
    const { file, bytes } = await this.files.open(id, Number(query.expires), query.signature);
    return new StreamableFile(bytes, {
      type: file.contentType,
      // Pictures may be shown in a page; documents are saved, never run in the browser.
      disposition: file.contentType.startsWith('image/') ? 'inline' : 'attachment',
      length: bytes.length,
    });
  }
}

export interface FilesOptions {
  /** A PostgreSQL address, or ready records (tests). */
  database: string | FileRecords;
  /** Where the bytes go. Defaults to .data/files, for development only. */
  directory?: string;
  /** Signs the links. Left out in development: links then stop working at a restart. */
  signingKey?: string;
  callers?: SignInResolver;
}

@Module({})
export class FilesModule {
  static register({
    database,
    directory = resolve('.data/files'),
    signingKey = randomBytes(32).toString('hex'),
    callers = NOBODY,
  }: FilesOptions): DynamicModule {
    const pool = typeof database === 'string' ? createPool(database) : undefined;
    const records = typeof database === 'string' ? new PgFileRecords(pool!) : database;
    return {
      module: FilesModule,
      // Global, so that any module can store and link files.
      global: true,
      controllers: [FilesController],
      providers: [
        SignedInGuard,
        { provide: SIGN_IN, useValue: callers },
        { provide: FileStorage, useValue: new FileStorage(records, directory, signingKey) },
        // Closes this application's connections when it stops.
        { provide: 'M22_FILES_CLOSER', useValue: { onModuleDestroy: () => pool?.end() } },
      ],
      exports: [FileStorage],
    };
  }
}
