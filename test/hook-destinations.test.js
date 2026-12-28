const test = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const { readPolicy, check, destinations, shouldPreview } = require('../js/hook-destinations');

const source = {};
const open = { mode: 'open', rules: [] };
const block = { mode: 'block', rules: [{ kind: 'host', host: 'a.example' }] };
const allow = { mode: 'allow', rules: block.rules };
const origin = 'http://localhost:8181';
const data = { type: 'external-connections-policy', organizationId: 5, policy: block };
const mail = { type: 'email', runOn: ['insert'] };

function web(endpoint) {
  return { type: 'web', runOn: ['insert'], payload: { endpoint, body: 'private' } };
}

function digest(url) {
  return createHash('sha256').update(url, 'utf8').digest('hex');
}

function rule(kind, url) {
  return { kind, host: new URL(url).hostname, fingerprint: digest(url) };
}

async function feedback(hooks, policy) {
  return check(await destinations(hooks), policy);
}

const first = web('https://A.example.:443/path?private=1');
const second = web('https://b.example');

test('accepts only scoped Studio messages with valid rules, including a cleared policy', function() {
  function read(overrides, referrer = origin, host = 'api.local.fliplet.test') {
    return readPolicy(Object.assign({ source, data, origin }, overrides), source, referrer, host, '5');
  }

  assert.deepEqual(read(), { organizationId: 5, policy: block });
  assert.equal(read({ data: { ...data, policy: null } }).policy, null);
  assert.equal(readPolicy({ source, data, origin }, source, origin, 'api.fliplet.test', null), undefined);
  assert.equal(read({ source: {} }), undefined);
  assert.equal(read({ origin: 'https://other.example' }), undefined);
  assert.equal(read({ data: { ...data, organizationId: 7 } }), undefined);
  assert.equal(read({ data: { ...data, policy: { mode: 'all' } } }), undefined);
  assert.equal(read({}, '', 'localhost'), undefined);
  assert.equal(read({}, origin, 'api.fliplet.com'), undefined);

  const spoof = 'https://studio.fliplet.com.other.example';

  assert.equal(read({ origin: spoof }, spoof), undefined);

  const url = rule('url', 'https://a.example/path');
  const withRule = item => read({ data: { ...data, policy: { mode: 'block', rules: [item] } } });

  assert.ok(withRule(url));
  assert.ok(withRule({ ...url, kind: 'prefix' }));
  assert.ok(withRule({ kind: 'wildcard', host: 'a.example' }));
  assert.equal(withRule(null), undefined);
  assert.equal(withRule({ ...url, path: '/private' }), undefined);
  assert.equal(withRule({ ...url, fingerprint: '/private' }), undefined);
  assert.equal(withRule({ ...url, kind: 'host' }), undefined);
});

test('checks hosts and digests locally, retaining order, case, slash and non-default ports', async function() {
  const hooks = [mail, first, web('https://{{host}}/path'), web('https://user:private@b.example/{{id}}'),
    web('http://a.example:8080/Orders/123/?token=private#private')];
  const hosts = await destinations(hooks);
  const base = 'http://a.example:8080/';

  assert.deepEqual(hosts, [
    { index: 2, host: 'a.example', exact: digest('https://a.example/path'), prefixes: [digest('https://a.example/')] },
    { index: 3, host: null },
    { index: 4, host: 'b.example' },
    { index: 5, host: 'a.example', exact: digest(base + 'Orders/123/'), prefixes: [
      digest(base), digest(base + 'Orders/'), digest(base + 'Orders/123/')
    ] }
  ]);
  assert.doesNotMatch(JSON.stringify(hosts), /Orders|private|path|token/);
  assert.deepEqual(await destinations([]), []);
});

test('host and wildcard rules apply to both lists, excluding the wildcard base and suffix lookalikes', async function() {
  const subdomains = [{ kind: 'wildcard', host: 'a.example' }];
  const nested = web('https://x.y.a.example/{{id}}');

  assert.equal(await feedback([first], open), undefined);
  assert.equal(await feedback([first], allow), undefined);
  assert.equal(await feedback([second], block), undefined);
  assert.match(await feedback([mail, first, second], allow), /Hook 3 cannot send to b.example/);
  assert.match(await feedback([first], block), /Hook 1 cannot send to a.example/);
  assert.equal(await feedback([nested], { mode: 'allow', rules: subdomains }), undefined);
  assert.match(await feedback([nested], { mode: 'block', rules: subdomains }), /rule 1/);
  assert.equal(await feedback([first, web('https://nota.example')], { mode: 'block', rules: subdomains }), undefined);
  assert.match(await feedback([web('invalid')], open), /fixed HTTP/);
  assert.match(await feedback([web('https://{{host}}')], open), /fixed HTTP/);
});

