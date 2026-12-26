import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

export async function login(origin, people, password) {
  for (let offset = 0; offset < people.length; offset += 4) {
    await Promise.all(
      people.slice(offset, offset + 4).map(async (person) => {
        const response = await fetch(origin + '/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: person.identifier, password }),
          signal: AbortSignal.timeout(10000),
        });
        assert.equal(response.status, 200);
        const { accessToken } = await response.json();
        assert.equal(typeof accessToken, 'string');
        person.token = accessToken;
      }),
    );
  }
}

function label(method, path) {
  const [base, query] = path.split('?');
  const route =
    method + ' ' + base.replace(/\/(?:\d+|[0-9a-f-]{36})(?=\/|$)/g, '/:id');
  if (route !== 'GET /bell-times') return route;
  return (
    route +
    (query.includes('date=')
      ? ' day'
      : query.includes('classId=')
        ? ' class'
        : ' history')
  );
}

const round = (value) => Number(value.toFixed(2));
export function distribution(times) {
  times.sort((a, b) => a - b);
  const p = (q) => round(times[Math.ceil(times.length * q) - 1]);
  return {
    n: times.length,
    p50: p(0.5),
    p95: p(0.95),
    p99: p(0.99),
    max: p(1),
  };
}
function summarize(values) {
  return {
    ...distribution(values.map((v) => v.ms)),
    bytes: values.reduce((sum, v) => sum + v.size, 0),
  };
}

export function client(origin, people) {
  const records = [];
  async function call(actor, method, path, body, expected = 200, name) {
    const person =
      typeof actor === 'string' ? people.find((u) => u.role === actor) : actor;
    const route = name ?? label(method, path);
    const headers =
      actor === null ? {} : { authorization: 'Bearer ' + person.token };
    if (body) headers['content-type'] = 'application/json';
    const start = performance.now();
    const response = await fetch(origin + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await response.text();
    let result;
    try {
      result = text ? JSON.parse(text) : undefined;
    } catch {
      throw new Error(`${route} → HTTP ${response.status}, некорректный JSON`);
    }
    const ms = performance.now() - start;
    if (![expected].flat().includes(response.status)) {
      throw new Error(`${route} → HTTP ${response.status}`);
    }
    if (response.status === 204) assert.ok(!text);
    if (response.status >= 400)
      assert.equal(result.statusCode, response.status);
    records.push({
      route,
      ms,
      start,
      size: Buffer.byteLength(text),
      status: response.status,
      role: person?.role ?? 'public',
    });
    return result;
  }
  function report(seconds, start) {
    const groups = Object.groupBy(records, (r) => r.route);
    const countBy = (field) =>
      Object.fromEntries(
        Object.entries(Object.groupBy(records, (r) => r[field])).map(
          ([k, v]) => [k, v.length],
        ),
      );
    const out = {
      ...summarize(records),
      seconds: round(seconds),
      rps: round(records.length / seconds),
      statuses: countBy('status'),
      roles: countBy('role'),
      routes: Object.fromEntries(
        Object.entries(groups).map(([route, values]) => {
          const stats = summarize(values);
          if (values.some((v) => v.status >= 400)) {
            stats.byStatus = Object.fromEntries(
              Object.entries(Object.groupBy(values, (v) => v.status)).map(
                ([status, items]) => [status, summarize(items)],
              ),
            );
          }
          return [route, stats];
        }),
      ),
    };
    if (seconds >= 180) {
      out.minutes = [0, 1, 2].map((i) =>
        summarize(
          records.filter((r) => Math.floor((r.start - start) / 60000) === i),
        ),
      );
    }
    records.length = 0;
    return out;
  }
  return { call, report };
}

export async function drive(people, duration, paced, browse, offset = 0) {
  const end = performance.now() + duration;
  await Promise.all(
    people.map(async (person, position) => {
      const index = position + offset;
      let state = 12345 + index * 7919;
      const pause = () => {
        state = (1664525 * state + 1013904223) >>> 0;
        return state / 2 ** 32;
      };
      if (paced) await wait(pause() * 600);
      for (let step = 0; performance.now() < end; step++) {
        await browse(person, index, step);
        if (paced)
          await wait(
            Math.max(0, Math.min(end - performance.now(), 400 + pause() * 800)),
          );
      }
    }),
  );
}
