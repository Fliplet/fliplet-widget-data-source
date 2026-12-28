// Compare destinations locally. Only hashed paths cross the Studio frame boundary.
var HookDestinations = (function() {
  var scopes = { host: 'Exact host', wildcard: 'All subdomains', url: 'Exact URL', prefix: 'Path prefix' };

  function validRule(rule) {
    if (!rule || typeof rule.host !== 'string' || !/^[a-z0-9.-]+$/.test(rule.host)) {
      return false;
    }

    if (rule.kind === 'host' || rule.kind === 'wildcard') {
      return Object.keys(rule).length === 2;
    }

    return (rule.kind === 'url' || rule.kind === 'prefix') && Object.keys(rule).length === 3
      && typeof rule.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(rule.fingerprint);
  }

  function readPolicy(event, parent, referrer, widgetHost, organizationId) {
    var data = event.data;

    if (!data || data.type !== 'external-connections-policy' || event.source !== parent) {
      return;
    }

    var studio;

    try {
      studio = new URL(referrer);
    } catch (error) {
      return;
    }

    var local = /^https?:$/.test(studio.protocol) && /^(localhost|127\.0\.0\.1)$/.test(studio.hostname)
      && /^(localhost|127\.0\.0\.1)$|\.fliplet\.test$/.test(widgetHost);
    var hosted = studio.protocol === 'https:' && /^studio\.(?:[a-z0-9-]+\.)*fliplet\.(com|test)$/.test(studio.hostname);

    if ((!local && !hosted) || studio.origin !== event.origin
      || !Number.isSafeInteger(data.organizationId) || data.organizationId < 1
      || Number(organizationId) !== data.organizationId) {
      return;
    }

    var policy = data.policy;

    if (policy !== null && (!policy || !['open', 'allow', 'block'].includes(policy.mode)
      || !Array.isArray(policy.rules) || !policy.rules.every(validRule))) {
      return;
    }

    return { organizationId: data.organizationId, policy: policy };
  }

  async function fingerprint(value) {
    var bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));

    return Array.from(new Uint8Array(bytes), function(byte) {
      return byte.toString(16).padStart(2, '0');
    }).join('');
  }

  async function destination(hook, index) {
    var result = { index: index, host: null };
    var endpoint = hook.payload && hook.payload.endpoint;
    var parts = typeof endpoint === 'string' && endpoint.match(/^https?:\/\/([^/?#\\]+)([^?#]*)/i);

    if (!parts) {
      return result;
    }

    var url;

    try {
      url = new URL(endpoint);
    } catch (error) {
      return result;
    }

    var host = url.hostname.replace(/\.$/, '');

    if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/.test(host)) {
      return result;
    }

    result.host = host;

    // Check the unparsed path, before URL can silently collapse dot segments.
    var path = parts[2];

    if (url.username || url.password || /\/\/|\/\.{1,2}(?:\/|$)/.test(path) || !/^[/a-zA-Z0-9._~!$&'()+,;=:@-]*$/.test(path)) {
      return result;
    }

    url.hostname = host;

    try {
      var prefixes = [];

      // Include / and every complete segment. /orders alone does not match /orders/*.
      for (var i = 0; i < url.pathname.length; i++) {
        if (url.pathname[i] === '/') {
          prefixes.push(fingerprint(url.origin + url.pathname.slice(0, i + 1)));
        }
      }

      var exact = fingerprint(url.origin + url.pathname);
      var hashes = await Promise.all([exact, ...prefixes]);

      result.exact = hashes[0];
      result.prefixes = hashes.slice(1);
    } catch (error) {
      // A missing or unavailable Web Crypto API leaves only the hostname comparable.
    }

    return result;
  }

  function destinations(hooks) {
    var hosts = [];

    hooks.forEach(function(hook, index) {
      if (hook && hook.type === 'web') {
        hosts.push(destination(hook, index + 1));
      }
    });

    return Promise.all(hosts);
  }

  function platformBlocked(host) {
    return /(^|\.)(localhost|(api|cdn)\.fliplet\.com)$/.test(host)
      || /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(host) && /^\d+(\.\d+){3}$/.test(host)
      || /^\[(?:::1?\]|f[cd]|fe[89ab])/.test(host);
  }

  function match(item, rules) {
    var best;
    var unknownPath = false;

    rules.forEach(function(rule, index) {
      var rank;
      var depth = 0;

      if (rule.kind === 'wildcard' && item.host.endsWith('.' + rule.host)) {
        rank = 1;
        depth = rule.host.length;
      } else if (rule.host !== item.host || rule.kind === 'wildcard') {
        return;
      } else if (rule.kind === 'host') {
        rank = 2;
      } else if (!item.exact) {
        unknownPath = true;

        return;
      } else if (rule.kind === 'prefix' && item.prefixes.includes(rule.fingerprint)) {
        rank = 3;
        depth = item.prefixes.indexOf(rule.fingerprint);
      } else if (rule.kind === 'url' && item.exact === rule.fingerprint) {
        rank = 4;
      } else {
        return;
      }

      if (!best || rank > best.rank || (rank === best.rank && depth > best.depth)) {
        best = { rank: rank, depth: depth, number: index + 1, scope: scopes[rule.kind] };
      }
    });

    return { best: best, unknownPath: unknownPath };
  }

  function check(hosts, policy) {
    for (var item of hosts) {
      var label = 'Hook ' + item.index;
      var host = item.host;

      if (!host) {
        return label + ' needs a fixed HTTP or HTTPS hostname in payload.endpoint for this check.';
      }

      if (platformBlocked(host)) {
        return label + ' cannot send to ' + host + '. Fliplet blocks this destination for security reasons. Choose another host.';
      }

      if (policy.mode === 'open') {
        continue;
      }

      var result = match(item, policy.rules);

      if (!result.best && result.unknownPath) {
        return label + ' uses ' + host + ', but this preview cannot check its path against the organization’s URL rules.';
      }

      if (policy.mode === 'block' && result.best) {
        return label + ' cannot send to ' + host + ' under blocked destination rule ' + result.best.number + ' (' + result.best.scope + '). Choose another destination or contact an organization admin.';
      }

      if (policy.mode === 'allow' && !result.best) {
        return label + ' cannot send to ' + host + '. No approved rule matches this destination. Choose another destination or contact an organization admin.';
      }
    }
  }

  function webHooks(hooks) {
    return hooks.filter(function(hook) {
      return hook && hook.type === 'web';
    });
  }

  function shouldPreview(saved, draft, policy, isEqual) {
    return !!policy && !isEqual(webHooks(saved), webHooks(draft));
  }

  return { readPolicy, destinations, check, shouldPreview };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = HookDestinations;
}
