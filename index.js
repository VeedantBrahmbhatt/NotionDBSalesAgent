import 'dotenv/config';
import { getPublicUserByEmail } from './accounts.js';
import { startWithInitialRun } from './copilot.js';

console.log('AI Sales Co-Pilot worker started.');

const workerEmail = process.env.WORKER_USER_EMAIL;

if (!workerEmail) {
  console.error('Set WORKER_USER_EMAIL to run the background worker for a specific account.');
  process.exit(1);
}

const user = await getPublicUserByEmail(workerEmail);
if (!user) {
  console.error(`No local user found for ${workerEmail}.`);
  process.exit(1);
}

startWithInitialRun(user.id).catch((err) => {
  console.error('Startup failed:', err.message);
});
