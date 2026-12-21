import path from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import { defaultEngine, engineCalls } from "@heyanurai/voice/node";

// The speech models run here, in the main process, never in the window.
const engine = defaultEngine();
const calls = engineCalls(() => engine);

// Every engine call the window makes. "set" can switch voice off, which removes the models'
// files: keep it from the window.
ipcMain.handle("voice", (_event, name, args) =>
  name === "set" || !Object.hasOwn(calls, name) ? null : calls[name](args),
);

app.whenReady().then(() => {
  void engine.setOn(true); // fetches the models on first use, behind the app
  const window = new BrowserWindow({
    width: 640,
    height: 520,
    webPreferences: { preload: path.join(import.meta.dirname, "preload.cjs") },
  });
  void window.loadFile("index.html");
});

app.on("window-all-closed", async () => {
  await engine.close(); // lets go of the models; their files stay for the next run
  app.quit();
});
