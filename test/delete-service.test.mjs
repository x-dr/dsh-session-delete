import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, lstat, mkdir, rm, writeFile, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { promises as fs } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { SessionDeleteService } from '../lib/index.js';

async function fixture(t, { live = false, id = 'session-0123', filename = 'session.v4.jsonl.zstd' } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-delete-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, 'sessions');
  const project = join(root, '--test--');
  const dir = join(project, id.replaceAll('$', '~0024'));
  const log = join(dir, filename);
  const cacheRoot = join(home, 'custom-storage');
  const cacheDir = join(cacheRoot, 'session_projcache', 'sessions');
  const cache = join(cacheDir, id + '.json');
  await mkdir(dir, { recursive: true });
  await mkdir(cacheDir, { recursive: true });
  await writeFile(log, 'test log');
  await writeFile(cache, 'checkpoint');

  const header = { id, cwd: '/test', createdAt: 1 };
  const snapshot = { header, location: { kind: 'jsonl', path: log }, sizeBytes: 8 };
  const events = [];
  const instance = { id, header, data: { close: async () => { events.push('close'); } } };
  function registry(name, entry) {
    const store = new Map(live ? [[id, entry]] : []);
    return {
      store, get: key => store.get(key)?.[name],
      detachEntered(current) {
        assert.equal(current, store.get(id));
        store.delete(id);
        events.push(name);
      }
    };
  }
  const sessions = registry('session', { id, session: instance });
  sessions.flush = async session => {
    assert.equal(session, instance);
    events.push('flush');
  };
  const table = {
    async delete(key) {
      assert.equal(key, id);
      events.push('checkpoint');
      return true;
    }
  };
  const workspace = {
    sessionIds: [id, 'other'],
    async detachSession(key) {
      assert.equal(key, id);
      events.push('detach');
    }
  };
  const registryService = {
    archivedSessionIds: [],
    async archiveSession(key, options) {
      assert.equal(key, id);
      assert.deepEqual(options, { stopActivity: true });
      events.push('archive');
      this.archivedSessionIds.push(id);
      await ctx.parallel('workspace/session-stop', { sessionId: id });
    },
    unarchiveSession: async () => {
      events.push('unarchive');
      registryService.archivedSessionIds = [];
    },
    unpinSession: async () => { events.push('unpin'); },
    list: () => [workspace]
  };
  const services = {
    agents: registry('agent', { id, agent: { id } }),
    storageDomain: { get: key => key === 'session_projcache' ? { table: name => name === 'sessions' ? table : undefined } : undefined },
    storage: { backend: { get: () => ({ root: cacheRoot }) } },
    workspaceRegistry: registryService
  };
  const persistence = {
    root,
    stat: async key => key === id ? snapshot : undefined,
    list: () => assert.fail('single-session deletion must not list other sessions'),
    async acquireWriteLease(value) {
      assert.equal(value.id, id);
      events.push('lock');
      return { release: async () => { events.push('unlock'); } };
    }
  };
  const ctx = {
    sessions, sessionPersistence: persistence, get: key => services[key],
    logger: { warn: () => events.push('warning') },
    waterfall: async () => [],
    emit: (name, key) => { events.push([name, key]); },
    parallel: async (name, request) => {
      assert.equal(name, 'workspace/session-stop');
      assert.deepEqual(request, { sessionId: id });
      events.push('stop');
    }
  };
  const service = new SessionDeleteService(ctx);
  return { home, id, dir, log, cacheDir, cache, snapshot, events, instance, ctx, services, sessions, table,
    registryService, persistence, service, describe: () => service.describe({ sessionId: id }),
    remove: () => service.deleteSession({ sessionId: id }) };
}

const gone = path => assert.rejects(lstat(path), { code: 'ENOENT' });

test('describe reports a marker-only turn, reminders and physical log size', async t => {
  const f = await fixture(t, { live: true });
  f.ctx.waterfall = async () => [{ kind: 'turn' }, { kind: 'schedule', items: [{ id: 's', label: '提醒' }] }];
  assert.deepEqual(await f.describe(), {
    sessionId: f.id, cwd: '/test', live: true, sizeBytes: 8,
    activity: [{ kind: 'turn', count: 1, items: [] }, { kind: 'schedule', count: 1, items: [{ id: 's', label: '提醒' }] }]
  });
  assert.deepEqual(f.events, []);
});

