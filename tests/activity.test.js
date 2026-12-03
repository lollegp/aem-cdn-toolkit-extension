import test from 'node:test';
import assert from 'node:assert/strict';
class Element {
  constructor() {
    this.value = '';
    this.textContent = '';
    this.children = [];
    this.listeners = {};
    this.dataset = {};
  }
  set textContent(value) {
    this.text = value;
  }
  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join('');
  }
  append(child) {
    this.children.push(child);
  }
  replaceChildren() {
    this.children = [];
    this.textContent = '';
  }
  addEventListener(event, handler) {
    this.listeners[event] = handler;
  }
}
let instance = 0;
async function setup(records = []) {
  const elements = Object.fromEntries(
    [
      'history',
      'refreshHistory',
      'clearHistory',
      'activityStatus',
      'historySearch',
      'historyState',
      'historyProvider',
      'historyProgram',
    ].map((id) => [id, new Element()]),
  );
  const state = { records },
    listeners = {};
  globalThis.document = {
    getElementById: (id) => elements[id],
    createElement: (tag) => Object.assign(new Element(), { tag }),
  };
  globalThis.chrome = {
    runtime: {
      sendMessage: async (message) => {
        assert.equal(message.action, 'clearHistory');
        state.records = [];
        return { ok: true };
      },
    },
    storage: {
      local: {
        get: async () => ({
          purgeHistory: state.records,
          akamaiHistory: state.akamaiHistory,
        }),
        remove: async (key) => {
          assert.equal(key, 'purgeHistory');
          state.records = [];
        },
        setAccessLevel: async () => {},
      },
      session: { setAccessLevel: async () => {} },
      onChanged: { addListener: (handler) => (listeners.changed = handler) },
    },
  };
  await import('../activity.js?test=' + instance++);
  return { elements, state, listeners };
}
test('Activity renders stored requests independently of environment settings', async () => {
  const record = {
    id: 'request-1',
    environment: 'QA EU',
    country: 'US',
    scope: 'page',
    state: 'succeeded',
    startedAt: new Date().toISOString(),
    target: 'https://publish.example.invalid/page?q=1',
    forwardedHost: 'public.example.invalid',
    mode: 'soft',
    httpStatus: 200,
    purgeId: 'provider-1',
  };
  const { elements } = await setup([record]);
  assert.equal(elements.history.children.length, 1);
  const [title, details] = elements.history.children[0].children;
  assert.match(title.textContent, /QA EU.*PAGE.*SUCCEEDED/);
  assert.match(details.textContent, /HTTP 200/);
  assert.match(details.textContent, /provider-1/);
});
test('Activity refreshes on log changes and its own clear CTA leaves an empty state', async () => {
  const { elements, state, listeners } = await setup();
  assert.equal(elements.history.textContent, 'No purge requests recorded.');
  state.records = [
    {
      id: 'pending',
      environment: 'CUSTOM',
      country: 'US',
      scope: 'all',
      state: 'pending',
      startedAt: new Date(Date.now() - 31000).toISOString(),
      target: 'https://publish.example.invalid/',
      forwardedHost: 'public.example.invalid',
      mode: 'all',
    },
  ];
  await listeners.changed({ purgeHistory: {} }, 'local');
  assert.match(
    elements.history.children[0].children[0].textContent,
    /UNKNOWN.*interrupted/,
  );
  await elements.clearHistory.listeners.click();
  assert.deepEqual(state.records, []);
  assert.equal(elements.history.textContent, 'No purge requests recorded.');
});

test('Activity shows distinct status icons and bold labels with literal log values', async () => {
  const records = ['succeeded', 'failed', 'pending', 'unknown'].map(
    (state) => ({
      id: state,
      environment: 'QA',
      country: 'US',
      scope: 'page',
      state,
      startedAt: new Date().toISOString(),
      target: '<script>literal</script>',
      forwardedHost: 'public.example.invalid',
      mode: 'soft',
      httpStatus: 500,
      error: 'Example error',
    }),
  );
  const { elements } = await setup(records);
  const icons = ['✅', '❌', '⏳', '⚠️'];
  elements.history.children.forEach((card, index) => {
    assert.ok(card.children[0].textContent.includes(icons[index]));
    const rows = card.children[1].children;
    const purge = rows.find((row) => row.children[0].textContent === 'PURGE ');
    assert.equal(purge.children[0].tag, 'strong');
    assert.equal(purge.children[1].textContent, '<script>literal</script>');
    assert.ok(rows.some((row) => row.children[0].textContent === 'Mode: '));
  });
});

