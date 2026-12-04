(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DataSourceLifecycle = factory();
  }
})(typeof window === 'undefined' ? this : window, function() {
  async function runInOrder(items, runItem, isCurrent) {
    var completed = 0;

    for (var index = 0; index < items.length && isCurrent(); index++) {
      var item = items[index];

      try {
        await runItem(item);
        completed++;
      } catch (error) {
        return { completed: completed, failure: { item: item, error: error } };
      }
    }

    return { completed: completed, failure: undefined };
  }

  function getRateLimitNotice(error, completed, now) {
    if (!error || error.status !== 429) {
      return '';
    }

    var body = error.responseJSON || {};
    var nextValidRequestDate = body.nextValidRequestDate || (body.error && body.error.nextValidRequestDate);
    var time = now === undefined ? Date.now() : now;
    var retrySeconds = Math.ceil((Date.parse(nextValidRequestDate) - time) / 1000);

    if (!Number.isFinite(retrySeconds) && typeof error.getResponseHeader === 'function') {
      retrySeconds = Number(error.getResponseHeader('Retry-After'));
    }

    var when = 'in a moment';

    if (retrySeconds > 0) {
      var amount = retrySeconds < 60 ? retrySeconds : Math.ceil(retrySeconds / 60);
      var unit = retrySeconds < 60 ? 'second' : 'minute';

      when = 'in about ' + amount + ' ' + unit + (amount === 1 ? '' : 's');
    }

    return completed + ' completed. Too many requests. Try the remaining data sources again ' + when + '.';
  }

  return { runInOrder: runInOrder, getRateLimitNotice: getRateLimitNotice };
});
