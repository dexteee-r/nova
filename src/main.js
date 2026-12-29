const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { randomUUID } = require('crypto');
const kie = require('./kie');
const plan = require('./plan');
const { cutVideo } = require('./cut');
const { openHistory, writeJson } = require('./history');

let win;
let history;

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
  writeJson(configPath(), cfg);
}

// La clé est chiffrée par Windows pour ce compte : illisible si le fichier est copié ailleurs.
async function getKey() {
  const cfg = loadConfig();
  if (!cfg.apiKeyEncrypted) return cfg.apiKey || '';
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(cfg.apiKeyEncrypted, 'base64'))).result;
  } catch {
    return ''; // réglages venus d'un autre PC : il faut recoller la clé
  }
}
async function setKey(key) {
  let sealed = null;
  if (key && await safeStorage.isAsyncEncryptionAvailable()) {
    sealed = await safeStorage.encryptStringAsync(key);
    if ((await safeStorage.decryptStringAsync(sealed)).result !== key) sealed = null; // relue avant d'effacer la clé en clair
  }
  const { apiKey, apiKeyEncrypted, ...cfg } = loadConfig();
  if (sealed) cfg.apiKeyEncrypted = sealed.toString('base64');
  else if (key) cfg.apiKey = key;
  saveConfig(cfg);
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

// Deux Nova ouvertes écriraient dans le même historique : la 2e montre la fenêtre de la 1re.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(async () => {
  history = openHistory(path.join(app.getPath('userData'), 'history.json'));
  const { apiKey } = loadConfig();
  if (apiKey) await setKey(apiKey).catch(() => {}); // clé en clair d'une version avant 1.3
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
ipcMain.handle('getSettings', async () => {
  const cfg = loadConfig();
  return {
    hasKey: !!(await getKey()),
    outputDir: cfg.outputDir || defaultOutputDir(),
  };
});

ipcMain.handle('setApiKey', async (_e, key) => {
  await setKey((key || '').trim());
  return { ok: true };
});

ipcMain.handle('getBalance', async () => {
  const apiKey = await getKey();
  if (!apiKey) return { noKey: true };
  try {
    return { credits: await kie.getCredits(apiKey) };
  } catch (e) {
    return { badKey: !!e.badKey, error: e.message };
  }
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

// ---------- créations ----------
const active = new Set(); // tâches suivies en ce moment

const creations = () => history.list(outputsDir());
const find = (id) => creations().find((e) => e.id === id);

// Un fichier du disque, tel que l'interface s'en sert (aperçu et référence).
const fileInfo = (file) => ({
  name: path.basename(file), ext: path.extname(file).slice(1).toLowerCase(), path: file, size: fs.statSync(file).size, url: pathToFileURL(file).href,
});

ipcMain.handle('listCreations', () => creations().slice(0, 100).map((e) => ({
  id: e.id, status: e.status, kind: e.kind, label: e.label, createdAt: e.createdAt, problem: e.problem,
  prompt: e.request ? e.request.prompt : '', canRepeat: !!e.request, active: active.has(e.id),
  file: e.status === 'done' ? fileInfo(e.file) : null,
})));

ipcMain.handle('showCreation', (_e, id) => {
  const entry = find(id);
  if (entry && entry.file) shell.showItemInFolder(entry.file);
});

ipcMain.handle('deleteCreation', async (_e, id) => {
  const entry = find(id);
  if (!entry || active.has(id)) return;
  if (entry.file) await shell.trashItem(entry.file); // corbeille : récupérable
  history.remove(id);
});

// Description, réglages et références d'une création, pour la refaire autrement.
ipcMain.handle('repeatCreation', (_e, id) => {
  const entry = find(id);
  if (!entry || !entry.request) throw new Error('Les réglages de cette création ne sont pas connus.');
  const refs = [];
  const missing = [];
  for (const ref of entry.request.refs) {
    if (ref.youtube) refs.push(ref);
    else if (fs.existsSync(ref.path)) refs.push({ ...ref, ...fileInfo(ref.path) });
    else missing.push(ref.name);
  }
  return { ...entry.request, refs, missing };
});

ipcMain.handle('resumeCreation', async (_e, id) => {
  const entry = find(id);
  if (!entry || entry.status !== 'pending' || active.has(id)) return;
  await follow(await getKey(), entry);
});

const MINUTE = 60 * 1000;

function freePath(mode, ext) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  for (let n = 1; ; n++) {
    const file = path.join(outputsDir(), `${mode}-${stamp}${n > 1 ? `-${n}` : ''}.${ext}`);
    if (!fs.existsSync(file)) return file;
  }
}

// Attend une tâche déjà payée, puis enregistre son résultat. Sauf refus de kie, elle
// reste notée « en cours » en cas de problème : on peut réessayer sans repayer.
async function follow(apiKey, entry, onStep = () => {}) {
  active.add(entry.id);
  const started = Date.now();
  try {
    const { urls } = await kie.waitForResult(apiKey, entry.taskId, {
      // Large exprès : abandonner trop tôt ferait perdre une génération déjà payée.
      timeoutMs: (entry.kind === 'image' ? 8 : 20) * MINUTE,
      onPoll: (state) => {
        const label = { waiting: 'En attente', queuing: 'Dans la file', generating: 'Génération en cours' }[state] || 'En cours';
        onStep(`${label}… ${Math.round((Date.now() - started) / 1000)} s`);
      },
    });
    onStep('Enregistrement…');
    const file = freePath(entry.mode, extFromUrl(urls[0], entry.kind === 'image' ? 'png' : 'mp4'));
    await kie.downloadTo(urls[0], file);
    history.update(entry.id, { status: 'done', file, problem: undefined });
  } catch (e) {
    if (e.refused) history.remove(entry.id);
    else history.update(entry.id, { problem: e.message });
    throw e;
  } finally {
    active.delete(entry.id);
  }
}

// Garde les premières secondes de la vidéo si c'est demandé, et revérifie les limites sur le vrai fichier.
async function prepareVideo(req, video) {
  const seconds = plan.cutOf(req);
  if (!seconds) return { file: video.path, clean: () => {} };
  progress('Découpe de ta vidéo…');
  const file = path.join(app.getPath('temp'), `nova-${randomUUID()}.mp4`);
  const clean = () => fs.rmSync(file, { force: true });
  try {
    // Kling refuse moins de 3 s mais tolère 15,5 s ; les autres refusent tout dépassement.
    const duration = await cutVideo(video.path, file, seconds, { strict: plan.engineOf(req) !== 'kling' });
    const real = { ...video, ext: 'mp4', duration, size: fs.statSync(file).size };
    const problem = plan.validate({ ...req, refs: req.refs.map((r) => (r === video ? real : r)), options: { ...req.options, duration: 'full' } });
    if (problem) throw new Error(problem);
    return { file, clean };
  } catch (e) {
    clean();
    throw e;
  }
}

// req = { output, role, prompt, refs, options, mask } ; voir plan.js
ipcMain.handle('generate', async (_e, req) => {
  const apiKey = await getKey();
  if (!apiKey) throw new Error('Aucune clé API kie enregistrée. Ouvre les réglages et colle ta clé.');
  if (!req || (plan.needsPrompt(req) && !(req.prompt || '').trim())) throw new Error('Écris d\'abord une description de ce que tu veux.');
  const problem = plan.validate(req);
  if (problem) throw new Error(problem);

  const mode = plan.modeOf(req);
  if (mode === 'img-mask' && !req.mask) throw new Error('Peins d\'abord la zone à modifier.');

  // 1. Envoi des références (l'ordre des images compte : début puis fin)
  const urls = { images: [] };
  const video = plan.videos(req)[0];
  const local = video && !video.youtube ? await prepareVideo(req, video) : null;
  try {
    const files = plan.images(req);
    const total = files.length + (local ? 1 : 0) + (mode === 'img-mask' ? 1 : 0);
    let sent = 0;
    const step = () => progress(`Envoi des références (${++sent}/${total})…`);
    for (const f of files) {
      step();
      urls.images.push(await kie.uploadFile(apiKey, f.path));
    }
    if (local) {
      step();
      urls.video = await kie.uploadFile(apiKey, local.file);
    } else if (video) urls.video = video.youtube;
    if (mode === 'img-mask') {
      step();
      urls.mask = await kie.uploadBuffer(apiKey, Buffer.from(req.mask), 'png');
    }
  } finally {
    if (local) local.clean();
  }

  // 2. Génération, notée tout de suite pour ne pas la perdre si Nova est fermée
  progress('Création de la tâche…');
  const { model, input } = plan.buildTask(req, urls);
  const taskId = await kie.createTask(apiKey, model, input);
  const { mask, ...request } = req;
  const entry = history.add({ taskId, mode, kind: req.output, label: plan.labelOf(req), credits: plan.credits(req), request });

  // 3. Attente et enregistrement
  await follow(apiKey, entry, progress);
});
