// What Budget takes from IronCalc (the engine that reads and writes .xlsx, and its grid) and from React, which the grid needs.
import initWasm from "@ironcalc/wasm";
import "@ironcalc/workbook/style.css";
export { createElement, createRef } from "react";
export { createRoot } from "react-dom/client";
export { flushSync } from "react-dom";
export { IronCalc, Model, init, darkThemeVariables } from "@ironcalc/workbook";
/** Starts the engine on the bytes of engine.wasm. */
export const start = (bytes) => initWasm({ module_or_path: bytes });
