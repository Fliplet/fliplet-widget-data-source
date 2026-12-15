const test = require('node:test');
const assert = require('node:assert/strict');
const lifecycle = require('../js/data-source-lifecycle');

function deferred() {
  var resolve;
  var reject;
  var promise = new Promise(function(onResolve, onReject) {
    resolve = onResolve;
    reject = onReject;
  });

  return { promise: promise, resolve: resolve, reject: reject };
}

async function flush() {
  await new Promise(function(resolve) {
    setImmediate(resolve);
  });
}

test('waits for each request before starting the next one', async function() {
  var first = deferred();
  var second = deferred();
  var started = [];
  var batch = lifecycle.runInOrder([1, 2, 3], function(id) {
    started.push(id);

    if (id === 1) {
      return first.promise;
    }

    if (id === 2) {
      return second.promise;
    }
  }, function() { return true; });

  await flush();
  assert.deepEqual(started, [1]);
  first.resolve();
  await flush();
  assert.deepEqual(started, [1, 2]);
  second.resolve();
  assert.deepEqual(await batch, { completed: 3, failure: undefined });
  assert.deepEqual(started, [1, 2, 3]);
});

test('the first rejected request leaves every later item untouched', async function() {
  var first = deferred();
  var failure = new Error('failed first');
  var started = [];
  var batch = lifecycle.runInOrder([1, 2, 3], function(id) {
    started.push(id);

    return first.promise;
  }, function() { return true; });

  await flush();
  assert.deepEqual(started, [1]);
  first.reject(failure);
  assert.deepEqual(await batch, { completed: 0, failure: { item: 1, error: failure } });
  assert.deepEqual(started, [1]);
});

test('reports confirmed successes and stops after a later failure', async function() {
  var failure = new Error('failed second');
  var started = [];
  var result = await lifecycle.runInOrder([1, 2, 3], function(id) {
    started.push(id);

    if (id === 2) {
      throw failure;
    }
  }, function() { return true; });

  assert.deepEqual(result, { completed: 1, failure: { item: 2, error: failure } });
  assert.deepEqual(started, [1, 2]);
});

test('stops dispatch after leaving the manager even when the pending request succeeds', async function() {
  var inFlight = deferred();
  var started = [];
  var active = true;
  var batch = lifecycle.runInOrder([1, 2, 3], function(id) {
    started.push(id);

    return inFlight.promise;
  }, function() { return active; });

  await flush();
  assert.deepEqual(started, [1]);
  active = false;
  inFlight.resolve();
  assert.deepEqual(await batch, { completed: 1, failure: undefined });
  assert.deepEqual(started, [1]);
});

test('uses both existing rate-limit response shapes and the completed count', function() {
  var minute = '2026-12-04T12:01:00.000Z';
  var now = Date.parse('2026-12-04T12:00:00.000Z');

  assert.match(lifecycle.getRateLimitNotice({
    status: 429,
    responseJSON: { error: { nextValidRequestDate: minute } }
  }, 1, now), /1 completed.*in about 1 minute\./);
  assert.match(lifecycle.getRateLimitNotice({
    status: 429,
    responseJSON: { nextValidRequestDate: minute }
  }, 0, now), /0 completed.*in about 1 minute\./);
  assert.match(lifecycle.getRateLimitNotice({
    status: 429,
    getResponseHeader: function(header) { return header === 'Retry-After' ? '8' : null; }
  }, 2, now), /2 completed.*in about 8 seconds\./);
  assert.match(lifecycle.getRateLimitNotice({ status: 429 }, 0, now), /in a moment\./);
  assert.equal(lifecycle.getRateLimitNotice({ status: 403 }, 0, now), '');
});