test('Activity filters by effective status and a case-insensitive search', async () => {
  const records = ['accepted', 'failed'].map((state) => ({
    id: state,
    state,
    environment: 'QA Europe',
    country: 'US',
    scope: 'page',
    startedAt: new Date().toISOString(),
    target: 'https://publish.example.invalid/page',
    mode: 'soft',
  }));
  const h = await setup(records);
  assert.match(
    h.elements.history.children[0].children[0].textContent,
    /📨.*ACCEPTED/,
  );
  h.elements.historyState.value = 'failed';
  await h.elements.historyState.listeners.change();
  assert.equal(h.elements.history.children.length, 1);
  h.elements.historySearch.value = 'missing';
  await h.elements.historySearch.listeners.input();
  assert.match(h.elements.history.textContent, /No requests match/);
  h.elements.historySearch.value = 'europe';
  await h.elements.historySearch.listeners.input();
  assert.equal(h.elements.history.children.length, 1);
});

test('Failed activity clearing keeps records and shows an actionable error', async () => {
  const h = await setup([
    { state: 'succeeded', startedAt: new Date().toISOString(), id: 'kept' },
  ]);
  chrome.runtime.sendMessage = async () => ({
    ok: false,
    text: 'Cannot clear activity',
  });
  await h.elements.clearHistory.listeners.click();
  assert.equal(h.state.records.length, 1);
  assert.equal(h.elements.activityStatus.textContent, 'Cannot clear activity');
});

test('Program filter isolates identical environments and combines with other filters', async () => {
  const records = [
    { program: 'one', programName: 'First', state: 'succeeded' },
    { program: 'two', programName: 'Second', state: 'failed' },
    { state: 'succeeded' },
  ].map((record, index) => ({
    ...record,
    id: String(index),
    environment: 'PROD',
    country: 'US',
    startedAt: new Date().toISOString(),
  }));
  const { elements, listeners, state } = await setup(records);
  assert.deepEqual(
    elements.historyProgram.children.map((option) => option.value),
    ['', 'one', 'two', 'default'],
  );
  const badge = elements.history.children[0].children[0].children[0];
  assert.equal(badge.className, 'program-badge');
  assert.equal(badge.textContent, 'Program: First');
  elements.historyProgram.value = 'two';
  await elements.historyProgram.listeners.change();
  assert.equal(elements.history.children.length, 1);
  assert.match(elements.history.textContent, /Second/);
  elements.historyState.value = 'succeeded';
  await elements.historyState.listeners.change();
  assert.match(elements.history.textContent, /No requests match/);
  elements.historyState.value = '';
  state.records.push({ ...records[0], id: 'new' });
  await listeners.changed({ purgeHistory: {} }, 'local');
  assert.equal(elements.historyProgram.value, 'two');
  assert.equal(elements.history.children.length, 1);
  elements.historyProgram.value = 'default';
  await elements.historyProgram.listeners.change();
  assert.match(elements.history.textContent, /Program: Default/);
});

test('Activity displays response bodies as expandable literal text', async () => {
  const { elements } = await setup([
    {
      id: 'response',
      state: 'failed',
      startedAt: new Date().toISOString(),
      responseBody: '<script>literal</script>',
    },
  ]);
  const details = elements.history.children[0].children[1];
  const response = details.children.find(
    (element) => element.className === 'response-log',
  );
  assert.equal(response.tag, 'details');
  assert.equal(response.children[0].textContent, 'Response body');
  assert.equal(response.children[1].tag, 'pre');
  assert.equal(response.children[1].textContent, '<script>literal</script>');
});

test('Selecting the Akamai report reads its own history and network', async () => {
  const { elements, state } = await setup();
  state.akamaiHistory = [
    {
      environment: 'DEV',
      country: 'US',
      state: 'accepted',
      scope: 'all',
      target: 'CP code 123',
      network: 'staging',
      startedAt: new Date().toISOString(),
    },
  ];
  elements.historyProvider.value = 'akamai';
  await elements.historyProvider.listeners.change();
  assert.match(elements.history.textContent, /CP code 123/);
  elements.historyState.value = 'succeeded';
  await elements.historyState.listeners.change();
  assert.match(elements.history.textContent, /OK \(request accepted\)/);
  assert.match(elements.history.textContent, /staging/);
  elements.historyProvider.value = 'fastly';
  await elements.historyProvider.listeners.change();
  assert.match(elements.history.textContent, /No purge requests/);
});