test('specific URLs take priority over deepest prefixes, hosts and nested wildcards', async function() {
  const base = 'https://api.x.a.example';
  const rules = [
    { kind: 'wildcard', host: 'a.example' },
    { kind: 'wildcard', host: 'x.a.example' },
    { kind: 'host', host: 'api.x.a.example' },
    rule('prefix', base + '/'),
    rule('prefix', base + '/Orders/'),
    rule('url', base + '/Orders/123')
  ];
  const policy = { mode: 'block', rules };
  const message = await feedback([web(base + '/Orders/123?private#secret')], policy);

  assert.match(message, /rule 6 \(Exact URL\)/);
  assert.doesNotMatch(message, /Orders|123|secret|private/);
  assert.match(await feedback([web(base + '/Orders/')], policy), /rule 5 \(Path prefix\)/);
  assert.match(await feedback([web(base + '/Orders/123/')], policy), /rule 5 \(Path prefix\)/);
  assert.match(await feedback([web(base + '/Orders')], policy), /rule 4/);
  assert.match(await feedback([web(base + '/orders/123')], policy), /rule 4/);
  assert.match(await feedback([web(base + ':8080/Orders/123')], policy), /rule 3/);
  assert.match(await feedback([web('https://other.x.a.example')], policy), /rule 2/);

  const approved = { mode: 'allow', rules: rules.slice(4) };

  assert.equal(await feedback([web(base + '/Orders/123')], approved), undefined);
  assert.match(await feedback([web(base + '/Orders')], approved), /No approved rule matches this destination/);
  assert.match(await feedback([web('http://api.x.a.example/Orders/123')], approved), /No approved rule matches this destination/);
});

test('unknown paths only make a decision indeterminate when a relevant URL rule could change it', async function() {
  const rules = [rule('url', 'https://a.example/path')];
  const hooks = ['{{id}}', 'a/../b', 'a//b', '%2F', 'bad path', 'foo\\bar', 'a/*'].map(path => web('https://a.example/' + path));
  const hosts = await destinations(hooks);

  hosts.forEach(function(item) {
    assert.deepEqual(Object.keys(item), ['index', 'host']);
    assert.match(check([item], { mode: 'allow', rules }), /cannot check/);
    assert.match(check([item], { mode: 'block', rules }), /cannot check/);
    assert.equal(check([item], { mode: 'allow', rules: [...rules, ...allow.rules] }), undefined);
    assert.match(check([item], { mode: 'block', rules: [...rules, ...block.rules] }), /rule 2/);
  });
  assert.equal(await feedback([web('https://b.example/{{id}}')], { mode: 'block', rules }), undefined);
});

test('digest failure leaves host-only checks available and never exposes a raw URL', async function(t) {
  t.mock.method(crypto.subtle, 'digest', () => Promise.reject(new Error('private')));

  const hosts = await destinations([first]);

  assert.deepEqual(hosts, [{ index: 1, host: 'a.example' }]);
  assert.match(check(hosts, { mode: 'allow', rules: [rule('url', 'https://a.example/path')] }), /cannot check/);
  assert.match(check(hosts, block), /rule 1/);
  assert.equal(check(hosts, allow), undefined);
});

test('local platform examples stay blocked whatever the organization lists', async function() {
  for (const host of ['localhost', '127.0.0.1', '10.0.0.1', '172.16.1.2', '192.168.1.1', '[::1]', 'api.fliplet.com', 'us.cdn.fliplet.com']) {
    assert.match(await feedback([web('https://' + host)], { mode: 'allow', rules: [{ kind: 'host', host }] }), /Fliplet blocks/);
  }

  assert.equal(await feedback([web('https://api.fliplet.com.example')], open), undefined);
});

test('preview intercepts changed webhooks synchronously, even allowed edits and deletions', function() {
  const original = [first, mail];
  const edit = (draft, policy) => shouldPreview(original, draft, policy, isDeepStrictEqual);

  assert.equal(edit([second], null), false);
  assert.equal(edit([first, mail], block), false);
  assert.equal(edit([first], block), false);
  assert.equal(edit([first, { ...mail, payload: {} }], block), false);
  assert.equal(edit([second], open), true);
  assert.equal(edit([second], allow), true);
  assert.equal(edit([], block), true);
  assert.equal(edit([web('https://a.example/another-path')], block), true);
});
