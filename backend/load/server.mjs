import 'reflect-metadata';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule, setupApp } from '../dist/index.js';
import { DB } from '../dist/infrastructure/db/index.js';

if (!process.send || !process.env.LOAD_DB)
  throw new Error('Запускайте через node load/run.mjs');
process.env.DATABASE_URL = process.env.LOAD_DB;
process.env.JWT_SECRET = randomBytes(32).toString('hex');
// Не используем настройки почты машины даже при запуске других срезов.
const port = process.env.LOAD_MAILPIT_PORT;
Object.assign(process.env, {
  SMTP_ENABLED: port ? 'true' : 'false',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: port,
  SMTP_SECURITY: 'plain',
  SMTP_FROM: 'portal@school.test',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  PORTAL_URL: 'https://portal.school.test',
  EMAIL_LINK_SECRET: randomBytes(32).toString('hex'),
});
if (port) process.env.NODE_ENV = 'test';
const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
setupApp(app);
await app.listen(0, '127.0.0.1');
const pool = app.get(DB).$client;
const delay = monitorEventLoopDelay({ resolution: 10 });
let sample, cpu, start, stats;

process.on('message', async (command) => {
  if (command === 'close') {
    clearInterval(sample);
    await app.close();
    process.disconnect();
    return;
  }
  if (command === 'start') {
    stats = { samples: 0, waiting: 0, maxQueue: 0, peakBusy: 0, peakRSS: 0 };
    cpu = process.cpuUsage();
    start = performance.now();
    delay.reset();
    delay.enable();
    sample = setInterval(() => {
      stats.samples++;
      if (pool.waitingCount) stats.waiting++;
      stats.maxQueue = Math.max(stats.maxQueue, pool.waitingCount);
      stats.peakBusy = Math.max(
        stats.peakBusy,
        pool.totalCount - pool.idleCount,
      );
      stats.peakRSS = Math.max(stats.peakRSS, process.memoryUsage.rss());
    }, 20);
    process.send('ready');
    return;
  }
  clearInterval(sample);
  delay.disable();
  const elapsed = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  process.send({
    ...stats,
    cpuCores: +((user + system) / 1000 / elapsed).toFixed(3),
    loopP99ms: +(delay.percentile(99) / 1e6).toFixed(2),
    rss: process.memoryUsage.rss(),
  });
});
process.send(await app.getUrl());
