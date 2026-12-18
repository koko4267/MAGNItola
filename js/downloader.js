let activeJob = null;
let outcome = null;
let stage = null;
let inputError = '';
let downloadQueue = [];
let completedCount = 0;

// Render download queue
function getQueueStatuses() {
  const L = window.L || {};
  return {
    wait: { text: L.queueStatusWait || 'WAIT', title: '' },
    down: { text: L.queueStatusDown || 'DOWN', title: '' },
    done: { text: L.queueStatusDone || 'DONE', title: L.saved || 'Saved' },
    skip: { text: L.queueStatusSkip || 'SKIP', title: L.alreadyExists || 'Already exists' },
    fail: { text: L.queueStatusFail || 'FAIL', title: L.failed || 'Download failed' },
    drm: { text: L.queueStatusDrm || 'DRM', title: L.drmProtected || 'Protected by DRM (SoundCloud Go+)' }
  };
}

const QUEUE_GROUP_SIZE = 64;

function renderDownloadQueue(tracks) {
  // Retain only the fields needed to redraw the queue after the job finishes.
  downloadQueue = tracks.map(({ title, user }) => ({ title, artist: user?.username, status: 'wait', reason: '' }));
  completedCount = 0;
  const total = downloadQueue.length;
  const queueList = document.getElementById('queueListContainer');
  document.getElementById('queueHeaderCount').textContent = `0/${total}`;
  queueList.replaceChildren();
  if (!total) return;
  const fragment = document.createDocumentFragment();
  const waiting = getQueueStatuses().wait;
  let group = fragment;

  for (let i = 0; i < total; i++) {
    const { title, artist } = downloadQueue[i];
    if (total > 2 * QUEUE_GROUP_SIZE && i % QUEUE_GROUP_SIZE === 0) {
      group = document.createElement('div');
      group.className = 'queue-row-group';
      group.style.setProperty('--queue-rows', Math.min(QUEUE_GROUP_SIZE, total - i));
      fragment.appendChild(group);
    }

    const row = document.createElement('div');
    row.className = 'queue-item-row';
    row.id = `queueItem-${i}`;

    const statusBadge = document.createElement('span');
    statusBadge.className = 'queue-item-status queue-status-wait';
    statusBadge.textContent = waiting.text;

    const titleEl = document.createElement('span');
    titleEl.className = 'queue-item-title';
    titleEl.textContent = title || window.L?.untitled || 'Untitled';

    const artistEl = document.createElement('span');
    artistEl.className = 'queue-item-artist';
    artistEl.textContent = artist || window.L?.defaultArtist || 'MAGNItola';

    row.appendChild(statusBadge);
    row.appendChild(titleEl);
    row.appendChild(artistEl);
    group.appendChild(row);
  }
  queueList.appendChild(fragment);
}

function updateGroupErrors(group, delta) {
  if (group?.className !== 'queue-row-group' || !delta) return;
  const errors = Number(group.style.getPropertyValue('--queue-errors')) + delta;
  group.style.setProperty('--queue-errors', errors);
}

function refreshQueueLanguage() {
  const statuses = getQueueStatuses();
  let activeRow;
  for (let i = 0; i < downloadQueue.length; i++) {
    const { title, artist, status, reason } = downloadQueue[i];
    const row = document.getElementById(`queueItem-${i}`);
    const badge = row.firstElementChild;
    const info = statuses[status];
    badge.firstChild.data = info.text;
    if (info.title) badge.title = info.title;
    if (!title) row.children[1].textContent = window.L.untitled;
    if (!artist) row.children[2].textContent = window.L.defaultArtist;
    if (status === 'fail') renderReason(row, status, reason);
    if (status === 'down') activeRow = row;
  }
  activeRow?.scrollIntoView({ block: 'nearest' });
}

function updateQueueItemStatus(index, status, reason = '') {
  const item = downloadQueue[index];
  const isComplete = (value) => value !== 'wait' && value !== 'down';
  completedCount += Number(isComplete(status)) - Number(isComplete(item.status));
  const previousStatus = item.status;
  item.status = status;
  item.reason = reason;
  const row = document.getElementById(`queueItem-${index}`);
  if (row) {
    updateGroupErrors(row.parentElement, Number(status === 'fail') - Number(previousStatus === 'fail'));
    const badge = row.querySelector('.queue-item-status');
    if (badge) {
      badge.className = `queue-item-status queue-status-${status}`;
      const statusInfo = getQueueStatuses()[status];
      badge.textContent = statusInfo.text;
      badge.title = statusInfo.title || '';
    }
    renderReason(row, status, reason);
    if (status === 'down') {
      row.scrollIntoView({ block: 'nearest' });
    }
  }

  const queueCounter = document.getElementById('queueHeaderCount');
  if (queueCounter) {
    queueCounter.textContent = `${completedCount}/${downloadQueue.length}`;
  }
}

function setDownloadProgress(pct) {
  const clamped = Math.max(0, Math.min(100, pct));
  const fill = document.getElementById('trackProgressFill');
  // Match the 7px bar and 2px divider in .progress-fill.
  const cellWidth = 9;
  const trackWidth = document.querySelector('.progress-track')?.clientWidth || 0;
  if (clamped > 0 && clamped < 100 && trackWidth > cellWidth) {
    const cells = Math.floor(trackWidth / cellWidth);
    const filled = Math.max(1, Math.floor((clamped / 100) * cells));
    fill.style.width = `${filled * cellWidth}px`;
  } else {
    fill.style.width = `${clamped}%`;
  }

  const label = `${Math.round(clamped)}%`;
  const text = document.getElementById('trackProgressText');
  if (text.textContent !== label) text.textContent = label;
}

