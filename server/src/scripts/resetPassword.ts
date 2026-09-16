/** Usage: npm run admin:reset-password -- <email> <new-password> */
import '../db';
import { findUserRowByEmail, updateUser } from '../services/users';
import { validatePasswordStrength } from '../auth/passwords';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: npm run admin:reset-password -- <email> <new-password>');
  process.exit(1);
}
const weak = validatePasswordStrength(password);
if (weak) {
  console.error(weak);
  process.exit(1);
}
const row = findUserRowByEmail(email);
if (!row) {
  console.error('No user with that email');
  process.exit(1);
}
await updateUser(row.id, { password, disabled: false });
console.log('Password updated and sessions revoked.');
