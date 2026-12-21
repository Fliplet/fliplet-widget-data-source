/* global EntryDiff, CommitNotice, SignOutEverywhere, setSignOutEverywhereDataSource, ProjectLinks, DataSourceLifecycle, SecurityRules */
var $initialSpinnerLoading = $('.spinner-holder');
var $contents = $('#contents');
var $sourceContents = $('#source-contents');
var $dataSources = $('#data-sources > tbody');
var $helpIcon = $('.help-icon');
var $trashedDataSources = $('#trash-sources > tbody');
var $usersContents = $('#users');
var $versionsContents = $('#versions-list');
var $versionContents = $('#version-preview');
var $accessRulesList = $('#access-rules-list');
var $settings = $('form[data-settings]');
var $noDataSources = $('.no-data-sources-found');
var $noResults = $('.no-results-found');
var $appsBtnFilter = $('button[data-apps]');
var $allowBtnFilter = $('button[data-allow]');
var $typeCheckbox = $('input[name="type"]');
var $activeDataSourceTable = $('#data-sources');
var $bulkSourceToolbar = $('[data-bulk-source-toolbar]');
var bulkSourceOperation = null;
var bulkSourceRevision = 0;
var $btnShowAllSource = $('[data-show-all-source]');
var preconfiguredRules = Fliplet.Registry.get('preconfigured-rules');
var currentDataSource;
var currentDataSourceId;
var currentDataSourceType;
// eslint-disable-next-line no-unused-vars
var currentDataSourceDefinition;

var currentDataSourceUpdatedAt;
var currentDataSourceRowsCount;
var currentDataSourceColumnsCount;
var currentDataSourceVersions;
var currentDataSourceRules;
var currentDataSourceRuleIndex;
var filteredDataSources;
var dataSources;
var trashedDataSources;
var allDataSources;
var table;
var isShowingAll = false;
var renderedDataSources = [];
var columns;
var dataSourcesToSearch = [];
var initialLoad = true;
var columnsListMode = 'include';
var entryMap = {
  original: {},
  entries: {}
};
var currentFinalRules;
var integrationTokenList = [];
var selectedTokenId;
var selectedTokenName;
var globalTimer;
var dataSourceIsLive = false;
var settingsLoadRevision = 0;
var accessRulesLoaded = false;
var locale = navigator.language.indexOf('en') === 0 ? navigator.language : 'en';

var DESCRIPTION_APP_UNKNOWN = 'Other...';

var getApps = Fliplet.Apps.get().then(function(apps) {
  return _.sortBy(apps, function(app) {
    return app.name.toLowerCase();
  });
});

var widgetId = parseInt(Fliplet.Widget.getDefaultId(), 10);
var widgetData = Fliplet.Widget.getData(widgetId) || {};
// Studio V3 opens the manager with appLabel 'project'; V2 and V3 both say "project" now
var isV3 = widgetData.appLabel === 'project';
var appLabel = 'project';
// Opened for one app: each data source can be added to it or taken off
var projectLinks = widgetData.context === 'app-overlay' && widgetData.appId
  ? ProjectLinks.create({ appId: widgetData.appId, request: Fliplet.API.request })
  : null;
var $projectToast;
var projectToastTimer;
var projectLinkRefreshTimer;
var projectLinkRefreshPending = false;
var projectLinkRefreshVersion = 0;

$('[data-app-source]').text('Show ' + appLabel + '\'s data sources');

var hooksEditor = CodeMirror.fromTextArea($('#hooks')[0], {
  lineNumbers: true,
  mode: 'javascript'
});

var definitionEditor = CodeMirror.fromTextArea($('#definition')[0], {
  lineNumbers: true,
  mode: 'javascript'
});

var customRuleEditor = CodeMirror.fromTextArea($('#custom-rule')[0], {
  lineNumbers: true,
  mode: 'javascript'
});

var emptyColumnNameRegex = /^Column\s\([0-9]+\)$/;

Fliplet.API.request({
  url: 'v1/apps/tokens'
}).then(function(response) {
  integrationTokenList = response.appTokens;
});

function fetchDataSourcesForList(includeCount) {
  return Fliplet.DataSources.get({
    roles: 'publisher,editor',
    ...(includeCount ? { includeCount: true } : {}),
    appId: isShowingAll ? undefined : widgetData.appId,
    includeInUse: !isShowingAll && !!widgetData.appId,
    attributes: 'id,name,bundle,createdAt,updatedAt,appId,apps',
    type: null,
    excludeTypes: 'bookmarks,likes,comments,menu,conversation'
  }, {
    cache: false
  });
}

function fetchTrashedSourcesForList(includeCount) {
  var data = includeCount ? { includeCount: true } : {};

  if (widgetData.context === 'app-overlay' && !$btnShowAllSource.hasClass('hidden')) {
    data.appId = widgetData.appId;
  }

  return Fliplet.API.request({ url: 'v1/data-sources/deleted/', method: 'GET', data: data }).then(function(response) {
    return response.dataSources;
  });
}

// Fetch all data sources
function getDataSources(shouldApplyBackgroundRefresh) {
  if (!shouldApplyBackgroundRefresh) {
    projectLinkRefreshVersion++;
    $initialSpinnerLoading.addClass('animated');
    $contents.addClass('hidden');
    $noResults.removeClass('show');
    $noDataSources.removeClass('show');
    $sourceContents.addClass('hidden');
    $('.search').val(''); // Reset search
    $('#search-field').val(''); // Reset filter
    $('#data-sources').show();
    $('#trash-sources').hide();
    clearBulkSourceSelection();
  }

  return Promise.all([
    fetchDataSourcesForList(true),
    // Without the app's list the add and remove actions are left out, the rest still works
    projectLinks ? projectLinks.load().catch(function() {}) : null
  ])
    .then(function(results) {
      if (shouldApplyBackgroundRefresh && !shouldApplyBackgroundRefresh()) {
        return;
      }

      var selected = shouldApplyBackgroundRefresh
        ? new Set($dataSources.find('[data-bulk-source-select]:checked').map(function() {
          return $(this).closest('.data-source').data('id');
        }).get())
        : null;
      var userDataSources = results[0];

      $noResults.removeClass('show');
      $noDataSources.removeClass('show');
      allDataSources = userDataSources;

      if ((widgetData.context === 'app-overlay' || widgetData.appId) && !isShowingAll) {
        // Changes UI text
        isShowingAll = false;

        $btnShowAllSource.removeClass('hidden');
        $('[data-app-source]').addClass('hidden');
        $('[data-back]').text('See all my project\'s data sources');
        $helpIcon.addClass('hidden');

        // Filters data sources
        var filteredDataSources = [];

        userDataSources.forEach(function(dataSource, index) {
          var matchedApp = _.find(dataSource.apps, function(app) {
            return dataSource.appId === widgetData.appId || app.id === widgetData.appId;
          });

          if (dataSource.appId === widgetData.appId && !dataSource.apps.length) {
            matchedApp = true;
          }

          if (matchedApp) {
            filteredDataSources.push(userDataSources[index]);
          }
        });
        dataSourcesToSearch = filteredDataSources;
        dataSources = filteredDataSources;
      } else {
        dataSourcesToSearch = userDataSources;
        dataSources = userDataSources;
      }

      if (!dataSources.length) {
        $noResults.addClass('show');
      }

      // Order data sources by updatedAt
      var orderedDataSources = sortDataSources('updatedAt', 'desc', dataSources);

      // Start rendering process
      renderDataSources(orderedDataSources);
      toggleSortedIcon($activeDataSourceTable.find('thead .sorted'));

      if (shouldApplyBackgroundRefresh) {
        if ($('.search').val()) {
          $('.search').trigger('input');
        }

        $dataSources.find('[data-bulk-source-select]').prop('checked', function() {
          return selected.has($(this).closest('.data-source').data('id'));
        });
        updateBulkSourceControls();
      }
    })
    .catch(function(error) {
      if (shouldApplyBackgroundRefresh && !shouldApplyBackgroundRefresh()) {
        return;
      }

      renderError({
        message: 'Error loading data sources',
        error: error
      });

      if (typeof Raven === 'undefined') {
        return;
      }

      if (!(error instanceof Error)) {
        Raven.captureMessage('Error loading data sources', { extra: { error: error } });

        return;
      }

      Raven.captureException(error);
    });
}

function renderDataSources(dataSources) {
  var html = [];

  renderedDataSources = dataSources;

  dataSources.forEach(function(dataSource) {
    html.push(getDataSourceRender(dataSource));
  });

  $dataSources.html(html.join(''));
  sortRenderedEntryCounts($dataSources);
  decorateDataSourceRows();
  updateBulkSourceControls();
  $initialSpinnerLoading.removeClass('animated');
  $contents.removeClass('hidden');
  $('#trash-sources').hide();
}

function setColumnSort($header, defaultOrder) {
  var order = $header.hasClass('sorted')
    ? ($header.hasClass('asc') ? 'desc' : 'asc')
    : defaultOrder;

  $header.removeClass('asc desc').addClass(order);
  toggleSortedIcon($header);

  return order;
}

function sortColumn($header, column, data, defaultOrder) {
  return sortDataSources(column, setColumnSort($header, defaultOrder), data);
}

function sortRenderedEntryCounts($body) {
  var $header = $body.closest('table').find('[data-order-entries].sorted');

  if (!$header.length) {
    return;
  }

  var rows = $body.children('[data-entries-count]').get();
  var order = $header.hasClass('asc') ? 'asc' : 'desc';
  var sorted = _.orderBy(rows, [
    function(row) {
      return row.dataset.entriesCount === '';
    },
    function(row) {
      return Number(row.dataset.entriesCount);
    }
  ], ['asc', order]);

  // Move the visible rows so the current filter and checked items are kept.
  $body.append(sorted);
}

function renderTrashedDataSources(trashedDataSources) {
  var html = trashedDataSources.map(function(trashSource) {
    return getTrashSourceRender(trashSource);
  });

  $trashedDataSources.html(html.join(''));
  sortRenderedEntryCounts($trashedDataSources);
  updateBulkSourceControls();
  $initialSpinnerLoading.removeClass('animated');
  $contents.removeClass('hidden');
}

function renderError(options) {
  if (options === 'string') {
    options = {
      message: options
    };
  }

  options = options || {};
  options.message = options.message || 'Unexpected error';

  var parsedError = Fliplet.parseError(options.error);

  if (!parsedError) {
    Fliplet.Modal.alert({
      message: options.message
    });

    return;
  }

  Fliplet.Modal.confirm({
    message: options.message,
    buttons: {
      cancel: {
        label: 'Details'
      },
      confirm: {
        label: 'OK'
      }
    }
  }).then(function(dismiss) {
    if (dismiss) {
      return;
    }

    Fliplet.Modal.alert({
      message: parsedError
    });
  });
}

/**
 * Show "Sign out everywhere" for a data source the app uses but does not own,
 * once the apps that use it are known (DEV-2625 FUNC-007).
 * @param {Object} dataSource - Data source as getById returned it
 * @returns {Promise} Never rejects
 */
function checkSignOutEverywhereAppUse(dataSource) {
  return SignOutEverywhere.findAppsUsing({
    Fliplet: Fliplet,
    appId: widgetData.appId,
    dataSource: dataSource,
    listed: allDataSources
  }).then(function(apps) {
    // Another data source may have been opened meanwhile
    if (!apps || String(currentDataSourceId) !== String(dataSource.id)) {
      return;
    }

    setSignOutEverywhereDataSource(_.assign({}, dataSource, { apps: apps }));
  });
}

