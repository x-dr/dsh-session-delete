import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { setImmediate as tick } from 'node:timers/promises';

const script = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
const target = { sessionId: 'session-1', displayTitle: '会话 1' };
const details = { ...target, sizeBytes: 2048, activity: [{ kind: 'turn', count: 1, items: [] }] };

// Execute the packed script as DSH does. Only the host's three hooks and
// component props need to be modeled to drive the confirmation dialog.
function mount({ legacy = false, call = async () => ({ ok: true, value: details }) } = {}) {
  const slots = new Map();
  const removed = [];
  let plugin, menu, dictionaries, cursor = 0, allowed = true;
  const state = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const i = cursor++;
      if (!(i in state)) state[i] = initial;
      return [state[i], value => { state[i] = value; }];
    },
    useRef(initial) { return state[cursor++] ??= { current: initial }; },
    useEffect(effect) { if (!state[cursor++]) state[cursor - 1] = effect(); }
  };
  runInNewContext(script, { window: { __ModuleLoader__: { load: value => { plugin = value; } } } });
  assert.equal(plugin.id, 'dsh-session-delete');
  const { apply } = plugin.factory(name => {
    if (name === 'react') return react;
    assert.equal(name, '@deepseek-ai/dsh-client-ui-primitives');
    return { Button: 'Button', Modal: 'Modal', MenuItemButton: 'MenuItemButton', IconTrashOutlineRegular: 'Icon' };
  });
  const t = (key, values) => dictionaries.zh[key].replace(/\{(\w+)\}/g, (_, k) => values[k]);
  const services = {
    sessions: { handleSessionRemoved: id => removed.push(id) },
    remoteAccess: { source: (kind, id, action) => {
      assert.equal(kind, 'session');
      assert.match(action, /^sessionDelete\/(describe|deleteSession)$/);
      return { getSnapshot: () => allowed && id === target.sessionId };
    } },
    contextMenus: legacy ? undefined : { register: provider => { menu = provider; } }
  };
  apply({
    effect: install => install(),
    get: name => services[name],
    connection: { rpc: { call } },
    locale: { register: (_, dict) => { dictionaries = dict; }, bind: () => t },
    slots: {
      inject: (_, register) => register(),
      register: (slot, component) => slots.set(slot.name, { ...slot, component })
    }
  });
  const overlay = slots.get('shell.overlay');
  const actions = overlay.inject();
  const pending = actions.hooks.deleteRequest.getSnapshot;
  function render() {
    cursor = 0;
    const form = overlay.component({ ...actions, t, useDeleteRequest: select => select(pending()) });
    if (!form) return null;
    const { props } = form.type(form.props);
    const [cancel, confirm] = props.footer.props.children;
    return { ...props, cancel: cancel.props, confirm: confirm?.props };
  }
  return { slots, menu, actions, removed, pending, dictionaries, t, render, services, deny: () => { allowed = false; } };
}

test('new session menu captures the clicked row, respects current permissions and avoids a duplicate legacy entry', () => {
  const f = mount();
  assert.deepEqual(Object.keys(f.dictionaries.zh).sort(), Object.keys(f.dictionaries.en).sort());
  assert.equal(f.menu.target, 'session');
  assert.equal(f.slots.size, 1);
  const [row] = f.menu.resolve(target);
  assert.equal(row.label, '删除会话');
  assert.equal(row.danger, true);
  row.run();
  assert.deepEqual({ ...f.pending() }, target);
  f.actions.settleDeleteRequest();
  f.deny();
  assert.equal(f.menu.resolve(target).length, 0);
  row.run();
  assert.equal(f.pending(), null);
});

test('older sidebar slot dismisses its menu and opens the same dialog', () => {
  const f = mount({ legacy: true });
  const slot = f.slots.get('sidebar.workspaces.session.menu.item');
  let open = true;
  const row = slot.component({ ...slot.inject(), ...target, t: f.t, useMenuOpenState: () => [open, value => { open = value; }] });
  row.props.onSelect();
  assert.equal(open, false);
  assert.equal(f.pending().sessionId, target.sessionId);
});

test('confirmation waits for describe, sends one RPC on double click and removes only that row', async () => {
  const calls = [];
  const f = mount({ call: async (channel, action, payload) => {
    assert.equal(channel, '/api');
    assert.equal(payload.args.request.sessionId, target.sessionId);
    calls.push(action);
    return { ok: true, value: action.endsWith('describe') ? details : { sessionId: target.sessionId, deleted: true } };
  } });
  f.menu.resolve(target)[0].run();
  const loading = f.render();
  assert.equal(loading.confirm.disabled, true);
  await loading.confirm.onClick();
  await tick();
  const form = f.render();
  assert.equal(form.confirm.disabled, false);
  assert.match(JSON.stringify(form.children), /1 个进行中的轮次/);
  assert.match(JSON.stringify(form.children), /2.0 KB/);
  const first = form.confirm.onClick();
  form.onClose();
  assert.ok(f.pending());
  await Promise.all([first, form.confirm.onClick()]);
  assert.deepEqual(calls, ['sessionDelete/describe', 'sessionDelete/deleteSession']);
  assert.deepEqual(f.removed, [target.sessionId]);
  assert.equal(f.pending(), null);
});

test('failed inspection disables delete and leaves a working cancel action', async () => {
  const f = mount({ call: async () => ({ ok: false, error: { code: 'delete/unsupported' } }) });
  f.menu.resolve(target)[0].run();
  f.render();
  await tick();
  const dialog = f.render();
  assert.equal(dialog.confirm.disabled, true);
  assert.match(JSON.stringify(dialog.children), /JSONL/);
  dialog.cancel.onClick();
  assert.equal(f.pending(), null);
});

test('a negative or mismatched reply never hides a session', async () => {
  for (const value of [{ sessionId: 'other', deleted: true }, { sessionId: target.sessionId, deleted: false }]) {
    const f = mount({ call: async () => ({ ok: true, value }) });
    await assert.rejects(f.actions.deleteSession(target.sessionId));
    assert.deepEqual(f.removed, []);
  }
});

test('a changed target requires a fresh inspection before another delete', async () => {
  const f = mount({ call: async (_, action) => action.endsWith('describe')
    ? { ok: true, value: details } : { ok: false, error: { code: 'delete/changed', message: 'Reopen' } } });
  f.menu.resolve(target)[0].run();
  f.render();
  await tick();
  await f.render().confirm.onClick();
  const dialog = f.render();
  assert.equal(dialog.confirm.disabled, true);
  assert.match(JSON.stringify(dialog.children), /删除失败/);
  assert.deepEqual(f.removed, []);
});

test('a failed list update after a successful delete offers close instead of retry', async () => {
  const f = mount({ call: async (_, action) => ({ ok: true, value: action.endsWith('describe')
    ? details : { sessionId: target.sessionId, deleted: true } }) });
  f.services.sessions = { refresh: async () => { throw new Error('offline'); } };
  f.menu.resolve(target)[0].run();
  f.render();
  await tick();
  await f.render().confirm.onClick();
  const dialog = f.render();
  assert.equal(dialog.confirm, undefined);
  assert.match(JSON.stringify(dialog.children), /日志已删除/);
  dialog.cancel.onClick();
  assert.equal(f.pending(), null);
});
