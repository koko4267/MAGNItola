/**
 * Application Entry Point & Event Coordinator
 */

let quoteInterval = null;
let defaultDownloadFolder = '';
window.currentQuoteIndex = 0;

function updateSavePathDisplay() {
  const saveFolderPath = document.getElementById('saveFolderPath');
  const saveLocationInfo = document.getElementById('saveLocationInfo');
  const downloadFolder = localStorage.getItem('magnitola_save_folder') || defaultDownloadFolder;
  const isDriveRoot = /^[a-z]:[\\/]*$/i.test(downloadFolder);
  const folderName = isDriveRoot
    ? downloadFolder
    : downloadFolder
        .split(/[\\/]+/)
        .filter(Boolean)
        .at(-1);
  const display = folderName || downloadFolder || window.L?.saveFolderDefault || 'Downloads';

  if (saveFolderPath) saveFolderPath.textContent = display;
  if (saveLocationInfo) saveLocationInfo.title = downloadFolder;
}

function checkQuoteVisibility() {
  const inputUrl = document.getElementById('inputUrl');
  const quoteDisplay = document.getElementById('quoteDisplay');
  if (!inputUrl || !quoteDisplay) return;

  if (inputUrl.value.trim().length > 0 || window.isDownloading()) {
    quoteDisplay.style.display = 'block';
    const quoteList = window.L?.quotes || [];
    const q = quoteList[window.currentQuoteIndex] || 'God invented computers';
    quoteDisplay.textContent = `💬 «${q}»`;
  } else {
    quoteDisplay.style.display = 'none';
  }
}

function startQuoteRotation() {
  stopQuoteRotation();
  checkQuoteVisibility();
  quoteInterval = setInterval(() => {
    const count = window.L.quotes?.length;
    if (count) window.currentQuoteIndex = (window.currentQuoteIndex + 1) % count;
    checkQuoteVisibility();
  }, window.APP_CONFIG?.QUOTE_ROTATION_INTERVAL_MS || 2000);
}

function stopQuoteRotation() {
  if (quoteInterval) {
    clearInterval(quoteInterval);
    quoteInterval = null;
  }
}

window.updateSavePathDisplay = updateSavePathDisplay;
window.checkQuoteVisibility = checkQuoteVisibility;
window.startQuoteRotation = startQuoteRotation;
window.stopQuoteRotation = stopQuoteRotation;

window.addEventListener('DOMContentLoaded', () => {
  const api = window.electronAPI;
  const inputUrl = document.getElementById('inputUrl');
  const stopButton = document.getElementById('btnStopDownload');

  window.initPlayerListeners?.();
  window.setLanguage?.();
  const savedFolder = localStorage.getItem('magnitola_save_folder');
  if (savedFolder) {
    window.scanAndLoadLibrary(savedFolder);
  } else {
    api
      ?.getDefaultDownloadsFolder()
      .then((folder) => {
        if (!folder || localStorage.getItem('magnitola_save_folder')) return;
        defaultDownloadFolder = folder;
        updateSavePathDisplay();
        window.scanAndLoadLibrary(folder);
      })
      .catch((error) => console.warn('Default download folder unavailable:', error));
  }

  document.getElementById('btnToggleLang').addEventListener('click', () => {
    window.setLanguage(document.documentElement.lang === 'ru' ? 'en' : 'ru');
  });

  document.getElementById('btnBrowseFolder').addEventListener('click', async () => {
    try {
      const selected = await api?.selectFolder();
      if (!selected) return;
      localStorage.setItem('magnitola_save_folder', selected);
      updateSavePathDisplay();
      window.scanAndLoadLibrary(selected);
    } catch (error) {
      console.error('Folder picker error:', error);
    }
  });

  function onUrlInput() {
    window.showInputError('');
    checkQuoteVisibility();
  }
  document.getElementById('btnPaste').addEventListener('click', async () => {
    try {
      const text = await api?.readClipboard();
      if (text) {
        inputUrl.value = text;
        onUrlInput();
      }
    } catch {
      inputUrl.focus();
    }
  });

  inputUrl.addEventListener('input', onUrlInput);
  inputUrl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) window.startDownloadFlow();
  });
  document.getElementById('btnStartDownload').addEventListener('click', window.startDownloadFlow);
  stopButton.addEventListener('click', () => {
    window.stopDownload();
    stopButton.disabled = true;
  });
});