function fetchCurrentDataSourceDetails() {
  var dataSourceId = currentDataSourceId;
  var revision = ++settingsLoadRevision;
  var $saveSettings = $('[save-settings]');

  // Save writes the whole form to currentDataSourceId, so a response that lands
  // after the user opened another data source must not fill the form
  function isStale() {
    return revision !== settingsLoadRevision || dataSourceId !== currentDataSourceId;
  }

  $saveSettings.prop('disabled', true);
  hideSettingsMessage();

  // Rules are saved to currentDataSourceId too, so drop the previous source's
  // until this source's rules arrive
  accessRulesLoaded = false;
  currentDataSourceRules = null;
  currentFinalRules = null;
  selectedTokenId = '';
  filteredDataSources = [];
  $('#specific-token-filter').addClass('hidden');
  $('#save-rules').addClass('hidden disabled');

  definitionEditor.setValue('');
  hooksEditor.setValue('');
  $('#reviewer-accounts').val('');
  // The reviewer code belongs to one data source, so never carry it over
  $('#backdoor').text('');
  $('.show-backdoor').removeClass('hidden');
  $('.show-backdoor a').removeClass('disabled').text('Show code');
  $('.hide-backdoor, .backdoor-code').removeClass('show');

  return Fliplet.DataSources.getById(dataSourceId, { cache: false }).then(function(dataSource) {
    if (isStale()) {
      return;
    }

    $settings.find('#id').html(dataSource.id);
    $settings.find('[name="name"]').val(dataSource.name);

    $('#bundle-online').prop('checked', dataSource.bundle === false);

    currentDataSourceType = dataSource.type;
    currentDataSourceRules = dataSource.accessRules;
    currentFinalRules = dataSource.accessRules;
    currentDataSourceDefinition = dataSource.definition || {};
    setSignOutEverywhereDataSource(dataSource);
    checkSignOutEverywhereAppUse(dataSource);

    if (dataSource.apps && dataSource.apps.length > 0) {
      dataSourceIsLive = _.some(dataSource.apps, function(app) {
        return app.productionAppId;
      });
    }

    if (dataSource.definition) {
      definitionEditor.setValue(JSON.stringify(dataSource.definition, null, 2));
    }

    if (dataSource.hooks) {
      hooksEditor.setValue(JSON.stringify(dataSource.hooks, null, 2));
    }

    var reviewerAccounts = _.get(dataSource, 'definition.reviewerAccounts');

    $('#reviewer-accounts').val(Array.isArray(reviewerAccounts) ? reviewerAccounts.join('\n') : '');
    $saveSettings.prop('disabled', false);

    accessRulesLoaded = true;
    $('#save-rules').removeClass('disabled');

    // The rules tab may have been opened while loading
    if ($('#access-rules').hasClass('active')) {
      $('#show-access-rules').click();
    }
  }, function(error) {
    if (!isStale()) {
      $saveSettings.prop('disabled', false);
    }

    return Promise.reject(error);
  });
}

function showSettingsMessage(html) {
  $('[data-settings-message]').html(html).removeClass('hidden');
}

function hideSettingsMessage() {
  $('[data-settings-message]').addClass('hidden').html('');
}

function fetchCurrentDataSourceUsers() {
  return Fliplet.DataSources.connect(currentDataSourceId).then(function(source) {
    source.getUsers().then(function(users) {
      var tpl = Fliplet.Widget.Templates['templates.users'];
      var html = tpl({
        users: users
      });

      $usersContents.html(html);
    });
  });
}

/**
 * Cache a list of entries as original entries for comparison when committing changes
 * @param {Array} entries - Entries to be cached as original entries
 * @param {Object} [clientIdMap] - Optional map of client IDs to new entry IDs to map add the missing entry IDs. This mutates the entries provided.
 * @param {Object} [orders] - Optional orders the data source settled on, keyed by entry id and by clientId for rows that did not have one. Pass it after a commit: the entries come from getData(), which carries no order.
 * @returns {undefined}
 */
function cacheOriginalEntries(entries, clientIdMap, orders) {
  entryMap.original = {};

  _.forEach(entries, function(entry) {
    var clientId = entry.clientId;

    if (!entry.id && typeof clientIdMap === 'object') {
      entry.id = clientIdMap[entry.clientId];
    }

    // `order` is the value the server stores, not a visual index. It is only used
    // when the user reorders, to work out which rows genuinely need renumbering.
    //
    // After a commit the caller passes `orders`, because the rows come from
    // getData(), which deliberately carries no order. Caching them as they are
    // would leave every untouched row order-less until the reload re-caches, and
    // a save made in that window predicts a mirrored sequence (PS-1781, #281).
    var order = entry.order;

    if (orders) {
      order = _.has(orders, entry.id) ? orders[entry.id] : orders[clientId];
    }

    entryMap.original[entry.id] = {
      id: entry.id,
      data: entry.data,
      order: order
    };
  });
}

/**
 * Clear the global timer and hides #alert-live-data
 * @returns {void}
 */
function clearLiveDataTimer() {
  clearTimeout(globalTimer);
  $('#alert-live-data').addClass('hidden');
}

/**
 * Tracks a global timer and renders the message in State A to display warning message
 * @returns {void}
 */
function startLiveDataTimer() {
  $('#alert-live-data').removeClass('hidden');
  $('#alert-live-data').html('Modifying data while live users are accessing the app may overwrite data. We recommend using admin screens within the app to modify data safely. \<a target="_blank" href="https://help.fliplet.com">Learn more\</a>');

  globalTimer = setTimeout(function() {
    $('#alert-live-data').html('Some of the data may have been changed by users of the app or other Studio users. Modifying data while live users are accessing the app may overwrite data. We recommend using admin screens within the app to modify data safely. \<a href="#" data-source-reload>Reload\</a> to see the latest version. \<a target="_blank" href="https://help.fliplet.com">Learn more\</a>');

    Fliplet.Studio.emit('track-event', {
      category: 'dsm_reload_warning',
      action: 'show'
    });
  }, 300000);
}

function fetchCurrentDataSourceEntries(entries) {
  return Fliplet.DataSources.connect(currentDataSourceId).then(function(source) {
    clearLiveDataTimer();

    currentDataSource = source;

    return Fliplet.DataSources.getById(currentDataSourceId, { cache: false }).then(function(dataSource) {
      var sourceName = dataSource.name;

      currentDataSourceUpdatedAt = TD(new Date(), { format: 'lll', locale: locale });

      $sourceContents.find('.editing-data-source-name').text(sourceName);

      columns = dataSource.columns || [];

      if (entries) {
        return Promise.resolve(entries);
      }

      // Deliberately no explicit sort: the manager must read a data source the
      // same way the rest of the platform does. Asking for id ASC here made rows
      // with a null or shared order appear in one sequence in the manager and
      // the reverse of it in apps, with nothing written down to reconcile them.
      return source.find({}).catch(function() {
        return Promise.reject('Access denied. Please review your security settings if you want to access this data source.');
      });
    });
  }).then(function(rows) {
    if (dataSourceIsLive) {
      startLiveDataTimer();
    }

    // Cache entries in a new thread
    setTimeout(function() {
      cacheOriginalEntries(rows);
    }, 0);

    $('#show-versions').show();

    if ((!rows || !rows.length) && (!columns || !columns.length)) {
      rows = [{
        data: {
          'Column 1': 'demo data',
          'Column 2': 'demo data'
        }
      }, {
        data: {
          'Column 1': 'demo data',
          'Column 2': 'demo data'
        }
      }];
      columns = ['Column 1', 'Column 2'];
    } else {
      var flattenedColumns = {};

      rows.map(function(row) {
        return row.data;
      }).forEach(function(dataItem) {
        Object.assign(flattenedColumns, dataItem);
      });

      var computedColumns = _.keys(flattenedColumns);

      if (computedColumns.length !== columns.length) {
        // TODO: Add tracking to verify how often this happens and why
        // Missing column found
      }

      columns = _.uniq(_.concat(columns, computedColumns));
    }

    currentDataSourceRowsCount = rows.length;
    currentDataSourceColumnsCount = columns.length;

    // On initial load, create an empty spreadsheet as this speeds up subsequent loads
    if (initialLoad) {
      if (table) {
        table.destroy();
      }

      table = spreadsheet({ columns: columns, rows: [], initialLoad: true });

      setTimeout(function() {
        table.destroy();
        initialLoad = false;

        table = spreadsheet({ columns: columns, rows: rows });
        $('.table-entries').css('visibility', 'visible');

        $('#versions').removeClass('hidden');
      }, 0);
    } else {
      if (table) {
        table.destroy();
      }

      table = spreadsheet({ columns: columns, rows: rows });
      $('.table-entries').css('visibility', 'visible');

      $('#versions').removeClass('hidden');
    }
  })
    .catch(function onFetchError(error) {
      var message = error;

      if (error instanceof Error) {
        message = 'Error loading data source.';

        if (typeof Raven !== 'undefined') {
          Raven.captureException(error, { extra: { dataSourceId: currentDataSourceId } });
        }
      } else if (typeof Raven !== 'undefined') {
        Raven.captureMessage('Error accessing data source', { extra: { dataSourceId: currentDataSourceId, error: error } });
      }

      $('.entries-message').html('<br>' + message);
    });
}

function previewVersion(version) {
  $('#versions-details').addClass('hidden');

  // Read entries in the version
  Fliplet.API.request('v1/data-sources/' + currentDataSourceId + '/versions/' + version.id + '/data').then(function(result) {
    var entries = result.entries.map(function(entry) {
      return version.data.columns.map(function(column) {
        return entry.data[column];
      });
    });

    var tpl = Fliplet.Widget.Templates['templates.version'];
    var html = tpl({
      version: version,
      columns: version.data.columns,
      entries: entries
    });

    $versionContents.html(html).removeClass('hidden');
  }).catch(console.error);
}

function getVersionActionDescription(version) {
  if (!version.user) {
    // This can happen if the user is hard deleted from DB
    version.user = { fullName: 'a deleted user' };
  }

  switch (version.data.action) {
    case 'commit':
      return 'Changes made by ' + version.user.fullName;
    case 'pre-restore':
      return 'Version restored by ' + version.user.fullName;
    case 'current':
      return 'This is the current version of the data source, last updated by ' + version.user.fullName;
    case 'snapshot':
      return 'Automatic snapshot taken by the system';
    default:
      return version.data.action || 'Description not available';
  }
}

function fetchCurrentDataSourceVersions() {
  $versionContents.html('Please wait while versions are loaded...');

  Fliplet.API.request('v1/data-sources/' + currentDataSourceId + '/versions')
    .then(function(result) {
      currentDataSourceVersions = result.versions;

      var versions = currentDataSourceVersions.map(function(version) {
        version.createdAt = TD(version.createdAt, { format: 'lll', locale: locale });
        version.action = getVersionActionDescription(version);
        version.entriesCount = _.get(version, 'data.entries.count', 'Unknown');
        version.hasEntries = version.entriesCount > 0;
        version.columnsCount = version.data.columns && version.data.columns.length || 'Not defined';

        return version;
      });

      var tpl = Fliplet.Widget.Templates['templates.versions'];
      var html = tpl({
        action: versions.length ? getVersionActionDescription({
          data: { action: 'current' },
          user: versions[0].user
        }) : 'No versions for this data source',
        updatedAt: currentDataSourceUpdatedAt,
        entriesCount: currentDataSourceRowsCount,
        columnsCount: currentDataSourceColumnsCount,
        versions: versions
      });

      $versionsContents.html(html);
      $('#versions-details').removeClass('hidden');
    }).catch(function(err) {
      console.error(err);

      Fliplet.Modal.alert({
        title: 'Error reading the list of versions for this data source',
        message: Fliplet.parseError(err)
      });

      $('#show-entries').click();
    });
}

Fliplet.Widget.onSaveRequest(function() {
  saveCurrentData().catch(function(error) {
    // Let the grid know the save is over, then fail as before
    if (table) {
      table.onSaveError();
    }

    throw error;
  }).then(Fliplet.Widget.complete);
});

/**
 * Remove null values of the row that we do not save padding columns
 * @param {Array} columns - Columns to be assessed
 * @returns {Array} Columns to be saved
 */
function trimColumns(columns) {
  return _.filter(columns, function(column) {
    return column !== null;
  });
}

function toggleSortedIcon($header) {
  $header.closest('thead').find('th.sorted').removeClass('sorted').removeAttr('aria-sort');
  $header.addClass('sorted').attr('aria-sort', $header.hasClass('asc') ? 'ascending' : 'descending');
}

function getEmptyColumns(columns, entries) {
  var emptyColumns = _.filter(columns, function(column) {
    return emptyColumnNameRegex.test(column);
  });

  if (!emptyColumns.length) {
    return [];
  }

  _.forEach(entries, function(entry) {
    // Stop iteration through entries if all empty columns have values (removed from array)
    if (!emptyColumns.length) {
      return false;
    }

    var column;

    for (var i = emptyColumns.length - 1; i >= 0; i--) {
      column = emptyColumns[i];

      if ([null, undefined, ''].indexOf(entry.data[column]) !== -1) {
        continue;
      }

      var notEmptyColumnIndex = emptyColumns.indexOf(column);

      if (notEmptyColumnIndex !== -1) {
        emptyColumns.splice(notEmptyColumnIndex, 1);
      }
    }
  });

  return emptyColumns;
}

function removeEmptyColumnsInEntries(entries, emptyColumns) {
  return entries.map(function(entry) {
    entry.data = _.omitBy(entry.data, function(value, key) {
      return emptyColumns.includes(key);
    });

    return entry;
  });
}

/**
 * Computes payload for the commit API by comparing a list of entries against the cached original entries
 * @param {Array} entries - Latest entries to be committed
 * @returns {Object} List of new/updated entries and deleted IDs
 */
/**
 * Build the list of new/updated entries and deleted IDs for a commit.
 * The comparison itself lives in js/entry-diff.js so it can be unit tested.
 * @param {Array} entries - List of entries from the table, in visual order
 * @returns {Object} List of new/updated entries and deleted IDs
 */