function renderReason(row, status, reasonText) {
  row.querySelector('.queue-reason')?.remove();
  if (status !== 'fail') return;
  const reason = document.createElement('span');
  reason.className = 'queue-reason';
  reason.textContent = Object.hasOwn(window.L, reasonText) ? window.L[reasonText] : reasonText || window.L.noStream;
  row.appendChild(reason);
}

function showInputError(message) {
  inputError = message;
  if (Object.hasOwn(window.L, message)) message = window.L[message];
  document.getElementById('inputError').textContent = message;
  document.getElementById('inputUrl').setAttribute('aria-invalid', String(Boolean(message)));
}

function showTrackNumber(number) {
  document.getElementById('downloadCounterStats').textContent =
    `${window.L.trackPrefix} ${number} ${window.L.fromWord} ${downloadQueue.length}`;
}

function renderSummary() {
  showInputError(inputError);
  const title = document.getElementById('currentTrackTitle');
  document.getElementById('lblCurrentStatus').textContent = window.L[stage || 'currentStatus'];
  if (activeJob && downloadQueue.length) {
    showTrackNumber(Math.min(completedCount + 1, downloadQueue.length));
    return;
  }
  title.textContent = window.L[outcome || stage || 'waitingInput'];
  document.getElementById('currentTrackArtist').textContent = window.L.defaultArtist;
  document.getElementById('downloadSizeStats').textContent = '';
  document.getElementById('downloadSpeedStats').textContent = '';
  if (!outcome) {
    document.getElementById('downloadCounterStats').textContent = '';
    return;
  }
  const counts = { done: 0, skip: 0, fail: 0, drm: 0, wait: 0, down: 0 };
  for (const { status } of downloadQueue) counts[status]++;
  document.getElementById('downloadCounterStats').textContent = [
    window.L.saved + ' ' + counts.done,
    window.L.alreadyExists + ' ' + counts.skip,
    window.L.errors + ' ' + (counts.fail + counts.drm)
  ].join(' · ');
}

function reportTrack(index, update) {
  if (update.status) updateQueueItemStatus(index, update.status, update.reason);
  if (update.progress !== undefined) setDownloadProgress(update.progress);
  if (update.stage) {
    stage = update.stage;
    document.getElementById('lblCurrentStatus').textContent = window.L[stage];
  }
  for (const [key, id] of Object.entries({
    title: 'currentTrackTitle',
    artist: 'currentTrackArtist',
    speed: 'downloadSpeedStats',
    size: 'downloadSizeStats'
  })) {
    if (update[key] !== undefined) document.getElementById(id).textContent = update[key];
  }
  if ('artwork' in update) setDownloadArtwork(update.artwork);
}

function setDownloadArtwork(artwork) {
  const img = document.getElementById('albumArtImg');
  const logo = document.getElementById('albumArtIcon');
  img.hidden = true;
  logo.hidden = false;
  img.onload = null;
  if (artwork) {
    img.onload = () => {
      img.hidden = false;
      logo.hidden = true;
    };
    img.src = artwork;
  } else {
    img.removeAttribute('src');
  }
}

function stopDownload() {
  activeJob?.abort();
}

function isDownloading() {
  return activeJob !== null;
}

async function startDownloadFlow() {
  if (activeJob) return;
  const inputUrl = document.getElementById('inputUrl');
  const btnStartDownload = document.getElementById('btnStartDownload');
  const btnStopDownload = document.getElementById('btnStopDownload');

  const downloadFolder = localStorage.getItem('magnitola_save_folder') || '';
  const rawUrl = inputUrl.value.trim();
  if (!rawUrl) {
    showInputError('emptyUrlError');
    inputUrl.focus();
    return;
  }

  activeJob = new AbortController();
  const { signal } = activeJob;
  outcome = null;
  stage = 'resolvingUrl';
  inputError = '';
  renderDownloadQueue([]);
  renderSummary();
  setDownloadProgress(0);
  btnStartDownload.disabled = true;
  btnStopDownload.disabled = false;
  window.startQuoteRotation?.();

  try {
    const result = await window.resolveSoundCloudUrl(rawUrl, signal);
    signal.throwIfAborted();
    const queue = result?.tracks;
    if (!queue?.length) {
      showInputError('noTracksFound');
      outcome = 'failed';
      return;
    }

    renderDownloadQueue(queue);
    const targetDir = downloadFolder || (await window.electronAPI?.getDefaultDownloadsFolder?.());
    const total = queue.length;
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      showTrackNumber(i + 1);
      try {
        await window.downloadTrack(
          queue[i],
          i + 1,
          total,
          result.subFolder,
          { title: result.title },
          targetDir,
          signal,
          (update) => reportTrack(i, update)
        );
      } catch (error) {
        if (signal.aborted) throw error;
        updateQueueItemStatus(i, 'fail', error.message);
      }
    }

    outcome = 'finished';
  } catch (err) {
    outcome = 'failed';
    if (!signal.aborted) showInputError(err.message || window.L.failed);
  } finally {
    if (signal.aborted) {
      outcome = 'stopped';
      const index = downloadQueue.findIndex(({ status }) => status === 'down');
      if (index >= 0) updateQueueItemStatus(index, 'wait');
    }
    stage = null;
    activeJob = null;
    setDownloadArtwork(null);
    renderSummary();
    btnStartDownload.disabled = false;
    btnStopDownload.disabled = true;
    window.stopQuoteRotation?.();
    window.checkQuoteVisibility?.();
  }
}

Object.assign(window, {
  startDownloadFlow,
  stopDownload,
  isDownloading,
  renderDownloadQueue,
  refreshQueueLanguage,
  renderSummary,
  showInputError
});
