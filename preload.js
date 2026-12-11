const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getDefaultDownloadsFolder: () => ipcRenderer.invoke('get-default-downloads'),
  listAnimations: () => ipcRenderer.invoke('list-animations'),
  readAnimationGif: (name) => ipcRenderer.invoke('read-animation-gif', name),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  saveTrack: (payload) => ipcRenderer.invoke('save-track', payload),
  scanLibrary: (folder) => ipcRenderer.invoke('scan-library', folder),
  setPlayingTrack: (filePath) => ipcRenderer.send('set-playing-track', filePath),
  readClipboard: () => ipcRenderer.invoke('read-clipboard'),
  checkFileExists: (payload) => ipcRenderer.invoke('check-file-exists', payload),
  readTrackCover: (filePath) => ipcRenderer.invoke('read-track-cover', filePath),
  cancelClientRefresh: () => ipcRenderer.send('cancel-client-refresh'),
  refreshSoundCloudClientId: () => ipcRenderer.invoke('refresh-soundcloud-client-id')
});