function getCommitPayload(entries) {
  return EntryDiff.computeCommitPayload(entries, entryMap.original, {
    // Position is only worth writing when the user dragged a row during this save
    rowsMoved: !!(table && typeof table.hasRowsMoved === 'function' && table.hasRowsMoved()),
    // ...and only when the grid is showing the stored sequence. Under a column
    // sort the visible order is not an arrangement anyone asked to persist.
    viewMatchesStoredOrder: !(table && typeof table.isColumnSorted === 'function' && table.isColumnSorted()),
    isEqual: _.isEqual,
    guid: Fliplet.guid
  });
}

function saveCurrentData() {
  var columns;

  table.onSave();
  fetchCurrentDataSourceEntries();

  var entries = table.getData({
    parseJSON: true,
    removeEmptyRows: true
  });

  // If we don't have data we might also have no columns
  // Check if all columns are empty and clear them on the data source
  // This way next load will load demo data
  if (!entries.length) {
    columns = table.getColumns({ raw: true });

    if (_.some(columns)) {
      columns = table.getColumns();
    } else {
      columns = [];
    }
  } else {
    columns = trimColumns(table.getColumns());
  }

  // Get the empty columns from assessing all entries
  var emptyColumns = getEmptyColumns(columns, entries);

  // Remove empty columns from the table
  _.forEach(emptyColumns, function(column) {
    var columnIndex = columns.indexOf(column);

    if (columnIndex !== -1) {
      hot.alter('remove_col', columnIndex, 1, 'removeEmptyColumn');
      columns.splice(columnIndex, 1);
    }
  });

  // Remove empty columns in entries
  if (entries.length && emptyColumns.length) {
    entries = removeEmptyColumnsInEntries(entries, emptyColumns);
  }

  var widths = trimColumns(table.getColWidths());

  var widthsDataSourceId = currentDataSourceId;

  // Update column sizes in background. The definition is written whole, so read
  // it fresh and change only the widths, never writing back a stale copy.
  Fliplet.DataSources.getById(widthsDataSourceId, { cache: false, attributes: 'definition' }).then(function(dataSource) {
    var definition = dataSource.definition || {};

    definition.columnsWidths = widths;

    return Fliplet.DataSources.update(widthsDataSourceId, { definition: definition });
  }).catch(console.error);

  currentDataSourceUpdatedAt = TD(new Date(), { format: 'lll', locale: locale });

  var payload = getCommitPayload(entries);
  var commitData = {
    entries: payload.entries,
    delete: payload.delete,
    columns: columns,
    returnEntries: false
  };

  // Only when the stored orders cannot seat the rows this save is placing. The
  // API renumbers every live entry over its own read order before applying the
  // payload, which is what lets the payload be the rows the user touched rather
  // than the whole data source (PS-1781).
  if (payload.normalizeOrder) {
    commitData.normalizeOrder = payload.normalizeOrder;
  }

  return currentDataSource.commit(commitData).then(function(response) {
    var clientIds = [];
    var ids = [];

    // Generate an object mapping client IDs to new entry IDs
    _.forEach(response.clientIds, function(entry) {
      clientIds.push(entry.clientId);
      ids.push(entry.id);
    });

    var clientIdMap = _.zipObject(clientIds, ids);

    cacheOriginalEntries(entries, clientIdMap, payload.orders);
    table.setData({ columns: columns, rows: entries });

    // After the reload, not before: loading the entries clears this element,
    // so a notice written any earlier is wiped by the refresh that proves it.
    return fetchCurrentDataSourceEntries().then(function(result) {
      var notice = CommitNotice.forDeclined(payload.declined);

      if (notice && table && typeof table.showNotice === 'function') {
        table.showNotice(notice);
      }

      // Hand back what the reload resolved with - onSaveRequest passes it
      // straight to Fliplet.Widget.complete
      return result;
    });
  });
}

// Append a data source to the DOM
function getDataSourceRender(data) {
  var tpl = Fliplet.Widget.Templates['templates.dataSource'];
  var html = '';

  if (Array.isArray(data.apps)) {
    data.apps = _.uniqBy(data.apps, function(app) {
      return app.id;
    });
  }

  html = tpl(data);

  return html;
}

function getTrashSourceRender(data) {
  var tpl = Fliplet.Widget.Templates['templates.trashSource'];
  var html = '';

  html = tpl(data);

  return html;
}

function windowResized() {
  $('.tab-pane').height($('body').outerHeight() - $('.tab-content').offset().top);
  $('.table-entries').height($('.tab-content').height());
}

function browseDataSource(id) {
  currentDataSourceId = id;
  // Until its details load, nothing is known about this data source
  setSignOutEverywhereDataSource(null);
  $contents.addClass('hidden');
  $('.settings-btns').removeClass('active');

  // Hide nav tabs and tooltip bar
  var tab = $sourceContents.find('ul.nav.nav-tabs li');

  tab.each(function(index) {
    if (!tab[index].classList[0]) {
      $(tab[index]).hide();
    }
  });

  $versionContents.html('');
  $sourceContents.find('#toolbar').hide();
  $initialSpinnerLoading.addClass('animated');
  $sourceContents.removeClass('hidden');

  // Input file temporarily disabled
  // $contents.append('<form>Import data: <input type="file" /></form><hr /><div id="entries"></div>');

  return Promise.all([
    fetchCurrentDataSourceEntries(),
    fetchCurrentDataSourceDetails()
  ]).then(function() {
    windowResized();

    if (widgetData.context === 'overlay') {
      Fliplet.DataSources.get({
        attributes: 'id,name,bundle,createdAt,updatedAt,appId,apps',
        roles: 'publisher,editor',
        type: null,
        excludeTypes: 'bookmarks,likes,comments,menu,conversation'
      }, {
        cache: false
      })
        .then(function(updatedDataSources) {
          var html = [];

          dataSources = updatedDataSources;
          dataSources.forEach(function(dataSource) {
            html.push(getDataSourceRender(dataSource));
          });
          $dataSources.html(html.join(''));

          // Show security rules
          if (widgetData.view === 'access-rules') {
            $('#show-access-rules').click();
            addSecurityRule();
          }
        });
    }
  })
    .catch(function() {
    // Something went wrong
    // EG: User try to edit an already deleted data source
    // TODO: Show some error message
      getDataSources();
    });
}

function createDataSource(createOptions, options) {
  createOptions = createOptions || {};
  options = options || {};

  return Fliplet.Modal.prompt({
    title: 'Enter the name of your new Data Source',
    value: _.get(options, 'name', ''),
    maxlength: 255
  }).then(function(result) {
    if (result === null) {
      return;
    }

    var dataSourceName = result.replace(/<.+>/g, '').trim();

    if (!dataSourceName) {
      return Fliplet.Modal.alert({
        message: 'You must enter a data source name'
      }).then(function() {
        return createDataSource(createOptions, options);
      });
    }

    $('[data-show-source]').addClass('active-source');
    $('[data-show-trash-source]').removeClass('active-source');

    // Simulate going back to the "all datasources" list
    if (createOptions.version) {
      $('#show-entries').click();

      try {
        table.destroy();
      } catch (e) {
        // Fail silently
      }

      $('[data-order-date]').removeClass('asc').addClass('desc');
    }

    // Get current organization in Studio via session
    Fliplet.User.getCachedSession().then(function(session) {
      if (widgetData.appId) {
        _.extend(createOptions, {
          appId: widgetData.appId,
          name: dataSourceName
        });
      } else {
        _.extend(createOptions, {
          organizationId: session && session.organizationId,
          name: dataSourceName
        });
      }

      return Fliplet.DataSources.create(createOptions);
    }).then(function(createdDataSource) {
      if (createOptions.version) {
        Fliplet.Modal.alert({
          title: 'Version copied successfully',
          message: 'The version has been restored to your newly created data source.'
        });
      }

      dataSources.push(createdDataSource);
      $dataSources.append(getDataSourceRender(createdDataSource));

      return browseDataSource(createdDataSource.id);
    })
      .catch(function(error) {
        if (Fliplet.Error.isHandled(error)) {
          return;
        }

        Fliplet.Modal.alert({
          message: Fliplet.parseError(error)
        })
          .then(function() {
            return createDataSource(createOptions, options);
          });
      });
  });
}

function activateFind() {
  // Returns TRUE if an action is carried out

  // Data sources list view
  if (!$contents.hasClass('hidden')) {
    $('.search').focus();

    return true;
  }

  // Data source view
  switch ($sourceContents.find('.tab-pane.active').attr('id')) {
    case 'entries':
      hot.deselectCell();
      searchField.focus();

      return true;
    default:
      return false;
  }
}

var bulkSourceActions = {
  trash: { label: 'Move to trash', progress: 'Moving to trash…', errorTitle: 'Could not move to trash' },
  restore: { label: 'Restore', progress: 'Restoring…', errorTitle: 'Restore failed' },
  delete: { label: 'Delete forever', progress: 'Deleting…', errorTitle: 'Deletion failed' }
};

function runSourceLifecycleAction(action, id) {
  if (action === 'trash') {
    return Fliplet.DataSources.delete(id);
  }

  return Fliplet.API.request(action === 'restore' ? {
    url: 'v1/data-sources/' + id + '/restore',
    method: 'POST'
  } : {
    url: 'v1/data-sources/deleted/' + id,
    method: 'DELETE'
  });
}

function removeSourceFromList(id, isTrash) {
  function removeSource(sources) {
    return (sources || []).filter(function(source) {
      return source.id !== id;
    });
  }

  var $list = isTrash ? $trashedDataSources : $dataSources;

  $list.find('.data-source[data-id="' + id + '"]').remove();
  dataSourcesToSearch = removeSource(dataSourcesToSearch);

  if (isTrash) {
    trashedDataSources = removeSource(trashedDataSources);
  } else {
    dataSources = removeSource(dataSources);
    allDataSources = removeSource(allDataSources);
    renderedDataSources = removeSource(renderedDataSources);
  }

  if (!$list.children().length) {
    if ($('.search').val()) {
      $noResults.addClass('show');
    } else {
      $noDataSources.removeClass('hidden').addClass('show');
    }
  }

  updateBulkSourceControls();
}

function updateBulkSourceControls() {
  var isTrash = $('[data-show-trash-source]').hasClass('active-source');
  var $table = isTrash ? $('#trash-sources') : $('#data-sources');
  var $rows = $table.find('[data-bulk-source-select]');
  var $checked = $rows.filter(':checked');
  var busy = !!bulkSourceOperation;

  $table.find('[data-bulk-source-all]').prop({
    checked: !!$rows.length && $checked.length === $rows.length,
    indeterminate: $checked.length > 0 && $checked.length < $rows.length,
    disabled: busy || !$rows.length
  });
  $rows.prop('disabled', busy);
  $bulkSourceToolbar.toggleClass('hidden', !$checked.length && !busy);
  $bulkSourceToolbar.find('[data-bulk-source-status]').text(
    busy ? bulkSourceActions[bulkSourceOperation].progress : $checked.length + ' selected'
  );
  $bulkSourceToolbar.find('[data-bulk-source-action="trash"]').toggleClass('hidden', isTrash);
  $bulkSourceToolbar.find('[data-bulk-source-action="restore"], [data-bulk-source-action="delete"]')
    .toggleClass('hidden', !isTrash);
  $bulkSourceToolbar.find('button').prop('disabled', busy);
  $('#contents').find('.search, [data-show-source], [data-show-trash-source], [data-show-all-source], [data-app-source], [data-create-source], .data-source-edit button').prop('disabled', busy);
}

function clearBulkSourceSelection() {
  $('#contents').find('[data-bulk-source-select]').prop('checked', false);
  updateBulkSourceControls();
}

function confirmDeleteDataSource(name) {
  return Fliplet.Modal.prompt({
    title: '<p>Delete data source</p><br/><span>Enter the data source name <code>' + _.escape(name) + '</code> to confirm.</span>',
    value: null,
    maxlength: 255,
    buttons: {
      confirm: {
        label: 'Delete data source',
        className: 'btn-danger'
      },
      cancel: {
        label: 'Cancel',
        className: 'btn-default'
      }
    }
  }).then(function(result) {
    if (result === null) {
      return false;
    }

    if (result === name.toString()) {
      return true;
    }

    return Fliplet.Modal.alert({
      title: 'Deletion failed',
      message: 'Data source name is incorrect'
    }).then(function() {
      return confirmDeleteDataSource(name);
    });
  });
}