test('live teardown, flush, writer close, lease and final checkpoint run once for two tabs', async t => {
  const f = await fixture(t, { live: true });
  let queuedWrite;
  const detach = f.sessions.detachEntered;
  f.sessions.detachEntered = entry => {
    detach(entry);
    queuedWrite = sleep(75).then(() => writeFile(f.cache, 'detach checkpoint'));
  };
  const drop = f.table.delete;
  f.table.delete = async id => { await queuedWrite; return drop(id); };
  const [a, b] = await Promise.all([f.remove(), f.remove()]);
  assert.deepEqual(a, b);
  assert.equal(a.deleted, true);
  assert.deepEqual(a.warnings, []);
  assert.deepEqual(a.removed, { log: true, projectionCache: true, orphanedProjectionCaches: [] });
  assert.deepEqual(f.events, ['archive', 'stop', 'flush', 'agent', 'session', 'close', 'lock', 'unlock',
    'checkpoint', 'detach', 'unpin', 'unarchive']);
  await gone(f.dir);
  await gone(f.cache);
});

test('stat.location selects the actual historical generation and leaves all unrelated caches alone', async t => {
  const f = await fixture(t, { filename: 'session.jsonl', id: 'abc$xyz' });
  const unrelated = join(f.cacheDir, 'unlisted.json');
  await writeFile(unrelated, 'another session');
  f.persistence.locate = () => assert.fail('must use stat.location');
  f.table.delete = async () => false;
  delete f.persistence.list;
  const result = await f.remove();
  assert.equal(result.removed.projectionCache, true);
  assert.deepEqual(f.events.at(-1), ['api-session/removed', f.id]);
  assert.equal(await readFile(unrelated, 'utf8'), 'another session');
  await gone(f.dir);
  await gone(f.cache);
});

test('legacy locate, home resolver and archived session stop still work', async t => {
  const f = await fixture(t);
  delete f.snapshot.location;
  delete f.services.storage;
  delete f.persistence.acquireWriteLease;
  f.services.dshHomePath = () => f.cacheDir;
  f.persistence.locate = () => ({ path: f.log });
  f.registryService.archivedSessionIds = [f.id];
  assert.equal((await f.remove()).deleted, true);
  assert.equal(f.events.includes('archive'), false);
  assert.equal(f.events.filter(name => name === 'stop').length, 1);
  await gone(f.cache);
});

test('pending writer materializes on flush before deletion', async t => {
  const f = await fixture(t, { live: true });
  await rm(f.log);
  delete f.snapshot.location;
  f.persistence.locate = () => ({ kind: 'jsonl', path: f.log });
  f.sessions.flush = async () => { await writeFile(f.log, 'header'); };
  assert.equal((await f.remove()).deleted, true);
  await gone(f.dir);
});

test('unsupported stores and invalid locations fail before destructive side effects', async t => {
  const f = await fixture(t, { live: true });
  const bad = [
    undefined,
    { kind: 'sqlite', path: join(f.home, '.segments', 'sessions.sqlite') },
    { kind: 'sqlite', path: f.log },
    { kind: 'jsonl', path: 'session.v2.jsonl' },
    { kind: 'jsonl', path: join(f.dir, 'unrelated.jsonl') },
    { kind: 'jsonl', path: join(f.dir, '..', 'other', 'session.jsonl') },
    { kind: 'jsonl', path: join(f.home, 'outside', f.id, 'session.jsonl') }
  ];
  for (const location of bad) {
    f.snapshot.location = location;
    await assert.rejects(f.describe(), { code: 'delete/unsupported' });
    await assert.rejects(f.remove(), { code: 'delete/unsupported' });
  }
  f.snapshot.location = { kind: 'jsonl', path: f.log };
  f.snapshot.header = { id: 'other' };
  await assert.rejects(f.remove(), { code: 'delete/unsupported' });
  assert.deepEqual(f.events, []);
  assert.equal(await readFile(f.log, 'utf8'), 'test log');
});

test('directory junction cannot redirect a delete into a different directory', async t => {
  const f = await fixture(t);
  const other = join(f.home, 'other');
  await mkdir(other);
  await writeFile(join(other, 'session.jsonl'), 'keep');
  const alias = join(f.dir, '..', 'session-link');
  try {
    await symlink(other, alias, 'junction');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    // Restricted Windows runners cannot create junctions. Model lstat on
    // the link itself while all other filesystem calls still use real files.
    t.diagnostic('Junction creation unavailable. Simulating junction metadata.');
    await mkdir(alias);
    await writeFile(join(alias, 'session.jsonl'), 'keep');
    const original = fs.lstat;
    const mock = t.mock.method(fs, 'lstat', async (path, options) => {
      if (path === alias) return { isDirectory: () => false, isSymbolicLink: () => true };
      return original(path, options);
    });
    syncBuiltinESMExports();
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  }
  f.snapshot.header = { id: 'session-link' };
  f.snapshot.location.path = join(alias, 'session.jsonl');
  f.persistence.stat = async () => f.snapshot;
  await assert.rejects(f.service.deleteSession({ sessionId: 'session-link' }), { code: 'delete/unsupported' });
  assert.equal(await readFile(join(other, 'session.jsonl'), 'utf8'), 'keep');
  assert.deepEqual(f.events, []);
});

