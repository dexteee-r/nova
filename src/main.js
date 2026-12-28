const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const kie = require('./kie');
const plan = require('./plan');

let win;

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch {
    return {};
  }
}
function saveConfig(cfg) {
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), 'utf8');
}
function defaultOutputDir() {
  return path.join(app.getPath('pictures'), 'Nova');
}
function outputsDir() {
  const cfg = loadConfig();
  const dir = cfg.outputDir || defaultOutputDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 960,
    minHeight: 660,
    title: 'Nova',
    backgroundColor: '#0a0a0b',
    // Barre de titre masquée + overlay : la barre native fusionne avec l'en-tête
    // de l'appli (plus de "trait" qui sépare les deux).
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0a0a0b',
      symbolColor: '#ededed',
      height: 46,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  // Un fichier lâché à côté de la zone prévue ne doit pas remplacer l'appli.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

function progress(msg) {
  if (win && !win.isDestroyed()) win.webContents.send('progress', msg);
}

// ---------- IPC ----------
ipcMain.handle('getSettings', () => {
  const cfg = loadConfig();
  return {
    hasKey: !!cfg.apiKey,
    outputDir: cfg.outputDir || defaultOutputDir(),
  };
});

ipcMain.handle('setApiKey', (_e, key) => {
  const cfg = loadConfig();
  cfg.apiKey = (key || '').trim();
  saveConfig(cfg);
  return { ok: true };
});

ipcMain.handle('chooseOutputDir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  const cfg = loadConfig();
  cfg.outputDir = r.filePaths[0];
  saveConfig(cfg);
  return { dir: r.filePaths[0] };
});

ipcMain.handle('openOutputs', () => {
  shell.openPath(outputsDir());
  return { ok: true };
});

function extFromUrl(url, fallback) {
  const clean = url.split('?')[0];
  const m = clean.match(/\.(\w{2,4})$/);
  return m ? m[1] : fallback;
}

const MINUTE = 60 * 1000;

// req = { output, role, prompt, refs, options, mask } ; voir plan.js
ipcMain.handle('generate', async (_e, req) => {
  const { apiKey } = loadConfig();
  if (!apiKey) throw new Error('Aucune clé API kie enregistrée. Ouvre les réglages et colle ta clé.');
  if (!req || (plan.needsPrompt(req) && !(req.prompt || '').trim())) throw new Error('Écris d\'abord une description de ce que tu veux.');
  const problem = plan.validate(req);
  if (problem) throw new Error(problem);

  const mode = plan.modeOf(req);
  if (mode === 'img-mask' && !req.mask) throw new Error('Peins d\'abord la zone à modifier.');

  // 1. Envoi des références (l'ordre des images compte : début puis fin)
  const urls = { images: [] };
  const video = plan.videos(req)[0];
  const files = plan.images(req);
  const total = files.length + (video && !video.youtube ? 1 : 0) + (mode === 'img-mask' ? 1 : 0);
  let sent = 0;
  const step = () => progress(`Envoi des références (${++sent}/${total})…`);
  for (const f of files) {
    step();
    urls.images.push(await kie.uploadFile(apiKey, f.path));
  }
  if (video && video.youtube) urls.video = video.youtube;
  else if (video) {
    step();
    urls.video = await kie.uploadFile(apiKey, video.path);
  }
  if (mode === 'img-mask') {
    step();
    urls.mask = await kie.uploadBuffer(apiKey, Buffer.from(req.mask), 'png');
  }

  // 2. Génération
  progress('Création de la tâche…');
  const { model, input } = plan.buildTask(req, urls);
  const taskId = await kie.createTask(apiKey, model, input);
  const started = Date.now();
  const { urls: results } = await kie.waitForResult(apiKey, taskId, {
    // Large exprès : abandonner trop tôt ferait perdre une génération déjà payée.
    timeoutMs: (req.output === 'image' && !video ? 8 : 20) * MINUTE,
    onPoll: (state) => {
      const label = { waiting: 'En attente', queuing: 'Dans la file', generating: 'Génération en cours' }[state] || 'En cours';
      progress(`${label}… ${Math.round((Date.now() - started) / 1000)} s`);
    },
  });

  // 3. Enregistrement
  const url = results[0];
  const ext = extFromUrl(url, req.output === 'image' ? 'png' : 'mp4');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dest = path.join(outputsDir(), `${mode}-${stamp}.${ext}`);
  progress('Enregistrement…');
  await kie.downloadTo(url, dest);
  return { localPath: dest, remoteUrl: url, kind: req.output, label: plan.labelOf(req) };
});