function confirmBulkSourceAction(action, selected) {
  if (action === 'delete' && selected.length === 1) {
    return confirmDeleteDataSource(selected[0].name);
  }

  var countLabel = selected.length === 1 ? '1 data source' : selected.length + ' data sources';
  var settings = bulkSourceActions[action];
  var title = action === 'trash' ? 'Move ' + countLabel + ' to trash?' : settings.label + ' ' + countLabel + '?';
  var message = {
    trash: 'Projects that use these data sources may stop working until they are restored.',
    restore: 'The selected data sources will return to the active list.',
    delete: 'This cannot be undone. All records in these data sources will be permanently deleted.'
  };

  return Fliplet.Modal.confirm({
    title: title,
    message: message[action],
    buttons: {
      confirm: { label: settings.label, className: action === 'delete' ? 'btn-danger' : 'btn-primary' },
      cancel: { label: 'Cancel' }
    }
  });
}

function reconcileSourceRows(selected, isTrash, isCurrent) {
  var request = isTrash ? fetchTrashedSourcesForList() : fetchDataSourcesForList();

  return request.then(function(sources) {
    if (!isCurrent()) {
      return;
    }

    var available = new Set(sources.map(function(source) {
      return source.id;
    }));
    var $list = isTrash ? $trashedDataSources : $dataSources;

    selected.forEach(function(source) {
      if (!available.has(source.id) && $list.find('.data-source[data-id="' + source.id + '"]').length) {
        removeSourceFromList(source.id, isTrash);
      }
    });
  });
}

function runBulkSourceAction(action) {
  var isTrash = $('[data-show-trash-source]').hasClass('active-source');

  if (bulkSourceOperation || (action === 'trash') === isTrash) {
    return undefined;
  }

  var $list = isTrash ? $trashedDataSources : $dataSources;
  var sources = isTrash ? trashedDataSources : renderedDataSources;
  var selected = $list.find('[data-bulk-source-select]:checked').map(function() {
    return _.find(sources, { id: $(this).closest('.data-source').data('id') });
  }).get();

  if (!selected.length) {
    return undefined;
  }

  var revision = bulkSourceRevision;
  var rateLimited = false;

  function isCurrent() {
    return revision === bulkSourceRevision;
  }

  bulkSourceOperation = action;
  clearTimeout(projectLinkRefreshTimer);
  projectLinkRefreshVersion++;
  $('#contents').find('.dropdown.open, .btn-group.open').removeClass('open');
  updateBulkSourceControls();

  return confirmBulkSourceAction(action, selected).then(function(confirmed) {
    if (!confirmed || !isCurrent()) {
      return undefined;
    }

    return DataSourceLifecycle.runInOrder(selected, function(source) {
      return runSourceLifecycleAction(action, source.id).then(function() {
        if (isCurrent()) {
          removeSourceFromList(source.id, isTrash);
        }
      });
    }, isCurrent).then(function(result) {
      var failure = result.failure;

      if (!isCurrent() || !failure) {
        return undefined;
      }

      var rateLimitNotice = DataSourceLifecycle.getRateLimitNotice(failure.error, result.completed);

      rateLimited = !!rateLimitNotice;

      var refresh = rateLimitNotice ? Promise.resolve('') : reconcileSourceRows(selected, isTrash, isCurrent).then(function() {
        return '';
      }).catch(function() {
        return '<br>The list could not refresh. Reload this view to check which data sources remain.';
      });

      return refresh.then(function(refreshNotice) {
        if (isCurrent()) {
          Fliplet.Modal.alert({
            title: bulkSourceActions[action].errorTitle,
            message: '<strong>' + _.escape(failure.item.name) + '</strong><br>'
              + (rateLimitNotice || Fliplet.parseError(failure.error)) + refreshNotice
          });
        }
      });
    });
  }).finally(function() {
    bulkSourceOperation = null;
    updateBulkSourceControls();

    if (rateLimited || !isCurrent()) {
      projectLinkRefreshPending = false;
    } else if (projectLinkRefreshPending) {
      scheduleProjectLinkRefresh();
    }
  });
}

function restoreDataSource(id, name) {
  runSourceLifecycleAction('restore', id).then(function() {
    removeSourceFromList(id, true);

    Fliplet.Modal.alert({
      title: 'Restore complete',
      message: '"' + _.escape(name) + '" restored'
    });
  }).catch(function(error) {
    Fliplet.Modal.alert({
      title: 'Restore failed',
      message: Fliplet.parseError(error)
    });
  });

  currentDataSourceId = 0;
}

function deleteDataSource(id, name) {
  confirmDeleteDataSource(name).then(function(confirmed) {
    if (!confirmed) {
      return undefined;
    }

    return runSourceLifecycleAction('delete', id).then(function() {
      removeSourceFromList(id, true);

      Fliplet.Modal.alert({
        title: 'Deletion complete',
        message: '1 data source deleted permanently.'
      });

      if (widgetData.context === 'overlay') {
        Fliplet.Studio.emit('close-overlay');
      }
    }).catch(function(error) {
      Fliplet.Modal.alert({
        title: 'Deletion failed',
        message: Fliplet.parseError(error)
      });
    });
  });

  currentDataSourceId = 0;
}

function deleteItem(message, dataSourceId) {
  Fliplet.Modal.confirm({
    message: message
  }).then(function(confirmAlert) {
    if (!confirmAlert) {
      return;
    }

    runSourceLifecycleAction('trash', dataSourceId).then(function() {
      removeSourceFromList(dataSourceId, false);

      if (widgetData.context === 'overlay') {
        Fliplet.Studio.emit('close-overlay');

        return;
      }

      if (!$sourceContents.hasClass('hidden')) {
        $('[data-back]').click();
      }
    }).catch(function(error) {
      Fliplet.Modal.alert({
        title: bulkSourceActions.trash.errorTitle,
        message: Fliplet.parseError(error)
      });
    });

    currentDataSourceId = 0;
  });
}

// "Ask AI" and the add or remove action in each row's menu
function decorateDataSourceRows() {
  var context = { askAi: !!widgetData.askAi, links: projectLinks && projectLinks.loaded() ? projectLinks : null, appLabel: appLabel };

  if (!context.askAi && !context.links) {
    return;
  }

  $dataSources.find('.data-source').each(function() {
    var $row = $(this);
    var dataSource = _.find(renderedDataSources, { id: $row.data('id') });

    if (!dataSource) {
      return;
    }

    $row.find('[data-delete-source]').prev('.divider').before(ProjectLinks.menuItems(dataSource, context));
  });
}

function trackProjectLink(action, extra) {
  Fliplet.Studio.emit('track-event', _.assign({
    category: 'dsm_project_links',
    action: action,
    app_label: isV3 ? 'project' : 'app'
  }, extra));
}

function showProjectToast(message, undo) {
  clearTimeout(projectToastTimer);

  if (!$projectToast) {
    $projectToast = $('<div class="project-toast" role="status"><span></span> <a href="#" data-project-undo>Undo</a></div>').appendTo('body');
  }

  $projectToast.find('span').text(message);
  $projectToast.find('[data-project-undo]').off('click').on('click', function(event) {
    event.preventDefault();
    $projectToast.removeClass('show');
    undo();
  });
  $projectToast.addClass('show');

  projectToastTimer = setTimeout(function() {
    $projectToast.removeClass('show');
  }, 6000);
}

// The active list, not a data source being edited or the trash
function isDataSourceListShown() {
  return $sourceContents.hasClass('hidden') && !$('[data-show-trash-source]').hasClass('active-source');
}

function scheduleProjectLinkRefresh() {
  projectLinkRefreshPending = true;
  clearTimeout(projectLinkRefreshTimer);

  if (bulkSourceOperation) {
    return;
  }

  projectLinkRefreshTimer = setTimeout(function() {
    if (!isDataSourceListShown() || $contents.hasClass('hidden')) {
      projectLinkRefreshPending = false;

      return;
    }

    var version = ++projectLinkRefreshVersion;
    var revision = bulkSourceRevision;

    getDataSources(function() {
      // An earlier list response must never put back rows changed by a batch.
      if (version !== projectLinkRefreshVersion || revision !== bulkSourceRevision
        || !isDataSourceListShown() || $contents.hasClass('hidden')) {
        return false;
      }

      projectLinkRefreshPending = false;

      return true;
    });
  }, 1500);
}

// action: 'add' or 'remove'
function changeProjectLink(action, dataSource, isUndo) {
  var appId = projectLinks.appId;

  return projectLinks[action](dataSource.id).then(function() {
    // Trash and the editor reload the list when they close, so only the list on screen is updated
    if (isDataSourceListShown()) {
      // The list may have reloaded since the menu was opened
      var row = _.find(renderedDataSources, { id: dataSource.id }) || dataSource;

      // The API updates each data source's apps in the background, so the row follows the saved list
      row.apps = _.reject(row.apps || [], { id: appId });

      if (action === 'add') {
        row.apps.push({ id: appId, name: projectLinks.name() });
      }

      // The app's own list keeps a data source the app owns
      if (!isShowingAll && row.appId !== appId) {
        dataSources = action === 'add' ? _.unionBy(dataSources, [row], 'id') : _.reject(dataSources, { id: row.id });
        dataSourcesToSearch = action === 'add' ? _.unionBy(dataSourcesToSearch, [row], 'id') : _.reject(dataSourcesToSearch, { id: row.id });
        renderedDataSources = action === 'add' ? _.unionBy(renderedDataSources, [row], 'id') : _.reject(renderedDataSources, { id: row.id });
      }

      // A search keeps showing only what matches
      if ($('.search').val()) {
        $('.search').trigger('input');
      } else {
        renderDataSources(renderedDataSources);
      }
    }

    // A screen may still use what was taken off the list: the API works that out in the
    // background, so read the list again once it has
    if (action === 'remove') {
      scheduleProjectLinkRefresh();
    }

    if (isUndo) {
      trackProjectLink('undone');
    } else {
      trackProjectLink(action === 'add' ? 'added' : 'removed');
    }

    if (!isUndo) {
      showProjectToast(dataSource.name + (action === 'add' ? ' added to ' : ' unlinked from ') + projectLinks.name(), function() {
        changeProjectLink(action === 'add' ? 'remove' : 'add', dataSource, true);
      });
    }
  }).catch(function(error) {
    trackProjectLink(action + '_failed', { error_code: (error && error.status) || null });

    return Fliplet.Modal.alert({
      title: (action === 'add' ? 'Couldn\'t add ' : 'Couldn\'t unlink ') + _.escape(dataSource.name),
      message: Fliplet.parseError(error)
    });
  });
}

function sortDataSources(key, order, data) {
  var toBeOrderedDataSources = data;

  if ((widgetData.context === 'app-overlay' || widgetData.appId) && isShowingAll && key !== 'deletedAt') {
    toBeOrderedDataSources = allDataSources;
  }

  var orderedDataSources = _.orderBy(toBeOrderedDataSources, function(ds) {
    switch (key) {
      case 'updatedAt':
        return new Date(ds[key]).getTime();
      case 'deletedAt':
        return new Date(ds[key]).getTime();
      case 'name':
        var dataSourceName = ds[key].toUpperCase();

        // Show data source which starts on the letter first
        return /[A-Za-z]/.test(dataSourceName[0])
          ? dataSourceName
          : '{' + dataSourceName;
      default:
        break;
    }
  }, [order]);

  return orderedDataSources;
}

Handlebars.registerHelper('formatEntriesCount', function(count) {
  return Number.isSafeInteger(count) && count >= 0 ? count.toLocaleString(locale) : '—';
});

Handlebars.registerHelper('momentCalendar', function(date) {
  return TD(date, { format: 'lll', locale: locale });
});

// Events

// Prevent Cmd + F default behavior and use our find
window.addEventListener('keydown', function(event) {
  // Just the modifiers
  if ([16, 17, 18, 91, 93].indexOf(event.keyCode) > -1) {
    return;
  }

  var ctrlDown = (event.ctrlKey || event.metaKey);

  // Cmd/Ctrl + F
  if (ctrlDown && !event.altKey && !event.shiftKey && event.keyCode === 70) {
    if (activateFind()) {
      event.preventDefault();
    }

    return;
  }
});

// Capture browser-find event from outside the iframe to trigger find
window.addEventListener('message', function(event) {
  if (event.data && event.data.type === 'browser-find') {
    activateFind();
  }
}, false);

