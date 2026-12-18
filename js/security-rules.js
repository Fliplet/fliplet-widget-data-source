/**
 * The list of security rules the manager edits before they are saved.
 *
 * A data source with no stored rules (null) lets everyone read and write it.
 * The table shows that as one "All users" rule.
 */
var SecurityRules = (function() {
  var ALL_USERS = [
    { type: ['select', 'insert', 'update', 'delete'], allow: 'all' }
  ];

  /**
   * The rules to show for a data source. The "All users" rule is a new copy
   * each time, so an unsaved edit to it never shows up on another data source.
   * @param {?Array<Object>} rules - The rules shown so far, or the stored rules
   * @param {?Array<Object>} finalRules - Every rule of the data source
   * @returns {Object} { rules, finalRules }, never null
   */
  function show(rules, finalRules) {
    if (Array.isArray(rules)) {
      return { rules: rules, finalRules: Array.isArray(finalRules) ? finalRules : rules };
    }

    var allUsers = JSON.parse(JSON.stringify(ALL_USERS));

    return { rules: allUsers, finalRules: allUsers };
  }

  /**
   * Puts the rule from the rule dialog in the list: adds it, or replaces the
   * rule being edited. An edit that was cancelled leaves its index set, so an
   * added rule never uses the index.
   * @param {Array<Object>} rules - The rules shown in the table
   * @param {?Array<Object>} finalRules - Every rule of the data source
   * @param {Object} rule - The rule from the dialog
   * @param {Number|undefined} editIndex - Position of the last rule opened for editing
   * @param {Boolean} isAdding - Whether the dialog was opened to add a rule
   * @returns {undefined}
   */
  function put(rules, finalRules, rule, editIndex, isAdding) {
    if (isAdding || typeof editIndex !== 'number' || isNaN(editIndex)) {
      rules.push(rule);

      return;
    }

    rules[editIndex] = rule;

    if (Array.isArray(finalRules)) {
      finalRules[editIndex] = rule;
    }
  }

  return {
    show: show,
    put: put
  };
})();

// Support CommonJS for testing
if (typeof module !== 'undefined' && module.exports) {
  module.exports = SecurityRules;
}
