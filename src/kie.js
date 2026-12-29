// kie.js — client de l'API kie.ai. Tourne UNIQUEMENT dans le process principal
// d'Electron (Node), jamais dans le renderer : la clé API ne doit pas sortir ici.
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const API_BASE = 'https://api.kie.ai';
const UPLOAD_BASE = 'https://kieai.redpandaai.co';

function authHeaders(apiKey) {
  return { Authorization: `Bearer ${apiKey}` };
}

// kie renvoie souvent HTTP 200 avec un champ "code" d'erreur dans le corps.
// On vérifie donc TOUJOURS body.code, pas seulement le statut HTTP.
async function kieJson(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    const err = new Error(`Connexion à kie impossible (${e.message}). Vérifie ta connexion internet.`);
    err.transient = true;
    throw err;
  }
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    const err = new Error(`Réponse inattendue de kie (HTTP ${res.status}) : ${text.slice(0, 200)}`);
    err.transient = res.status >= 500;
    throw err;
  }
  if (typeof body.code !== 'undefined' && Number(body.code) !== 200) {
    const msg = body.msg || body.message || 'erreur inconnue';
    if (Number(body.code) === 401) throw Object.assign(new Error('Clé API kie refusée (401). Vérifie ta clé dans les réglages.'), { badKey: true });
    if (Number(body.code) === 402) throw new Error('Crédits kie insuffisants (402). Recharge ton compte kie.');
    const err = new Error(`kie erreur ${body.code} : ${msg}`);
    err.transient = Number(body.code) === 429 || Number(body.code) >= 500;
    throw err;
  }
  if (!res.ok && typeof body.code === 'undefined') {
    throw new Error(`HTTP ${res.status} : ${text.slice(0, 200)}`);
  }
  return body;
}

// Solde du compte, en crédits (peut avoir des décimales).
async function getCredits(apiKey) {
  const body = await kieJson(`${API_BASE}/api/v1/chat/credit`, { method: 'GET', headers: authHeaders(apiKey) });
  if (typeof body.data !== 'number') throw new Error('kie n\'a pas renvoyé le solde.');
  return body.data;
}

async function createTask(apiKey, model, input) {
  const body = await kieJson(`${API_BASE}/api/v1/jobs/createTask`, {
    method: 'POST',
    headers: { ...authHeaders(apiKey), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input }),
  });
  const taskId = body.data && body.data.taskId;
  if (!taskId) throw new Error('kie n\'a pas renvoyé de taskId.');
  return taskId;
}

// resultJson est une CHAÎNE JSON à parser. Selon le modèle, l'URL du résultat
// se trouve à des endroits différents ; on essaie toutes les formes connues.
function extractUrls(resultJson) {
  if (!resultJson) return [];
  let p;
  try {
    p = typeof resultJson === 'string' ? JSON.parse(resultJson) : resultJson;
  } catch {
    return [];
  }
  // data.result_urls d'abord : en 1080p/4K, Veo y met la version HD (celle payée),
  // et la version 720p dans data.origin_urls.
  const lists = [
    p.data && p.data.result_urls,
    p.resultUrls,
    p.result_urls,
    p.data && p.data.resultUrls,
    p.data && p.data.origin_urls,
    p.urls,
  ];
  for (const l of lists) {
    if (Array.isArray(l) && l.length) return l;
  }
  const single = p.resultUrl || p.url || (p.data && p.data.url);
  return single ? [single] : [];
}

async function getTask(apiKey, taskId) {
  const body = await kieJson(
    `${API_BASE}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`,
    { method: 'GET', headers: authHeaders(apiKey) }
  );
  return body.data;
}

// Les refus des modèles arrivent en anglais : on explique les plus courants.
function explainFailure(msg) {
  if (/people in uploaded videos/i.test(msg)) {
    return 'Google refuse de modifier une personne dans une vidéo. Choisis plutôt « Remplacer la personne », avec une photo de la nouvelle personne. Tu n\'as rien payé.';
  }
  if (/polic|safety|prohibited|sensitive/i.test(msg)) {
    return `Refusé par les règles du modèle : change ta description ou tes références. Tu n'as rien payé. (${msg})`;
  }
  return `Génération échouée : ${msg}`;
}

async function waitForResult(apiKey, taskId, opts = {}) {
  const intervalMs = opts.intervalMs || 3000;
  const timeoutMs = opts.timeoutMs || 300000;
  const maxFailures = opts.maxFailures || 10;
  const onPoll = opts.onPoll;
  const start = Date.now();
  let failures = 0;
  // petit délai initial : inutile d'interroger avant que la tâche démarre
  await new Promise((r) => setTimeout(r, Math.min(1500, intervalMs)));
  for (;;) {
    let data;
    try {
      data = await getTask(apiKey, taskId);
      failures = 0;
    } catch (e) {
      // La tâche est déjà lancée (et sera facturée) : une coupure passagère
      // ne doit pas faire perdre le résultat.
      failures += 1;
      if (!e.transient || failures >= maxFailures) throw e;
      await new Promise((r) => setTimeout(r, intervalMs));
      continue;
    }
    const state = data && data.state;
    if (onPoll) onPoll(state, data);
    if (state === 'success') {
      const urls = extractUrls(data.resultJson);
      if (!urls.length) throw new Error('Tâche réussie mais aucune URL de résultat trouvée.');
      return { urls, data };
    }
    if (state === 'fail') {
      // refused : la tâche est finie pour de bon, inutile de la garder pour réessayer.
      throw Object.assign(new Error(explainFailure(data.failMsg || data.failCode || 'raison inconnue')), { refused: true });
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error('kie met trop de temps à répondre. La génération continue peut-être : clique sur « Réessayer » dans tes créations au lieu de la relancer, pour ne pas payer deux fois.');
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};

// Envoi d'un fichier -> URL publique kie (supprimée après 24 h).
async function uploadBuffer(apiKey, buf, ext, uploadPath = 'nova/inputs') {
  // Nom unique : kie écrase un fichier déjà envoyé sous le même nom, donc deux
  // références « photo.jpg » de dossiers différents se remplaceraient.
  const fileName = `${randomUUID()}.${ext}`;
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: MIME[ext] || 'application/octet-stream' }), fileName);
  fd.append('uploadPath', uploadPath);
  fd.append('fileName', fileName);
  // NE PAS fixer Content-Type : fetch pose lui-même la frontière multipart.
  const body = await kieJson(`${UPLOAD_BASE}/api/file-stream-upload`, {
    method: 'POST',
    headers: authHeaders(apiKey),
    body: fd,
  });
  const url = body.data && body.data.downloadUrl;
  if (!url) throw new Error('Envoi du fichier : kie n\'a pas renvoyé d\'adresse.');
  return url;
}

function uploadFile(apiKey, localPath) {
  const ext = path.extname(localPath).slice(1).toLowerCase();
  return uploadBuffer(apiKey, fs.readFileSync(localPath), ext);
}

async function downloadTo(url, destPath) {
  const res = await fetch(url).catch((e) => { throw new Error(`Téléchargement du résultat impossible (${e.message}). Vérifie ta connexion internet.`); });
  if (!res.ok) throw new Error(`Téléchargement du résultat échoué : HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return destPath;
}

module.exports = {
  API_BASE,
  UPLOAD_BASE,
  getCredits,
  createTask,
  getTask,
  waitForResult,
  extractUrls,
  uploadBuffer,
  uploadFile,
  downloadTo,
};