$(window).on('resize', windowResized).trigger('resize');
$(window).on('pagehide', function() {
  bulkSourceRevision++;
});
$('#app')
  .on('change', '[data-bulk-source-all]', function() {
    $(this).closest('table').find('[data-bulk-source-select]').prop('checked', this.checked);
    updateBulkSourceControls();
  })
  .on('change', '[data-bulk-source-select]', updateBulkSourceControls)
  .on('click', '[data-bulk-source-clear]', clearBulkSourceSelection)
  .on('click', '[data-bulk-source-action]', function() {
    runBulkSourceAction($(this).data('bulk-source-action'));
  })
  .on('click', '[data-order-date]', function() {
    if (bulkSourceOperation) {
      return;
    }

    var $dataSource = $(this);
    var defaultOrder = $(this).data('defaultOrder');

    renderDataSources(sortColumn($dataSource, 'updatedAt', dataSources, defaultOrder));
  })
  .on('click', '[data-trash-deleted-date]', function() {
    if (bulkSourceOperation) {
      return;
    }

    var $dataSource = $(this);
    var defaultOrder = $(this).data('defaultOrder');

    renderTrashedDataSources(sortColumn($dataSource, 'deletedAt', trashedDataSources, defaultOrder));
  })
  .on('click', '[data-trash-date]', function() {
    if (bulkSourceOperation) {
      return;
    }

    var $dataSource = $(this);
    var defaultOrder = $(this).data('defaultOrder');

    renderTrashedDataSources(sortColumn($dataSource, 'updatedAt', trashedDataSources, defaultOrder));
  })
  .on('click', '[data-order-name]', function() {
    if (bulkSourceOperation) {
      return;
    }

    var $dataSource = $(this);
    var defaultOrder = $(this).data('defaultOrder');

    renderDataSources(sortColumn($dataSource, 'name', dataSources, defaultOrder));
  })
  .on('click', '[data-trash-name]', function() {
    if (bulkSourceOperation) {
      return;
    }

    var $dataSource = $(this);
    var defaultOrder = $(this).data('defaultOrder');

    renderTrashedDataSources(sortColumn($dataSource, 'name', trashedDataSources, defaultOrder));
  })
  .on('click', '[data-show-all-source]', function() {
    $btnShowAllSource.addClass('hidden');
    $('[data-app-source]').removeClass('hidden');
    $noResults.toggleClass('hidden', dataSources.length);

    if ($('[data-show-trash-source]').hasClass('active-source')) {
      isShowingAll = false;

      $('[data-show-trash-source]').click();
    } else {
      isShowingAll = true;
      getDataSources();
    }
  })
  .on('click', '[data-app-source]', function() {
    isShowingAll = false;

    $('[data-app-source]').addClass('hidden');
    $btnShowAllSource.removeClass('hidden');
    $noResults.toggleClass('hidden', dataSources.length);

    if ($('[data-show-trash-source]').hasClass('active-source')) {
      $('[data-show-trash-source]').click();
    } else {
      getDataSources();
    }
  })
  .on('click', '[data-source-reload]', function(event) {
    event.preventDefault();

    $('.save-btn').addClass('hidden');

    fetchCurrentDataSourceEntries();

    Fliplet.Studio.emit('track-event', {
      category: 'dsm_reload_warning',
      action: 'reload'
    });
  })
  .on('click', '[data-back]', function(event) {
    event.preventDefault();

    $('[href="#entries"]').click();

    if (table.hasChanges()) {
      Fliplet.Modal.confirm({
        message: 'Are you sure? Changes that you made may not be saved.'
      }).then(function(result) {
        if (!result) {
          return;
        }

        $('#save-rules').addClass('hidden');

        try {
          table.destroy();
        } catch (e) {
          // Fail silently
        }

        $('[data-order-date]').removeClass('asc').addClass('desc');

        getDataSources();
      });
    } else {
      $('#save-rules').addClass('hidden');

      try {
        table.destroy();
      } catch (e) {
        // Fail silently
      }

      $('[data-order-date]').removeClass('asc').addClass('desc');

      getDataSources();
    }
  })
  .on('click', '[data-show-source]', function() {
    $('[data-show-source]').addClass('active-source');
    $('[data-show-trash-source]').removeClass('active-source');

    currentDataSourceId = 0;

    $activeDataSourceTable = $('#data-sources');

    getDataSources();
  })
  .on('click', '[data-show-trash-source]', function() {
    clearBulkSourceSelection();
    $('[data-show-trash-source]').addClass('active-source');
    $('[data-show-source]').removeClass('active-source');

    currentDataSourceId = 0;
    $noResults.removeClass('show');
    $initialSpinnerLoading.addClass('animated');
    $contents.addClass('hidden');
    $activeDataSourceTable = $('#trash-sources');

    if (widgetData.context === 'app-overlay') {
      fetchTrashedSourcesForList(true).then(function(sources) {
        if (!sources.length) {
          $noResults.removeClass('hidden');
          $noResults.addClass('show');
        }

        $('#data-sources').hide();
        $('#trash-sources').show();

        var orderedDataSources = sortDataSources('deletedAt', 'asc', sources);

        dataSourcesToSearch = orderedDataSources;
        trashedDataSources = _.sortBy(orderedDataSources, function(dataSource) {
          return dataSource.name.trim().toUpperCase();
        });

        renderTrashedDataSources(orderedDataSources);
        toggleSortedIcon($activeDataSourceTable.find('thead .sorted'));
      });

      return;
    }

    isShowingAll = false;

    fetchTrashedSourcesForList(true).then(function(sources) {
      if (!sources.length) {
        $noDataSources.addClass('show');
      }

      $('#data-sources').hide();
      $('#trash-sources').show();

      var orderedDataSources = sortDataSources('deletedAt', 'desc', sources);

      dataSourcesToSearch = orderedDataSources;
      trashedDataSources = _.sortBy(orderedDataSources, function(dataSource) {
        return dataSource.name.trim().toUpperCase();
      });


      renderTrashedDataSources(orderedDataSources);
      toggleSortedIcon($activeDataSourceTable.find('thead .sorted'));
    });
  })
  .on('click', '[data-order-entries] button', function() {
    if (bulkSourceOperation) {
      return;
    }

    var $header = $(this).closest('th');

    setColumnSort($header, 'desc');
    sortRenderedEntryCounts($header.closest('table').children('tbody'));
  })
  .on('click', '[data-save]', function(event) {
    event.preventDefault();

    // Wait for the current thread to apply changes to Handsontable
    return new Promise(function(resolve) {
      setTimeout(resolve, 0);
    }).then(function() {
      if (table.hasChanges()) {
        table.setChanges(false);

        return saveCurrentData();
      }
    }).then(function() {
      // Return to parent widget if in overlay
      if (widgetData.context === 'overlay') {
        Fliplet.Studio.emit('close-overlay');

        return;
      }

      $('#show-versions').show();
      table.onSaveComplete();
    }).catch(function(err) {
      if (Fliplet.Error.isHandled(err)) {
        return;
      }

      Fliplet.Modal.alert({
        title: 'Error saving data source',
        message: Fliplet.parseError(err)
      });

      table.setChanges(true);
      table.onSaveError();
    });
  })
  .on('click', '[save-settings]', function() {
    $('form[data-settings]').submit();
  })
  .on('click', '[data-settings-reload]', function(event) {
    event.preventDefault();

    fetchCurrentDataSourceDetails().catch(function(error) {
      showSettingsMessage('Settings couldn\'t be reloaded. ' + _.escape(Fliplet.parseError(error)));
    });
  })
  .on('click', '[data-browse-source]', function(event) {
    event.preventDefault();

    if (bulkSourceOperation) {
      return;
    }

    currentDataSourceId = $(this).closest('.data-source').data('id');
    browseDataSource(currentDataSourceId);
  })
  .on('click', '[data-restore-source]', function(event) {
    event.preventDefault();

    if (bulkSourceOperation) {
      return;
    }

    currentDataSourceId = currentDataSourceId || $(this).closest('.data-source').data('id');

    var name = $(this).closest('.data-source').data('name');

    restoreDataSource(currentDataSourceId, name);
  })
  .on('click', '[data-remove-source]', function(event) {
    event.preventDefault();

    if (bulkSourceOperation) {
      return;
    }

    currentDataSourceId = currentDataSourceId || $(this).closest('.data-source').data('id');

    var name = $(this).closest('.data-source').data('name');

    deleteDataSource(currentDataSourceId, name);
  })
  .on('click', '[data-ask-ai-source]', function(event) {
    event.preventDefault();

    if (bulkSourceOperation) {
      return;
    }

    var dataSource = _.find(renderedDataSources, { id: $(this).closest('.data-source').data('id') });

    if (dataSource) {
      Fliplet.Studio.emit('data-source-ask-ai', { dataSource: { id: dataSource.id, name: dataSource.name } });
    }
  })
  .on('click', '[data-add-to-project]', function(event) {
    event.preventDefault();

    if (bulkSourceOperation) {
      return;
    }

    var dataSource = _.find(renderedDataSources, { id: $(this).closest('.data-source').data('id') });

    if (dataSource) {
      changeProjectLink('add', dataSource);
    }
  })
  .on('click', '[data-remove-from-project]', function(event) {
    event.preventDefault();

    if (bulkSourceOperation) {
      return;
    }

    var dataSource = _.find(renderedDataSources, { id: $(this).closest('.data-source').data('id') });

    if (!dataSource) {
      return;
    }

    trackProjectLink('remove_asked');

    Fliplet.Modal.confirm({
      title: 'Unlink ' + _.escape(dataSource.name) + ' from this ' + appLabel + '?',
      // V2 screens can also use it through component settings, which unlinking doesn't change
      message: (isV3 ? 'Screens that connect to it' : 'Custom code that connects to it')
        + ' will stop getting its data. The data source and its records stay in Data Sources.'
        + (widgetData.askAi ? ' If the ' + appLabel + '\'s code still connects to it, the AI adds it back after its next change.' : ''),
      buttons: {
        cancel: { label: 'Cancel' },
        confirm: { label: 'Unlink', className: 'btn-danger' }
      }
    }).then(function(confirmed) {
      trackProjectLink('remove_answered', { removed: !!confirmed });

      if (confirmed) {
        changeProjectLink('remove', dataSource);
      }
    });
  })
  .on('click', '[data-delete-source]', function(event) {
    event.preventDefault();

    if (bulkSourceOperation) {
      return;
    }

    currentDataSourceId = currentDataSourceId || $(this).closest('.data-source').data('id');

    var usedAppsText = '';
    var currentDS = _.find(dataSources, function(ds) {
      return ds.id === currentDataSourceId;
    });

    if (currentDS && currentDS.apps && currentDS.apps.length) {
      var appPrefix = currentDS.apps.length > 1 ? 'projects: ' : 'project: ';
      var appUsedIn = currentDS.apps.map(function(elem) {
        return elem.name;
      });
      var appsList = _.map(appUsedIn, function(el) {
        return '<li><b>' + el + '</b></li>';
      });

      usedAppsText = 'The data source is currently in use by the following ' + appPrefix + '<br/><br/>' + '<ul>' + appsList.join('') + '</ul>' + '<br/>';
    }

    var message = 'Are you sure you want to delete this data source? ' + usedAppsText + 'All entries will be deleted.';

    deleteItem(message, currentDataSourceId);
  })
  .on('click', '[data-create-source]', function(event) {
    event.preventDefault();
    createDataSource();
  })
  .on('change', 'input[type="file"]', function() {
    var $input = $(this);
    var file = $input[0].files[0];
    var formData = new FormData();

    formData.append('file', file);

    currentDataSource.import(formData).then(function() {
      $input.val('');
      fetchCurrentDataSourceEntries();
    });
  })
  .on('click', '[data-create-role]', function(event) {
    event.preventDefault();

    var _this = $(this);
    var userId;
    var permissions;

    _this.addClass('disabled').text('Adding user...');

    setTimeout(function() {
      Fliplet.Modal.prompt({
        title: 'Enter the user ID'
      }).then(function(result) {
        if (result === null || !result.trim()) {
          _this.removeClass('disabled').text('Add new user');

          return;
        }

        userId = result;

        Fliplet.Modal.prompt({
          title: 'Set the permissions',
          value: 'crudq'
        }).then(function(result) {
          if (result === null || !result.trim()) {
            _this.removeClass('disabled').text('Add new user');

            return;
          }

          permissions = result;

          Fliplet.DataSources.connect(currentDataSourceId).then(function(source) {
            _this.removeClass('disabled').text('Add new user');

            return source.addUserRole({
              userId: userId,
              permissions: permissions
            });
          }).then(fetchCurrentDataSourceUsers, function(err) {
            _this.removeClass('disabled').text('Add new user');
            Fliplet.Modal.alert({ message: err.responseJSON.message });
          });
        });
      });
    }, 100);
  })
  .on('keyup keypress', '[data-input-name]', function(event) {
    var keyCode = event.keyCode || event.which;

    if (keyCode === 13) {
      event.preventDefault();

      return false;
    }
  })
  .on('click', '[data-revoke-role]', function(event) {
    event.preventDefault();

    var userId = $(this).data('revoke-role');

    Fliplet.Modal.confirm({
      message: 'Are you sure you want to revoke this role?'
    }).then(function(result) {
      if (!result) {
        return;
      }

      Fliplet.DataSources.connect(currentDataSourceId).then(function(source) {
        return source.removeUserRole(userId);
      }).then(function() {
        fetchCurrentDataSourceUsers();
      });
    });
  })
  .on('submit', 'form[data-settings]', function(event) {
    event.preventDefault();

    // Save stays disabled until the open data source's settings have loaded
    if ($('[save-settings]').prop('disabled')) {
      return;
    }

    var name = $settings.find('#name').val().trim();

    if (!name) {
      $settings.find('#name').parents(':eq(1)').addClass('has-error');

      return;
    }

    var bundle = $('#bundle-online').is(':checked') ? false : true;
    var definition = definitionEditor.getValue();
    var submittedDefinitionText = definition;
    var submittedReviewersText = $('#reviewer-accounts').val();
    var hooks = hooksEditor.getValue();

    $settings.find('#name').parents(':eq(1)').removeClass('has-error');

    try {
      definition = JSON.parse(definition);
    } catch (e) {
      Fliplet.Navigate.popup({
        popupTitle: 'Invalid settings',
        popupMessage: 'Definition must be a valid JSON'
      });

      return;
    }

    if (definition === null) {
      definition = {};
    }

    if (typeof definition !== 'object' || Array.isArray(definition)) {
      Fliplet.Navigate.popup({
        popupTitle: 'Invalid settings',
        popupMessage: 'Definition must be a JSON object'
      });

      return;
    }

    // The reviewer field wins over any reviewerAccounts typed in the definition JSON
    var reviewerAccounts = _.uniq(_.compact(_.map($('#reviewer-accounts').val().split(/[\n,;]+/), _.trim)));

    if (reviewerAccounts.length) {
      definition.reviewerAccounts = reviewerAccounts;
    } else {
      delete definition.reviewerAccounts;
    }

    try {
      hooks = JSON.parse(hooks);
    } catch (e) {
      Fliplet.Navigate.popup({
        popupTitle: 'Invalid settings',
        popupMessage: 'Hooks must be a valid JSON'
      });

      return;
    }

    if (!Array.isArray(hooks)) {
      Fliplet.Navigate.popup({
        popupTitle: 'Invalid hooks',
        popupMessage: 'Hooks must be an array'
      });

      return;
    }

    try {
      hooks.forEach(function(hook) {
        if (typeof hook.type !== 'string' || !hook.type) {
          throw new Error('One of your hooks have an invalid "type" (must be a string).');
        }

        if (!Array.isArray(hook.runOn)) {
          throw new Error('One of your hooks have an invalid "runOn" (must be an array).');
        }

        if (hook.payload && typeof hook.payload !== 'object') {
          throw new Error('One of your hooks have an invalid "payload" (must be an object)');
        }

        if (hook.triggers && !Array.isArray(hook.triggers)) {
          throw new Error('One of your hooks have an invalid "triggers" (must be an array).');
        }
      });
    } catch (e) {
      Fliplet.Navigate.popup({
        popupTitle: 'Invalid hooks',
        popupMessage: e
      });

      return;
    }

    var dataSourceId = currentDataSourceId;
    var loadRevision = settingsLoadRevision;
    var loadedDefinition = currentDataSourceDefinition || {};

    function isSameLoad() {
      return loadRevision === settingsLoadRevision && dataSourceId === currentDataSourceId;
    }

    hideSettingsMessage();

    // The API replaces the whole definition, so check nobody else changed it
    // since this form loaded, or their changes (e.g. reviewer accounts) would be lost
    Fliplet.DataSources.getById(dataSourceId, { cache: false, attributes: 'definition' })
      .then(function(latest) {
        var storedDefinition = (latest && latest.definition) || {};

        // Not someone else's change: the grid saves column widths in the background,
        // this editor's included, and the server sets hasScryptPasswords itself
        // (and keeps it on save)
        var ignoredKeys = ['columnsWidths', 'hasScryptPasswords'];

        if (!_.isEqual(_.omit(storedDefinition, ignoredKeys), _.omit(loadedDefinition, ignoredKeys))) {
          if (isSameLoad()) {
            showSettingsMessage('This data source was changed by someone else. <a href="#" data-settings-reload>Reload</a> to see the latest settings; your unsaved changes here will be lost.');
          }

          return;
        }

        // Keep the stored widths unless they were edited in the definition field
        if (_.isEqual(definition.columnsWidths, loadedDefinition.columnsWidths)) {
          if (storedDefinition.columnsWidths === undefined) {
            delete definition.columnsWidths;
          } else {
            definition.columnsWidths = storedDefinition.columnsWidths;
          }
        }

        return Fliplet.DataSources.update({
          id: dataSourceId,
          name: name,
          bundle: bundle,
          definition: definition,
          hooks: hooks
        })
          .then(function() {
            // The API normalizes the definition it stores, so compare the next
            // save against the stored copy rather than what was sent
            return Fliplet.DataSources.getById(dataSourceId, { cache: false, attributes: 'definition' })
              .then(function(saved) {
                return (saved && saved.definition) || {};
              }, function() {
                // Already saved; at worst the next save is refused as a change by someone else
                return definition;
              });
          })
          .then(function(savedDefinition) {
            if (!isSameLoad()) {
              return;
            }

            currentDataSourceDefinition = savedDefinition;

            // Leave edits typed while the save was running in the editor
            if (definitionEditor.getValue() === submittedDefinitionText) {
              definitionEditor.setValue(JSON.stringify(savedDefinition, null, 2));
            }

            // Same for the reviewer list, so it matches what the next save compares against
            if ($('#reviewer-accounts').val() === submittedReviewersText) {
              $('#reviewer-accounts').val(Array.isArray(savedDefinition.reviewerAccounts) ? savedDefinition.reviewerAccounts.join('\n') : '');
            }

            // Update name on UI
            $('.editing-data-source-name').text(name);

            // Return to parent widget if in overlay
            if (widgetData.context === 'overlay') {
              Fliplet.Studio.emit('close-overlay');

              return;
            }

            // Go to entries
            $('[aria-controls="entries"]').click();
          });
      })
      .catch(function(error) {
        if (isSameLoad()) {
          showSettingsMessage('Settings weren\'t saved. ' + _.escape(Fliplet.parseError(error)));
        }
      });
  })
  .on('input', '.search', function() {
    // Escape search
    var s = this.value.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
    var term = new RegExp(s, 'i');

    $noDataSources.addClass('hidden');
    $noResults.removeClass('show');

    var search = dataSourcesToSearch.filter(function(dataSource) {
      return dataSource.name.match(term) || dataSource.id.toString().match(term);
    });

    $dataSources.html('');

    if (search.length === 0 && dataSources.length) {
      $noResults.addClass('show');
    }

    if ($('[data-show-trash-source]').hasClass('active-source')) {
      renderTrashedDataSources(search);
    } else {
      renderDataSources(search);
    }
  })
  .on('click', '#get-backdoor', function(event) {
    event.preventDefault();

    $(this).addClass('disabled').text('Getting code...');

    var requestedDataSourceId = currentDataSourceId;

    Fliplet.API.request('v1/data-sources/' + requestedDataSourceId + '/validation-code')
      .then(function(result) {
        // Another data source was opened while this request was in flight
        if (requestedDataSourceId !== currentDataSourceId) {
          return;
        }

        if (result.code) {
          $settings.find('#backdoor').text(result.code);
          $('.show-backdoor').addClass('hidden');
          $('.show-backdoor a').removeClass('disabled').text('Show code');
          $('.hide-backdoor').addClass('show');
          $('.backdoor-code').addClass('show');
        }
      })
      .catch(function() {
        $('.show-backdoor a').removeClass('disabled').text('Show code');
      });
  })
  .on('click', '#hide-backdoor', function(event) {
    event.preventDefault();
    $('.show-backdoor').removeClass('hidden');
    $('.hide-backdoor').removeClass('show');
    $('.backdoor-code').removeClass('show');
  })
  .on('focus', '.filter-form .form-control', function() {
    $('.filter-form').addClass('expanded');
    $('#search-field').attr('placeholder', 'Type to find...');
  })
  .on('blur', '.filter-form .form-control', function() {
    var value = $(this).val();

    if (value === '') {
      $('.filter-form').removeClass('expanded');
      $('.find-results').html('');
      $('#search-field').attr('placeholder', 'Find');
    }
  })
  .on('click', '.find-icon', function() {
    $('.filter-form .form-control').trigger('focus');
  })
  .on('click', '[data-back-to-versions]', function(e) {
    e.preventDefault();

    $versionContents.addClass('hidden').html('');
    $('#versions-details').removeClass('hidden');
  })
  .on('click', '[data-version-preview]', function(e) {
    e.preventDefault();

    var id = $(this).data('version-preview');
    var version = _.find(currentDataSourceVersions, { id: id });

    previewVersion(version);
  })
  .on('click', '[data-version-restore]', function(e) {
    e.preventDefault();

    var id = $(this).data('version-restore');

    return Fliplet.Modal.confirm({
      message: 'Are you sure you want to restore this version on your Data Source? This will replace its entire contents.'
    }).then(function(result) {
      if (!result) {
        return;
      }

      $('#versions').addClass('hidden');
      $('#versions-details').removeClass('hidden');

      return Fliplet.API.request({
        url: 'v1/data-sources/' + currentDataSourceId + '/versions/' + id + '/restore',
        method: 'POST'
      }).then(function() {
        return fetchCurrentDataSourceEntries();
      }).then(function() {
        $('#show-entries').click();

        Fliplet.Modal.alert({
          title: 'Version restored',
          message: 'The version has been restored to your Data Source.'
        });
      });
    });
  })
  .on('click', '[data-version-copy]', function(e) {
    e.preventDefault();

    var id = $(this).data('version-copy');

    return createDataSource({
      version: {
        dataSourceId: currentDataSourceId,
        id: id
      }
    }, {
      name: 'Copy of ' + $sourceContents.find('.editing-data-source-name').text()
    });
  })
  .on('shown.bs.tab', function(e) {
    if ($(e.target).attr('aria-controls') !== 'entries') {
      if (table.hasChanges()) {
        Fliplet.Modal.confirm({
          message: 'Are you sure? Changes that you made may not be saved.'
        }).then(function(result) {
          // Continue editing data source entries
          if (!result) {
            $('[aria-controls="entries"]').click();

            return;
          }

          try {
            table.destroy();
            fetchCurrentDataSourceEntries();
          } catch (e) {
            // Fail silently
          }
        });
      }
    } else {
      if (hot.container !== null) {
        hot.render();
      }

      if (table.hasChanges()) {
        table.onChange();
      } else {
        table.reset();
      }

      $('.back-name-holder').removeClass('hide-date');
      $('.controls-wrapper').removeClass('data-settings data-roles');
    }

    if ($(e.target).attr('aria-controls') === 'settings') {
      $('.settings-btns').addClass('active');
      $('.save-btn').addClass('hidden');
      $('.back-name-holder').addClass('hide-date');
      $('.controls-wrapper').removeClass('data-roles').addClass('data-settings');
    } else {
      $('.settings-btns').removeClass('active');
    }

    if ($(e.target).attr('aria-controls') === 'roles') {
      $('.save-btn').addClass('hidden');
      $('.back-name-holder').addClass('hide-date');
      $('.controls-wrapper').removeClass('data-settings').addClass('data-roles');

      if (widgetData.context === 'overlay') {
        $('.save-btn').addClass('hidden');
        $('.back-name-holder').addClass('hide-date');
      }
    }
  });

