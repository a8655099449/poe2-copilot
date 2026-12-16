import type {
  DesktopInstallerState,
  DesktopUpdate,
  DesktopUpdateBridge,
  ToolResult,
} from "@poe2-copilot/contracts";

import electron = require("electron");

const { contextBridge, ipcRenderer } = electron;
const bridge: DesktopUpdateBridge = {
  getState: () => ipcRenderer.invoke("poe2-update:get-state"),
  getSkippedVersions: () => ipcRenderer.invoke("poe2-update:get-skipped-versions"),
  skipVersion: (version) => ipcRenderer.invoke("poe2-update:skip-version", version),
  subscribeCheck(listener) {
    const receive = (_event: Electron.IpcRendererEvent, result: ToolResult<DesktopUpdate>) => {
      listener(result);
    };
    ipcRenderer.on("poe2-update:check-result", receive);
    return () => ipcRenderer.removeListener("poe2-update:check-result", receive);
  },
  download: (version) => ipcRenderer.invoke("poe2-update:download", version),
  cancel: () => ipcRenderer.invoke("poe2-update:cancel"),
  install: (version) => ipcRenderer.invoke("poe2-update:install", version),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, state: DesktopInstallerState) => {
      listener(state);
    };
    ipcRenderer.on("poe2-update:state", receive);
    return () => ipcRenderer.removeListener("poe2-update:state", receive);
  },
};
contextBridge.exposeInMainWorld("poe2Updates", bridge);
