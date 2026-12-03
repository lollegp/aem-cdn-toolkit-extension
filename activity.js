import { secureStorage } from './storage.js';
const $ = (id) => document.getElementById(id);
let renderRevision = 0;
function status(text, error = false) {
  $('activityStatus').textContent = text;
  $('activityStatus').dataset.error = error;
}
function programIdentity(record) {
  return record.program || 'default';
}
function programLabel(record) {
  return (
    record.programName ||
    (record.program && record.program !== 'default'
      ? record.program
      : 'Default')
  );
}
function renderPrograms(records) {
  const picker = $('historyProgram');
  const selected = picker.value;
  const programs = new Map();
  for (const record of records) {
    if (
      record &&
      typeof record.state === 'string' &&
      !programs.has(programIdentity(record))
    )
      programs.set(programIdentity(record), programLabel(record));
  }
  picker.replaceChildren();
  const all = document.createElement('option');
  all.value = '';
  all.textContent = 'All programs';
  picker.append(all);
  for (const [id, name] of programs) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent =
      [...programs.values()].filter((label) => label === name).length > 1
        ? name + ' (' + id + ')'
        : name;
    picker.append(option);
  }
  picker.value = programs.has(selected) ? selected : '';
}
async function history() {
  const revision = ++renderRevision;
  try {
    const akamai = $('historyProvider').value === 'akamai';
    const key = akamai ? 'akamaiHistory' : 'purgeHistory';
    const records = (await chrome.storage.local.get(key))[key] || [];
    if (revision !== renderRevision) return;
    renderPrograms(records);
    $('history').replaceChildren();
    status('');
    if (!records.length) {
      $('history').textContent = 'No purge requests recorded.';
      return;
    }
    const search = $('historySearch').value.trim().toLowerCase();
    const filter = $('historyState').value;
    const programFilter = $('historyProgram').value;
    let displayed = 0;
    for (const record of records) {
      if (!record || typeof record.state !== 'string') continue;
      if (programFilter && programIdentity(record) !== programFilter) continue;
      const card = document.createElement('article');
      card.className = 'history-item';
      const title = document.createElement('strong');
      const interrupted =
        record.state === 'pending' &&
        Date.now() - Date.parse(record.startedAt) > 30000;
      const akamaiOK = akamai && record.state === 'accepted';
      const state = interrupted
        ? 'unknown'
        : akamaiOK
        ? 'succeeded'
        : record.state;
      if (filter && state !== filter) continue;
      if (
        search &&
        ![
          programLabel(record),
          record.service || 'publish',
          record.environment,
          record.country,
          record.target,
        ]
          .join(' ')
          .toLowerCase()
          .includes(search)
      )
        continue;
      displayed++;
      const icon =
        {
          succeeded: '✅',
          accepted: '📨',
          failed: '❌',
          pending: '⏳',
          unknown: '⚠️',
        }[state] || '⚠️';
      card.dataset.state = state;
      title.textContent =
        icon +
        ' ' +
        record.environment +
        ' · ' +
        record.country +
        ' · ' +
        (record.scope === 'all'
          ? akamai
            ? 'CP CODE'
            : 'ENTIRE ENVIRONMENT'
          : 'PAGE') +
        ' · ' +
        (interrupted
          ? 'UNKNOWN (request interrupted)'
          : akamaiOK
          ? 'OK (request accepted)'
          : state.toUpperCase());
      const badge = document.createElement('span');
      badge.className = 'program-badge';
      badge.textContent = 'Program: ' + programLabel(record);
      if (record.service === 'preview') badge.textContent += ' · Preview';
      badge.title = 'Program ID: ' + programIdentity(record);
      title.append(badge);
      card.append(title);
      const details = document.createElement('div');
      details.className = 'hint history-details';
      const rows = [
        ['Time: ', new Date(record.startedAt).toLocaleString()],
        [
          akamai
            ? record.mode === 'delete'
              ? 'Delete '
              : 'Invalidate '
            : 'PURGE ',
          record.target,
        ],
        ...(akamai ? [['Network: ', record.network]] : []),
        ...(record.forwardedHost
          ? [['X-Forwarded-Host: ', record.forwardedHost]]
          : []),
        ...(record.cdnMode
          ? [
              [
                'CDN setup: ',
                record.cdnMode === 'standard'
                  ? 'Standard Adobe CDN'
                  : 'BYO customer CDN',
              ],
            ]
          : []),
        ['Service: ', record.service === 'preview' ? 'Preview' : 'Publish'],
        ['Mode: ', record.mode],
      ];
      if (record.httpStatus) rows.push(['HTTP ', record.httpStatus]);
      if (record.purgeId) rows.push(['Provider request ID: ', record.purgeId]);
      rows.push(['Local request ID: ', record.id]);
      if (record.error) rows.push(['Error: ', record.error]);
      for (const [label, value] of rows) {
        const row = document.createElement('div');
        const heading = document.createElement('strong');
        heading.textContent = label;
        const content = document.createElement('span');
        content.textContent = String(value ?? '');
        row.append(heading);
        row.append(content);
        details.append(row);
      }
      if (typeof record.responseBody === 'string') {
        const response = document.createElement('details');
        response.className = 'response-log';
        const summary = document.createElement('summary');
        summary.textContent = 'Response body';
        const body = document.createElement('pre');
        body.textContent =
          record.responseBody ||
          (record.responseReadError
            ? 'Response body could not be read.'
            : '(Empty response body)');
        response.append(summary);
        response.append(body);
        details.append(response);
      }
      card.append(details);
      $('history').append(card);
    }
    if (!displayed)
      $('history').textContent = 'No requests match these filters.';
  } catch (error) {
    status(error.message, true);
  }
}
$('historySearch').addEventListener('input', history);
$('historyState').addEventListener('change', history);
$('historyProvider').addEventListener('change', history);
$('historyProgram').addEventListener('change', history);
$('refreshHistory').addEventListener('click', history);
$('clearHistory').addEventListener('click', async () => {
  try {
    const response = await chrome.runtime.sendMessage({
      action: 'clearHistory',
      provider: $('historyProvider').value,
    });
    if (!response?.ok)
      throw new Error(
        response?.text ||
          'Unable to clear activity. Reload the extension and try again.',
      );
    await history();
  } catch (error) {
    status(error.message, true);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.purgeHistory || changes.akamaiHistory))
    return history();
});
try {
  await secureStorage();
  await history();
} catch (error) {
  status(error.message, true);
}