$('#show-settings').click(function() {
  setTimeout(function() {
    definitionEditor.refresh();
    hooksEditor.refresh();
  }, 0);
});

$('#add-custom-rule').click(function(event) {
  event.preventDefault();

  var $modal = $('#configure-rule');

  $modal.find('.modal-title').text('Add advanced custom security rule');
  $modal.find('[data-save-rule]').text('Add rule');

  configureAddRuleUI({ script: '' });
  showModal($modal);
});

$('#show-users').click(function() {
  fetchCurrentDataSourceUsers();
});

$('#show-versions').click(function() {
  fetchCurrentDataSourceVersions();
});

function findSecurityRule() {
  var rule = currentDataSourceRules.map(function(rule) {
    var tokens = _.get(rule, 'allow.tokens');

    if (!tokens || tokens.indexOf(widgetData.tokenId) === -1) {
      return;
    }
  });

  return rule;
}

function getSelectedTokenDetails() {
  var tokenSelectedName;
  var tokenSelectedId;

  var tokenDetails = _.find(integrationTokenList, function(integrationToken) {
    if (widgetData.tokenId) {
      if (integrationToken.id === widgetData.tokenId) {
        return integrationToken;
      }
    } else if (integrationToken.id === selectedTokenId) {
      return integrationToken;
    }
  });

  tokenSelectedName = tokenDetails.fullName;
  tokenSelectedId = tokenDetails.id;

  setSelectedTokenDetails(tokenSelectedId, tokenSelectedName);
}

function setSelectedTokenDetails(id, name) {
  $('#tokenSelectedId').text(id);
  $('#tokenSelectedName').text(name);
}

