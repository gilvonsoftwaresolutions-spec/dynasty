// Run once on a new installation. The values come from the environment, not the command line,
// so that the password does not end up in the shell history.
//   DATABASE_URL=... FIRST_ADMIN_EMAIL=... FIRST_ADMIN_PASSWORD=... node <this file, built>
import { createFirstAdmin } from './first-admin.js';

const { DATABASE_URL, FIRST_ADMIN_EMAIL, FIRST_ADMIN_PHONE } = process.env;
const chosen = process.env.FIRST_ADMIN_PASSWORD;

if (!DATABASE_URL || !chosen || !(FIRST_ADMIN_EMAIL || FIRST_ADMIN_PHONE)) {
  console.error(
    'Set DATABASE_URL, FIRST_ADMIN_PASSWORD and FIRST_ADMIN_EMAIL or FIRST_ADMIN_PHONE',
  );
  process.exit(1);
}

try {
  const result = await createFirstAdmin(DATABASE_URL, {
    email: FIRST_ADMIN_EMAIL || undefined,
    phone: FIRST_ADMIN_PHONE || undefined,
    password: chosen,
  });
  console.log(
    result === 'created'
      ? 'The first admin was created'
      : 'An admin already exists. Nothing changed',
  );
} catch (error) {
  // The message of a refused value or a used address. It never includes the password.
  console.error(`No admin was created: ${(error as Error).message}`);
  process.exitCode = 1;
}
