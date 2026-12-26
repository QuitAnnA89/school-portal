// Из backend: npm run build, затем node load/passwords/run.mjs [--smoke | --steady].
import assert from 'node:assert/strict';
import { GenericContainer } from 'testcontainers';
import { runLoad } from '../bench.mjs';
import { credentials } from './credentials.mjs';
import { consumeLinks, requestLinks } from './links.mjs';
import { mailbox, testMail } from './mail.mjs';
import { reads } from './reads.mjs';
import { seed } from './seed.mjs';

async function checkFinalState(sql) {
  const [state] = await sql(`
    select
      (select count(*)::int from users where email_verified_at is not null) verified,
      (select count(*)::int from users where not password_is_temporary) personal,
      (select count(*)::int from password_changes where user_id=changed_by) own,
      (select count(*)::int from password_changes where user_id<>changed_by) issued,
      (select count(*)::int from sessions where revoked_at is null) active,
      (select count(*)::int from refresh_tokens where revoked_at is null) refresh,
      (select count(*)::int from email_verification_tokens where used_at is not null) confirmations,
      (select count(*)::int from password_reset_tokens where used_at is not null) resets,
      (select count(*)::int from email_jobs where status='sent') sent,
      (select count(*)::int from email_jobs where status<>'sent') remaining
  `);
  assert.deepEqual(state, {
    verified: 70,
    personal: 20,
    own: 20,
    issued: 10,
    // После замены адреса работают и исходный сеанс, и новый вход.
    active: 105,
    refresh: 105,
    confirmations: 10,
    resets: 10,
    sent: 177,
    remaining: 0,
  });
  return state;
}

const smoke = process.argv.includes('--smoke');
const steady = process.argv.includes('--steady');
const runs = smoke ? ['smoke'] : steady ? ['steady'] : ['1', '2', '3'];
for (const run of runs) {
  const mailpit = await new GenericContainer('axllent/mailpit:latest')
    .withExposedPorts(1025, 8025)
    .start();
  try {
    const output = 'dist/slice-4-' + run + '.json';
    await runLoad(
      { seed, smoke, output, mailpitPort: mailpit.getMappedPort(1025) },
      async (ctx) => {
        const { phase, people, results, measure, sql } = ctx;
        const { traffic, wave, controls } = reads(ctx);
        const mail = mailbox(mailpit.getMappedPort(8025), ctx);
        results.initialState = {
          logins: people.length,
          verified: people.filter((p) => p.verified).length,
          jobs: 151,
        };
        await phase('warmup', () => traffic(60, smoke ? 1200 : 5000));
        if (steady) {
          await phase('steady', () => traffic(100, 180000));
          return;
        }
        if (!smoke) {
          for (const n of [10, 30])
            await phase('ramp-' + n, () => traffic(n, 5000));
          await phase('school', () => traffic(60, 20000));
        }
        await phase('burst', () => traffic(100, smoke ? 1200 : 8000, false));
        await phase('recovery', () => traffic(60, smoke ? 1200 : 10000));
        for (const action of controls) await measure(action);
        await phase('credentials', () =>
          Promise.all([wave(), credentials(ctx)]),
        );
        await phase('requests', () =>
          Promise.all([wave(), requestLinks(ctx), testMail(ctx)]),
        );
        const getToken = await mail.links();
        await phase('redemption', () =>
          Promise.all([wave(), consumeLinks(ctx, getToken)]),
        );
        await mail.finish();
        results.finalState = await checkFinalState(sql);
      },
    );
  } finally {
    await mailpit.stop();
  }
}