function getFilteredSpecificTokenList() {
  var rules = _.filter(currentDataSourceRules, function(currentRules) {
    return _.some(currentRules.allow && currentRules.allow.tokens, function(allowTokenId) {
      if (widgetData.tokenId && !selectedTokenId) {
        return allowTokenId === widgetData.tokenId;
      }

      return allowTokenId === selectedTokenId;
    });
  });

  filteredDataSources = rules;

  if (filteredDataSources.length === 0) {
    addSecurityRule();
  }

  $('#specific-token-filter').removeClass('hidden');
}

function addSecurityRule() {
  var rule = findSecurityRule();

  if (!rule || rule.length === 0) {
    $('#add-rule').click();
    rule = { type: [], allow: { tokens: [widgetData.tokenId] }, enabled: true };
    configureAddRuleUI(rule);
  } else {
    getSelectedTokenDetails();
    getFilteredSpecificTokenList();
  }
}

$('#add-rule').click(function(event) {
  event.preventDefault();

  var $modal = $('#configure-rule');

  $modal.find('.modal-title').text('Add new security rule');
  $modal.find('[data-save-rule]').text('Add rule');

  configureAddRuleUI();
  showModal($modal);
});

preconfiguredRules.forEach(function(rule, idx) {
  $('.preconfigured-rules').append('<li><a href="#" data-preconfigured="' + idx + '">' + rule.name + '</a></li>');
});

$('body').on('click', '[data-preconfigured]', function(event) {
  event.preventDefault();

  var idx = parseInt($(this).data('preconfigured'), 10);
  var rule = preconfiguredRules[idx];

  rule.rules.forEach(function(newRule) {
    // A copy, so toggling or editing it never changes the preset
    currentDataSourceRules.push(_.cloneDeep(newRule));
  });

  markDataSourceRulesUIWithChanges();

  setTimeout(function() {
    var $rule = $('#access-rules-list tbody tr:last-child');

    $rule.addClass('added');

    setTimeout(function() {
      $rule.removeClass('added');
      $rule.find('[data-rule-edit]').click();
    }, 500);
  }, 100);
});

$('input[name="exclude"]').on('tokenfield:createtoken', function(event) {
  var existingTokens = $(this).tokenfield('getTokens');

  $.each(existingTokens, function(index, token) {
    if (token.value === event.attrs.value) {
      event.preventDefault();
    }
  });
});

// Ensure rules filter again from currentFinalRules if selectedTokenId is changed from token-list dropdown
$('body').on('change', '.tokens-list', function() {
  selectedTokenId  = Number($('.tokens-list :selected').val());

  if (widgetData.tokenId && widgetData.tokenId !== selectedTokenId) {
    var rules = _.filter(currentFinalRules, function(currentRules) {
      return _.some(currentRules.allow && currentRules.allow.tokens, function(allowTokenId) {
        if (widgetData.tokenId && !selectedTokenId) {
          return allowTokenId === widgetData.tokenId;
        }

        return allowTokenId === selectedTokenId;
      });
    });

    filteredDataSources = rules;
  }
});

$('input[name="columns-list-mode"]').on('click', function() {
  columnsListMode = $(this).val();
  updateSaveRuleValidation();
});

$('body').on('click', '[data-remove-field]', function(event) {
  event.preventDefault();
  $(this).closest('.required-field').remove();
});

$('body').on('change', 'select[name="required-field-type"]', function(event) {
  event.preventDefault();

  var value = $(this).val();

  $(this).closest('.required-field').find('[name="value"]').toggleClass('hidden', value === 'required');
});

function configureAddRuleUI(rule) {
  rule = rule || {
    type: []
  };

  var isCustomRule = typeof rule.script === 'string';
  var selectedAppType = rule.appId ? 'filter' : 'all';
  var $apps = $('.apps-list');
  var $customRuleForm = $('[data-rule-custom]');

  if (isCustomRule) {
    $('[data-save-rule]').removeAttr('disabled');
    $('[data-rule-standard').addClass('hidden');

    $customRuleForm.removeClass('hidden');
    $customRuleForm.find('[name="name"]').val(rule.name || 'Untitled custom rule');
    customRuleEditor.setValue(rule.script || '');
  } else {
    $('[data-rule-custom').addClass('hidden');
    $('[data-rule-standard').removeClass('hidden');

    // Cleanup
    $appsBtnFilter.removeClass('selected');
    $apps.html('').hide();
    $('.required-fields').html('');
    $('.users-filter').addClass('hidden').find('.filters').html('');
    $('button.selected').removeClass('selected');
    $('input[name="type"]:checked').prop('checked', false);

    $('input[name="exclude"]').tokenfield('destroy');
    $('input[name="exclude"]').tokenfield({
      autocomplete: {
        source: _.compact(columns) || [],
        delay: 100
      },
      showAutocompleteOnFocus: true
    });

    var tokenField;

    if (rule.exclude) {
      tokenField = rule.exclude;
    } else if (rule.include) {
      tokenField = rule.include;
    } else {
      tokenField = [];
    }

    $('input[name="exclude"]').tokenfield('setTokens', tokenField);

    rule.type.forEach(function(type) {
      $('input[name="type"][value="' + type + '"]').prop('checked', true);
    });

    if (rule.allow) {
      if (typeof rule.allow === 'string') {
        $('[data-allow="' + rule.allow + '"]').click();
      } else if (typeof rule.allow === 'object' && rule.allow.tokens && rule.allow.tokens.length) {
        var selectedTokenId = _.first(rule.allow.tokens);

        if (selectedTokenId) {
          // Add token when not found in the list
          if (!_.find(integrationTokenList, { id: selectedTokenId })) {
            integrationTokenList.push({ id: selectedTokenId, fullName: 'API Token' });
          }
        }

        // Open UI and trigger "$allowBtnFilter" click handler
        $('[data-allow="tokens"]').click();

        if (selectedTokenId) {
          $(".tokens-list option[value='" + selectedTokenId + "']").attr('selected', 'selected');
        }
      } else {
        $('.filters').html('');
        $('[data-allow="filter"]').click();

        _.forIn(rule.allow.user, function(operation, column) {
          var $field = $('.filters .required-field').last();
          var operationType = Object.keys(operation)[0];
          var value = operation[operationType];

          $field.find('[name="column"]').val(column);
          $field.find('select').val(operationType);
          $field.find('[name="value"]').val(value);

          $('[data-add-user-filter]').click();
        });

        $('.filters .required-field').last().remove();
      }
    } else {
      $('[data-allow="all"]').click();
    }

    if (rule.require) {
      rule.require.forEach(function(field) {
        $('[data-add-filter]').click();

        var $field = $('.required-fields .required-field').last();

        if (typeof field === 'string') {
          $field.find('[name="field"]').val(field);
          $field.find('select').val('required');
        } else {
          var column = Object.keys(field)[0];
          var operation = field[column];
          var operationType = Object.keys(operation)[0];
          var value = operation[operationType];

          $field.find('[name="field"]').val(column);
          $field.find('select').val(operationType);
          $field.find('[name="value"]').val(value);
        }

        $field.find('select').trigger('change');
      });
    }

    // Setup
    updateSaveRuleValidation();

    $appsBtnFilter.filter('[data-apps="' + selectedAppType + '"]').click();

    getApps.then(function(apps) {
      var tpl = Fliplet.Widget.Templates['templates.checkbox'];

      apps.forEach(function(app) {
        var checkbox = tpl({
          id: app.id,
          name: app.name,
          checked: rule.appId && rule.appId.indexOf(app.id) !== -1 ? 'checked' : ''
        });

        $apps.append('<div class="app">' + checkbox + '</div>');
      });
    });
  }
}

function updateSaveRuleValidation() {
  var types = [];

  $typeCheckbox.filter(':checked').each(function() {
    types.push($(this).val());
  });

  if (types.length) {
    $('[data-save-rule]').removeAttr('disabled');
  } else {
    $('[data-save-rule]').attr('disabled', true);
  }

  function hasType(type) {
    return types.indexOf(type) !== -1;
  }

  var msg;

  if (columnsListMode === 'exclude') {
    if (hasType('select') && (hasType('insert') || hasType('update'))) {
      msg = 'Specify columns that should never be readable or writable by users when this rule is matched.';
    } else if (hasType('insert') || hasType('update')) {
      msg = 'Specify columns that should never be writable by users when this rule is matched.';
    } else {
      msg = 'Specify columns that should never be readable by users when this rule is matched.';
    }
  } else if (columnsListMode === 'include') {
    if (hasType('select') && (hasType('insert') || hasType('update'))) {
      msg = 'Only the columns specified here are readable and writable by users when this rule is matched';
    } else if (hasType('insert') || hasType('update')) {
      msg = 'Only the columns specified here are writable by users when this rule is matched';
    } else {
      msg = 'Only the columns specified here are readable by users when this rule is matched';
    }
  }

  $('[data-exclude-description]').text(msg);
}

/**
 * Render a list of columns from a security rule based on a property
 * @param {Object} rule - Security rule object
 * @param {String} prop - Security rule property for accessing the list of columns
 * @returns {String} HTML code for the column list
 **/
function columnListTemplate(rule, prop) {
  rule = rule || {};

  var columns = rule[prop];

  if (!Array.isArray(columns) || !columns.length) {
    return new Error('Columns not found for ' + prop);
  }

  if (columns.length === 1) {
    return '<code>' + columns[0] + '</code> only';
  }

  columns = _.clone(columns);

  var lastColumn = columns.pop();

  return columns.map(function(col) {
    return '<code>' + col + '</code>';
  }).join(', ') + ' and <code>' + lastColumn + '</code>';
}

$typeCheckbox.click(updateSaveRuleValidation);

$allowBtnFilter.click(function(event) {
  event.preventDefault();

  var $usersFilter = $('.users-filter');
  var $specificTokens = $('.tokens-list');
  var value = $(this).data('allow');

  $allowBtnFilter.removeClass('selected');
  $(this).addClass('selected');

  $usersFilter.toggleClass('hidden', value !== 'filter');
  $specificTokens.toggleClass('hidden', value !== 'tokens');

  if (value === 'tokens') {
    var tpl = Fliplet.Widget.Templates['templates.apiTokenList'];
    var appTokens = _.groupBy(integrationTokenList, function(token) {
      return _.get(_.first(token.apps), 'name', DESCRIPTION_APP_UNKNOWN);
    });

    // Sort by key (app name), but keep the unknown grouped tokens at the end of the list
    var appsList = _.sortBy(_.mapValues(appTokens, function(tokens, name) {
      return { name: name, tokens: tokens };
    }), function(app) {
      return app.name === DESCRIPTION_APP_UNKNOWN ? 'z' : app.name.toUpperCase();
    });

    $('.tokens-list').html(tpl({
      apps: appsList
    }));

    if (widgetData.tokenId) {
      $(".tokens-list option[value='" + widgetData.tokenId + "']").prop('selected', true);
    }
  }

  // Add first filter automatically
  if (value === 'filter' && !$usersFilter.find('.filters').html().trim()) {
    $('[data-add-user-filter]').click();
  }
});

$appsBtnFilter.click(function(event) {
  event.preventDefault();

  var $apps = $('.apps-list');

  $appsBtnFilter.removeClass('selected');
  $(this).addClass('selected');

  if ($(this).data('apps') === 'all') {
    $apps.hide();
  } else {
    $apps.show();
  }
});

$('[data-add-user-filter]').click(function(event) {
  event.preventDefault();

  var tpl = Fliplet.Widget.Templates['templates.userMatch'];

  $('.users-filter .filters').append(tpl());
  $('#configure-rule [data-toggle="tooltip"]').tooltip({
    hide: false,
    show: false,
    html: true,
    trigger: 'hover'
  });
});

$('[data-add-filter]').click(function(event) {
  event.preventDefault();

  var tpl = Fliplet.Widget.Templates['templates.requiredField'];

  $('.required-fields').append(tpl());
  $('#configure-rule [data-toggle="tooltip"]').tooltip({
    hide: false,
    show: false,
    html: true,
    trigger: 'hover'
  });
});

