import { app, BrowserWindow, dialog, safeStorage, shell } from 'electron';
import path from 'node:path';
import type { HostAdapter } from '../backend/core/host';
import { notify, setLaunchAtStartup, showWindow } from './desktop';
import { createGlobalKeys } from './global-keys';
import { setOverlayVisible } from './overlay';
import { openReaderWindow } from './reader-windows';
import { getShellIntegration, setShellIntegration } from './shell-integration';

/** Electron implementation of the backend's HostAdapter. */
export function createElectronHost(): HostAdapter {
  const parent = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  return {
    openPath: async (target) => {
      const error = await shell.openPath(target);
      if (error) throw new Error(error);
    },
    showItemInFolder: (target) => shell.showItemInFolder(target),
    trashItem: (target) => shell.trashItem(target),
    // v0.53.0: shell.trashItem never deletes for good (Chromium aborts an item it cannot recycle).
    recycleBin: true,
    selectFolder: async ({ title, defaultPath }) => {
      const window = parent();
      const options: Electron.OpenDialogOptions = {
        title,
        defaultPath,
        properties: ['openDirectory', 'createDirectory'],
      };
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    selectFiles: async ({ title, filters, multiple }) => {
      const window = parent();
      const options: Electron.OpenDialogOptions = {
        title,
        filters,
        properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      };
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? [] : result.filePaths;
    },
    selectSaveFile: async ({ title, defaultPath, filters }) => {
      const window = parent();
      const options: Electron.SaveDialogOptions = {
        title,
        defaultPath,
        filters,
        // Windows and macOS ask before replacing a file anyway; Linux only with this.
        properties: ['showOverwriteConfirmation'],
      };
      const result = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options);
      return result.canceled ? null : (result.filePath ?? null);
    },
    getDefaultOutputRoot: () => path.join(app.getPath('videos'), 'ToolBox'),
    // v0.52.0: Windows' own answer (SHGetKnownFolderPath): a folder redirected to OneDrive included.
    knownFolder: (name) => {
      try {
        return app.getPath(name);
      } catch {
        return null;
      }
    },
    relaunch: () => {
      app.relaunch();
      app.quit();
    },
    openExternal: (url) => {
      // Only web pages: never a local file or a custom protocol.
      if (!/^https?:\/\//.test(url)) return Promise.reject(new Error('Adresse web attendue'));
      return shell.openExternal(url);
    },
    notify,
    setLaunchAtStartup,
    showWindow,
    setOverlayVisible,
    openWindow: (route, options) => openReaderWindow(route, options.title),
    ...(process.platform === 'win32'
      ? { shellIntegration: { get: getShellIntegration, set: setShellIntegration } }
      : {}),
    globalKeys: createGlobalKeys(),
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (plainText) => safeStorage.encryptString(plainText),
    decryptString: (encrypted) => safeStorage.decryptString(encrypted),
  };
}