test('rejects invalid IDs and nonexistent sessions before any mutation', async t => {
  const f = await fixture(t);
  for (const sessionId of [null, '', '..', 'a/b', 'a\\b', 'x'.repeat(129), 42]) {
    await assert.rejects(f.service.deleteSession({ sessionId }), { code: 'delete/invalid-request' });
  }
  await assert.rejects(f.service.deleteSession({ sessionId: 'other' }), { code: 'session/not-found' });
  await rm(f.log);
  await assert.rejects(f.remove(), { code: 'session/not-found' });
  assert.deepEqual(f.events, []);
  await lstat(f.dir);
});

test('waits for cancellation and preserves disk on failed flush, allowing retry', async t => {
  const f = await fixture(t, { live: true });
  let calls = 0;
  f.ctx.waterfall = async () => ++calls === 1 ? [{ kind: 'turn' }] : [];
  const flush = f.sessions.flush;
  f.sessions.flush = async () => { throw new Error('flush failed'); };
  await assert.rejects(f.remove(), /flush failed/);
  assert.equal(calls, 2);
  assert.equal(await readFile(f.log, 'utf8'), 'test log');
  assert.equal(f.sessions.get(f.id), f.instance);
  f.sessions.flush = flush;
  assert.equal((await f.remove()).deleted, true);
});

test('rejects a live registry change while confirming, without detaching the new entry', async t => {
  const f = await fixture(t, { live: true });
  f.sessions.flush = async () => { f.sessions.store.set(f.id, { id: f.id, session: {} }); };
  await assert.rejects(f.remove(), { code: 'delete/changed' });
  assert.equal(f.events.includes('agent'), false);
  await lstat(f.log);
});

test('checks file identity under the lease and releases it on refusal', async t => {
  const f = await fixture(t);
  const acquire = f.persistence.acquireWriteLease;
  f.persistence.acquireWriteLease = async header => {
    await writeFile(f.log, 'a changed session');
    return acquire(header);
  };
  await assert.rejects(f.remove(), { code: 'delete/changed' });
  assert.ok(f.events.includes('unlock'));
  assert.deepEqual(f.registryService.archivedSessionIds, []);
  assert.equal(await readFile(f.log, 'utf8'), 'a changed session');
  await lstat(f.cache);
});

test('a competing writer prevents physical deletion', async t => {
  const f = await fixture(t);
  f.registryService.pinnedSessionIds = [f.id];
  f.registryService.pinSession = async id => f.events.push(['restore pin', id]);
  f.persistence.acquireWriteLease = async () => { throw new Error('already owned'); };
  await assert.rejects(f.remove(), /already owned/);
  assert.deepEqual(f.events.slice(-2), ['unarchive', ['restore pin', f.id]]);
  await lstat(f.log);
  await lstat(f.cache);
});

test('a transient filesystem lock is retried against the same log', async t => {
  const f = await fixture(t);
  const original = fs.rm;
  let attempts = 0;
  const mock = t.mock.method(fs, 'rm', async (path, options) => {
    if (path === f.dir && ++attempts === 1) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    return original(path, options);
  });
  syncBuiltinESMExports();
  try {
    assert.equal((await f.remove()).deleted, true);
    assert.equal(attempts, 2);
    await gone(f.dir);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('an active turn that refuses to stop prevents removal', async t => {
  const f = await fixture(t, { live: true });
  f.ctx.waterfall = async () => [{ kind: 'turn' }];
  await assert.rejects(f.remove(), { code: 'delete/busy' });
  assert.deepEqual(f.events, ['archive', 'stop', 'unarchive']);
  assert.equal(f.sessions.get(f.id), f.instance);
  await lstat(f.log);
  await lstat(f.cache);
});

test('a failed deletion preserves an existing archive', async t => {
  const f = await fixture(t);
  f.registryService.archivedSessionIds = [f.id];
  f.persistence.acquireWriteLease = async () => { throw new Error('already owned'); };
  await assert.rejects(f.remove(), /already owned/);
  assert.deepEqual(f.registryService.archivedSessionIds, [f.id]);
  assert.deepEqual(f.events, ['stop']);
});

test('lease release failure after successful deletion is a cleanup warning', async t => {
  const f = await fixture(t);
  f.persistence.acquireWriteLease = async () => ({ release: async () => { throw new Error('release failed'); } });
  const result = await f.remove();
  assert.deepEqual(result.warnings, ['lease']);
  await gone(f.log);
  await gone(f.cache);
});

test('metadata cleanup errors are reported without claiming that log deletion failed', async t => {
  const f = await fixture(t);
  f.registryService.unpinSession = async () => { throw new Error('registry lock'); };
  f.table.delete = async () => { throw new Error('cache locked'); };
  const result = await f.remove();
  assert.equal(result.deleted, true);
  assert.deepEqual(result.warnings, ['projectionCache', 'pin']);
  assert.ok(f.events.includes('unarchive'));
  await gone(f.dir);
});
