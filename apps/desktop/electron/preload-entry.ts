import {
  exposeKveriaPreloadBridge,
  type ContextBridgeLike,
  type IpcRendererLike,
  type WebUtilsLike,
} from "./preload.ts";

declare const require: (specifier: string) => {
  readonly contextBridge: ContextBridgeLike;
  readonly ipcRenderer: IpcRendererLike;
  readonly webUtils?: WebUtilsLike;
};

const electronPreload = require("electron");
exposeKveriaPreloadBridge(
  electronPreload.contextBridge,
  electronPreload.ipcRenderer,
  "kveria",
  electronPreload.webUtils,
);
