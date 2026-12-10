import {
  exposeKveriaPreloadBridge,
  type ContextBridgeLike,
  type IpcRendererLike,
} from "./preload.ts";

declare const require: (specifier: string) => {
  readonly contextBridge: ContextBridgeLike;
  readonly ipcRenderer: IpcRendererLike;
};

const electronPreload = require("electron");
exposeKveriaPreloadBridge(
  electronPreload.contextBridge,
  electronPreload.ipcRenderer,
  "kveria",
);