$('#show-access-rules').click(function() {
  var $tbody = $accessRulesList.find('tbody');

  $tbody.html('');
  $accessRulesList.css('opacity', 0.5);

  if (!accessRulesLoaded) {
    $('#add-rules-dropdown, .managed-data-source-rules, .empty-data-source-rules, #access-rules-list table').addClass('hidden');

    return;
  }

  var shownRules = SecurityRules.show(currentDataSourceRules, currentFinalRules);

  currentDataSourceRules = shownRules.rules;
  currentFinalRules = shownRules.finalRules;

  currentDataSourceRules.forEach(function(rule) {
    // Rules are enabled by default
    rule.enabled = rule.enabled === false ? false : true;
  });

  var isManagedDataSource = ['bookmarks', 'likes', 'comments'].indexOf(currentDataSourceType) !== -1;

  $('#add-rules-dropdown').toggleClass('hidden', isManagedDataSource);
  $('.managed-data-source-rules').toggleClass('hidden', !isManagedDataSource);
  $('.empty-data-source-rules').toggleClass('hidden', currentDataSourceRules.length > 0 || isManagedDataSource);
  $('#access-rules-list table').toggleClass('hidden', !currentDataSourceRules.length || isManagedDataSource);

  function operatorDescription(operation) {
    switch (operation) {
      case 'equals':
        return 'equals to';
      case 'notequals':
        return 'does not equals to';
      case 'contains':
        return 'contains';
      default:
        return operation;
    }
  }

  var renderRevision = settingsLoadRevision;

  getApps.then(function(apps) {
    // A newer data source may have started loading while the apps were fetched
    if (!accessRulesLoaded || renderRevision !== settingsLoadRevision) {
      return;
    }

    (selectedTokenId ? filteredDataSources : currentDataSourceRules).forEach(function(rule, index) {
      var tpl = Fliplet.Widget.Templates['templates.accessRule'];

      if (typeof rule.type === 'string') {
        rule.type = [rule.type];
      } else if (!rule.type) {
        rule.type = [];
      }

      $tbody.append(tpl({
        name: rule.name || ('Untitled rule ' + (index + 1)),
        index: index,
        enabled: rule.enabled,
        hasScript: typeof rule.script === 'string',
        type: rule.type.map(function(type) {
          var description;

          switch (type) {
            case 'select':
              description = 'Read';
              break;
            case 'insert':
              description = 'Write';
              break;
            case 'update':
              description = 'Update';
              break;
            case 'delete':
              description = 'Delete';
              break;
            default:
              break;
          }

          return description;
        }).join(', '),
        allow: (function() {
          if (rule.allow && typeof rule.allow === 'object') {
            if (rule.allow.tokens) {
              var token = _.find(integrationTokenList, function(integrationToken) {
                return _.some(rule.allow.tokens, function(token) {
                  return integrationToken.id === token;
                });
              });

              if (!token && rule.allow.tokens && rule.allow.tokens.length) {
                token = { id: _.first(rule.allow.tokens), fullName: 'API Token' };
              }

              return 'Specific token: ID#' + token.id + ' - ' + token.fullName;
            } else if (rule.allow.user) {
              return 'Specific users<br />' + _.map(Object.keys(rule.allow.user), function(key) {
                var operation = rule.allow.user[key];
                var operationType = Object.keys(operation)[0];
                var operator = operatorDescription(operationType);

                return '<code>' + key + ' ' + operator + ' ' + operation[operationType] + '</code>';
              }).join('<br />');
            }

            return;
          }

          switch (rule.allow) {
            case 'loggedIn':
              return 'Logged in users';
            default:
              return 'All users';
          }
        })(),
        include: (function() {
          if (rule.include) {
            return 'Include ' + columnListTemplate(rule, 'include');
          } else if (rule.exclude) {
            return 'Exclude ' + columnListTemplate(rule, 'exclude');
          }

          return '-';
        })(),
        apps: rule.appId ?
          _.compact(rule.appId.map(function(appId) {
            var app = _.find(apps, {
              id: appId
            });

            return app && app.name;
          })).join(', ')
          : 'All projects',
        require: rule.require
          ? rule.require.map(function(require) {
            if (typeof require === 'string') {
              return '<code>' + require + ' is required</code>';
            }

            var field = Object.keys(require)[0];

            var operationType = Object.keys(require[field])[0];
            var operator = operatorDescription(operationType);

            return '<code>' + field + ' ' + operator + ' ' + require[field][operationType] + '</code>';
          }).join('<br />')
          : '—'
      }));
    });

    $tbody.sortable({
      tolerance: 'pointer',
      cursor: '-webkit-grabbing; -moz-grabbing;',
      axis: 'y',
      forcePlaceholderSize: true,
      forceHelperSize: true,
      revert: 150,
      helper: function(event, row) {
        // Set width to each td of dragged row
        row.children().each(function() {
          $(this).width($(this).width());
        });

        return row;
      },
      start: function(event, tbodySortObject) {
        var $originalTbodyObject = tbodySortObject.helper.children();

        // Set width of each td of row before dragging so the table width remains the same
        tbodySortObject.placeholder.children().each(function(index) {
          $(this).width($originalTbodyObject.eq(index).width());
        });
      },
      update: function() {
        var result = $(this).sortable('toArray', { attribute: 'data-rule-index' });

        currentDataSourceRules = _.map(result, function(r) {
          return currentDataSourceRules[r];
        });

        markDataSourceRulesUIWithChanges();
      }
    });

    $accessRulesList.css('opacity', 1);
  });
});

/**
 * Check whether security rule is found or not in current rules
 * @returns {Boolean} Returns true if security rule found
 */
function getSecurityRule() {
  var hasSecurityRule = false;

  if (currentFinalRules === null) {
    currentFinalRules = [];
  }

  if (currentFinalRules.length > 0) {
    hasSecurityRule = currentFinalRules.some(function(rule) {
      return _.some(rule.allow && rule.allow.tokens, function(token) {
        return token && (token === widgetData.tokenId || token === selectedTokenId);
      });
    });
  }

  return hasSecurityRule;
}

$('[data-clear-filter]').click(function(event) {
  event.preventDefault();

  selectedTokenId = '';
  $('#specific-token-filter').removeClass('hidden');
  $('#save-rules').addClass('hidden');

  $('#specific-token-filter').addClass('hidden');
  $('#show-access-rules').click();
  $('#save-rules').removeClass('hidden');
});

$('[data-save-rule]').click(function(event) {
  event.preventDefault();

  var rule;
  var error;

  var isCustomRule = $('[data-rule-standard]').hasClass('hidden');

  if (isCustomRule) {
    rule = {
      name: $('[data-rule-custom] [name="name"]').val(),
      script: customRuleEditor.getValue()
    };

    customRuleEditor.setValue('');
  } else {
    rule = { type: [] };

    $typeCheckbox.filter(':checked').each(function() {
      rule.type.push($(this).val());
    });

    var $allow = $('.selected[data-allow]');

    $('#specific-token-filter').addClass('hidden');

    if ($allow.data('allow') === 'filter') {
      var user = {};

      $('.users-filter .required-field').each(function() {
        var column = $.trim($(this).find('[name="column"]').val());
        var value = $.trim($(this).find('[name="value"]').val());
        var operationType = $(this).find('select').val();

        if (column && value) {
          try {
            Handlebars.compile(value)();
          } catch (err) {
            error = 'The value for the field "' + column + '" is not a valid Handlebars expression.';
          }

          var query = {};

          query[operationType] = value;
          user[column] = query;
        }
      });

      rule.allow = { user: user };
    } else if ($allow.data('allow') === 'tokens') {
      selectedTokenId  = Number($('.tokens-list :selected').val());

      var tokenFullName = _.find(integrationTokenList, function(token) {
        return token.id === selectedTokenId;
      });

      if (tokenFullName) {
        selectedTokenName = tokenFullName.fullName;
      }

      setSelectedTokenDetails(selectedTokenId, selectedTokenName);
      rule.allow = { 'tokens': [selectedTokenId] };
      $('#specific-token-filter').removeClass('hidden');
    } else {
      rule.allow = $allow.data('allow');
    }

    var $apps = $('.selected[data-apps]');

    if ($apps.data('apps') === 'filter') {
      var appId = [];

      $('.apps-list .app input[type="checkbox"]:checked').each(function() {
        appId.push(parseInt($(this).val(), 10));
      });

      if (appId.length) {
        rule.appId = appId;
      }
    }

    var requiredFields = [];

    $('.required-fields .required-field').each(function() {
      var column = $.trim($(this).find('[name="field"]').val());
      var value = $.trim($(this).find('[name="value"]').val());
      var operationType = $(this).find('select').val();

      if (!column) {
        return;
      }

      // Ensure multiple fields for the same column name are skipped
      if (_.find(requiredFields, function(field) {
        if (typeof field === 'string') {
          return field === column;
        }

        return Object.keys(field)[0] === column;
      })) {
        return;
      }

      if (operationType === 'required') {
        return requiredFields.push(column);
      }

      try {
        Handlebars.compile(value)();
      } catch (err) {
        error = 'The value for the required field "' + column + '" is not a valid Handlebars expression.';
      }

      var field = {};
      var query = {};

      query[operationType] = value;
      field[column] = query;

      requiredFields.push(field);
    });

    if (requiredFields.length) {
      rule.require = requiredFields;
    }

    var exclude = _.compact($('input[name="exclude"]').val().split(',').map(column => column.trim()));

    if (columnsListMode === 'exclude') {
      if (exclude.length) {
        rule.exclude = exclude;
      }
    } else if (exclude.length) {
      rule.include = exclude;
    }
  }

  if (error) {
    return Fliplet.Modal.alert({ message: error });
  }

  $('[data-dismiss="modal"]').click();

  var isAddingRule = $('#configure-rule').find('.modal-title').text().indexOf('Add ') === 0;

  SecurityRules.put(currentDataSourceRules, currentFinalRules, rule, currentDataSourceRuleIndex, isAddingRule);
  currentDataSourceRuleIndex = undefined;

  if (rule.allow && rule.allow.tokens) {
    getFilteredSpecificTokenList();
  }

  markDataSourceRulesUIWithChanges();
});

$('body').on('click', '#save-rules', function(event) {
  event.preventDefault();
  updateDataSourceRules();
});

$('body').on('click', '[data-rule-delete]', function(event) {
  event.preventDefault();

  $('#specific-token-filter').addClass('hidden');

  var index = parseInt($(this).closest('tr').data('rule-index'), 10);

  if (selectedTokenId) {
    var deletedItem = filteredDataSources[index];

    filteredDataSources.splice(index, 1);
    currentDataSourceRules = currentDataSourceRules.filter(function(dataSourceRule) {
      return !_.isEqual(dataSourceRule, deletedItem);
    });
  } else {
    currentDataSourceRules.splice(index, 1);
  }

  selectedTokenId = '';
  markDataSourceRulesUIWithChanges();
});

$('body').on('click', '[data-toggle-status]', function(event) {
  event.preventDefault();

  var index = parseInt($(this).closest('tr').data('rule-index'), 10);
  var rule = currentDataSourceRules[index];

  rule.enabled = !rule.enabled;

  // Briefly show a UI feedback as the rule enables/disables
  $(this).find('i')
    .addClass('fa-spinner fa-pulse')
    .removeClass('fa-toggle-on fa-toggle-off');

  markDataSourceRulesUIWithChanges();
});

$('body').on('click', '[data-rule-edit]', function(event) {
  event.preventDefault();

  currentDataSourceRuleIndex = parseInt($(this).closest('tr').data('rule-index'), 10);

  var rule = currentDataSourceRules[currentDataSourceRuleIndex];
  var $modal = $('#configure-rule');

  if (rule.exclude) {
    columnsListMode = 'exclude';
  } else {
    columnsListMode = 'include';
  }

  $('#' + columnsListMode).prop('checked', true);

  $modal.find('.modal-title').text('Edit security rule');
  $modal.find('[data-save-rule]').text('Confirm');

  configureAddRuleUI(rule);
  showModal($modal);
});

function showModal($modal) {
  $modal.on('shown.bs.modal', function() {
    customRuleEditor.refresh();
  });

  $modal.modal();
}

function markDataSourceRulesUIWithChanges() {
  $('#save-rules').removeClass('hidden');

  // Refresh UI
  $('#show-access-rules').click();
}

function updateDataSourceRules() {
  var $saveButton = $('#save-rules');
  var buttonLabel = $saveButton.html();

  // Never write rules before the open data source's own rules have loaded
  if (!accessRulesLoaded) {
    return Promise.resolve();
  }

  $saveButton.html('Saving...').addClass('disabled');

  return Fliplet.DataSources.update(currentDataSourceId, {
    accessRules: currentDataSourceRules
  }).then(function() {
    $saveButton.html(buttonLabel).removeClass('disabled').addClass('hidden');

    Fliplet.Modal.alert({
      message: 'Your changes have been applied to all affected projects.'
    });
  }).catch(function(error) {
    $saveButton.html(buttonLabel).removeClass('disabled');

    Fliplet.Modal.alert({
      title: 'Cannot update security rules',
      message: Fliplet.parseError(error)
    });
  });
}

Fliplet().then(function() {
  if (widgetData.context === 'overlay') {
    // Enter data source when the provider starts if ID exists
    $('.save-btn, .data-save-status').addClass('hidden');
    browseDataSource(widgetData.dataSourceId);
  } else {
    getDataSources();
  }
});

$('[data-cancel]').click(function(event) {
  event.preventDefault();

  $('[data-dismiss="modal"]').click();
});
