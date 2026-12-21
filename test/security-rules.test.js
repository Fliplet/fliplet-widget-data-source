// The security rules table, as interface.js drives it: show() when the table
// renders, put() when the rule dialog is confirmed.
var test = require('node:test');
var describe = test.describe;
var it = test.it;

var SecurityRules = require('../js/security-rules');
var expect = require('./expect');

var ALL_OPERATIONS = ['select', 'insert', 'update', 'delete'];

function loggedInRule() {
  return { type: ALL_OPERATIONS.slice(), allow: 'loggedIn' };
}

describe('SecurityRules with no stored rules', function() {
  it('shows one "All users" rule for every operation', function() {
    var shown = SecurityRules.show(null, null);

    expect(shown.rules).toEqual([{ type: ALL_OPERATIONS, allow: 'all' }]);
    expect(shown.finalRules).toBe(shown.rules);
  });

  it('edits that rule without throwing', function() {
    var shown = SecurityRules.show(null, null);
    var rule = loggedInRule();

    SecurityRules.put(shown.rules, shown.finalRules, rule, 0, false);

    expect(shown.rules).toEqual([rule]);
    expect(shown.finalRules[0]).toBe(rule);
  });

  it('keeps the edit when the table renders again', function() {
    var shown = SecurityRules.show(null, null);
    var rule = loggedInRule();

    SecurityRules.put(shown.rules, shown.finalRules, rule, 0, false);

    var again = SecurityRules.show(shown.rules, shown.finalRules);

    expect(again.rules).toBe(shown.rules);
    expect(again.rules[0]).toBe(rule);
  });

  it('shows "All users" again for the next data source after an unsaved edit', function() {
    var first = SecurityRules.show(null, null);

    first.rules[0].enabled = false;
    SecurityRules.put(first.rules, first.finalRules, loggedInRule(), 0, false);

    var next = SecurityRules.show(null, null);

    expect(next.rules).toEqual([{ type: ALL_OPERATIONS, allow: 'all' }]);
  });

  it('does not throw when the full list is missing', function() {
    var rules = SecurityRules.show(null, null).rules;
    var rule = loggedInRule();

    SecurityRules.put(rules, null, rule, 0, false);

    expect(rules[0]).toBe(rule);
  });
});

describe('SecurityRules with stored rules', function() {
  function storedRules() {
    return [
      { type: ['select'], allow: 'all', enabled: true },
      { type: ['insert', 'update', 'delete'], allow: 'loggedIn', enabled: true }
    ];
  }

  it('shows the stored rules', function() {
    var stored = storedRules();
    var shown = SecurityRules.show(stored, stored);

    expect(shown.rules).toBe(stored);
    expect(shown.finalRules).toBe(stored);
  });

  it('replaces only the edited rule', function() {
    var stored = storedRules();
    var shown = SecurityRules.show(stored, stored);
    var rule = loggedInRule();

    SecurityRules.put(shown.rules, shown.finalRules, rule, 0, false);

    expect(shown.rules).toHaveLength(2);
    expect(shown.rules[0]).toBe(rule);
    expect(shown.rules[1]).toEqual(storedRules()[1]);
  });

  it('keeps the full list in step when it is a separate list', function() {
    var rules = storedRules();
    var finalRules = storedRules();
    var rule = loggedInRule();

    SecurityRules.put(rules, finalRules, rule, 1, false);

    expect(rules[1]).toBe(rule);
    expect(finalRules[1]).toBe(rule);
  });

  it('adds a rule at the end', function() {
    var stored = storedRules();
    var rule = loggedInRule();

    SecurityRules.put(stored, stored, rule, undefined, true);

    expect(stored).toHaveLength(3);
    expect(stored[2]).toBe(rule);
  });

  it('adds a rule, not replaces one, after an edit was cancelled', function() {
    var stored = storedRules();
    var rule = loggedInRule();
    var cancelledEditIndex = 0;

    SecurityRules.put(stored, stored, rule, cancelledEditIndex, true);

    expect(stored).toHaveLength(3);
    expect(stored[0]).toEqual(storedRules()[0]);
    expect(stored[2]).toBe(rule);
  });
});
