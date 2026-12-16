const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../js/interface.js'), 'utf8');

async function loadSettings(storedName) {
  const updates = [];
  const alerts = [];
  const fields = new Map();
  const nameData = new Map();
  let submit;
  let name = '';
  let online = false;
  let heading = storedName;
  let entriesOpened = 0;
  let saveDisabled = false;
  let save = () => Promise.resolve();

  const inert = {
    addClass: () => inert,
    removeClass: () => inert,
    html: () => inert,
    on: () => inert,
    trigger: () => inert,
    click: () => inert,
    text: () => inert
  };

  const nameField = {
    data(key, value) {
      if (arguments.length === 1) {
        return nameData.get(key);
      }

      nameData.set(key, value);

      return nameField;
    },
    val(value) {
      if (arguments.length === 0) {
        return name;
      }

      name = value;

      return nameField;
    },
    parents: () => inert
  };

  fields.set('#app', {
    on(event, selector, handler) {
      if (event === 'submit' && selector === 'form[data-settings]') {
        submit = handler;
      }

      return this;
    }
  });
  fields.set('form[data-settings]', {
    find(selector) {
      return selector === '#name' || selector === '[name="name"]' ? nameField : inert;
    }
  });
  fields.set('#bundle-online', {
    is: () => online,
    prop(key, value) {
      assert.equal(key, 'checked');
      online = value;
    }
  });
  fields.set('[save-settings]', {
    prop(key, value) {
      assert.equal(key, 'disabled');

      if (arguments.length === 1) {
        return saveDisabled;
      }

      saveDisabled = value;
    }
  });
  fields.set('.editing-data-source-name', {
    text: value => { heading = value; }
  });
  fields.set('[aria-controls="entries"]', {
    click: () => { entriesOpened += 1; }
  });

  // Suppress unrelated startup work while registering the real widget handlers.
  const Fliplet = Object.assign(() => new Promise(() => {}), {
    Apps: { get: () => new Promise(() => {}) },
    API: { request: () => new Promise(() => {}) },
    Registry: { get: () => [] },
    Widget: { getDefaultId: () => 1, getData: () => ({}), onSaveRequest: () => {} },
    Modal: { alert: options => alerts.push(options.message) },
    Error: { isHandled: () => false },
    parseError: error => error.message,
    DataSources: {
      getById: async id => ({ id, name: storedName, bundle: false, definition: { label: 'Directory' }, hooks: [] }),
      update(payload) {
        updates.push(JSON.parse(JSON.stringify(payload)));

        return save();
      }
    }
  });
  const context = vm.createContext({
    $: selector => fields.get(selector) || inert,
    _: { escape: text => text },
    Fliplet,
    CodeMirror: {
      fromTextArea() {
        let value;

        return {
          getValue: () => value,
          setValue: newValue => { value = newValue; }
        };
      }
    },
    Handlebars: { registerHelper: () => {} },
    navigator: { language: 'en' },
    window: { addEventListener: () => {} }
  });

  vm.runInContext(source, context);
  context.currentDataSourceId = 46;
  await context.fetchCurrentDataSourceDetails();

  const settings = {
    updates,
    alerts,
    name: () => name,
    heading: () => heading,
    entriesOpened: () => entriesOpened,
    saveDisabled: () => saveDisabled,
    enableOffline: () => { online = false; },
    editName: value => { name = value; },
    respondWith: handler => { save = handler; },
    async submit() {
      submit({ preventDefault() {} });
      await new Promise(resolve => setImmediate(resolve));
    }
  };

  return settings;
}

test('offline settings omit an untouched legacy name and preserve its spacing', async function() {
  const widget = await loadSettings(' Directory ');

  widget.enableOffline();
  await widget.submit();

  assert.deepEqual(widget.updates, [
    { id: 46, bundle: true, definition: { label: 'Directory' }, hooks: [] }
  ]);
  assert.equal(widget.name(), ' Directory ');
  assert.equal(widget.heading(), ' Directory ');
  assert.equal(widget.entriesOpened(), 1);
});

test('a rejected rename remains editable and can be retried before subsequent saves omit the name', async function() {
  const widget = await loadSettings(' Directory ');

  widget.editName('  New directory  ');
  widget.respondWith(() => Promise.reject(new Error('Choose a different name.')));
  await widget.submit();

  assert.equal(widget.updates[0].name, 'New directory');
  assert.deepEqual(widget.alerts, ['Choose a different name.']);
  assert.equal(widget.name(), '  New directory  ');
  assert.equal(widget.heading(), ' Directory ');
  assert.equal(widget.entriesOpened(), 0);
  assert.equal(widget.saveDisabled(), false);

  widget.respondWith(() => Promise.resolve());
  await widget.submit();
  await widget.submit();

  assert.equal(widget.updates[1].name, 'New directory');
  assert.equal(Object.hasOwn(widget.updates[2], 'name'), false);
  assert.equal(widget.name(), 'New directory');
  assert.equal(widget.heading(), 'New directory');
  assert.equal(widget.entriesOpened(), 2);
});

test('a successful rename keeps a newer edit in the settings field', async function() {
  const widget = await loadSettings('Directory');
  let completeSave;

  widget.editName('First name');
  widget.respondWith(() => new Promise(resolve => { completeSave = resolve; }));
  await widget.submit();
  widget.editName('Second name');
  completeSave();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(widget.name(), 'Second name');
  assert.equal(widget.heading(), 'First name');
  assert.equal(widget.entriesOpened(), 0);
  widget.respondWith(() => Promise.resolve());
  await widget.submit();

  assert.equal(widget.updates[1].name, 'Second name');
  assert.equal(widget.heading(), 'Second name');
});

test('a rename blocks overlapping submits and a later save can restore the original name', async function() {
  const widget = await loadSettings('Original');
  let completeSave;
  const pendingSave = new Promise(resolve => { completeSave = resolve; });

  widget.editName('New name');
  widget.respondWith(() => pendingSave);
  await widget.submit();
  widget.editName('Original');
  await widget.submit();

  assert.equal(widget.updates.length, 1);
  assert.equal(widget.updates[0].name, 'New name');
  assert.equal(widget.saveDisabled(), true);

  completeSave();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(widget.saveDisabled(), false);
  assert.equal(widget.entriesOpened(), 0);
  assert.equal(widget.name(), 'Original');
  assert.equal(widget.heading(), 'New name');

  widget.respondWith(() => Promise.resolve());
  await widget.submit();

  assert.equal(widget.updates.length, 2);
  assert.equal(widget.updates[1].name, 'Original');
  assert.equal(widget.entriesOpened(), 1);
  assert.equal(widget.heading(), 'Original');
});
