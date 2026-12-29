const $ = (id) => document.getElementById(id);
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const hasGsap = typeof window.gsap !== 'undefined';
const anim = (fn) => { if (!reduce && hasGsap) fn(window.gsap); };

const Plan = window.NovaPlan;

const state = {
  output: 'image',
  role: null, // usage des images choisi par l'utilisateur (null = défaut)
  refs: [], // { id, kind, name, ext, size, path, url, width, height, duration } ou { id, kind, youtube }
  mask: null, // Uint8Array (PNG) de la zone peinte, liée à la 1re image
  picked: {}, // réglages choisis à la main (format, qualité, durée, découpe)
  busy: false,
};
let nextId = 1;

const ICON = {
  image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M21 15l-5-5L5 21"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2.5"/></svg>',
  folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

const ASPECT_LABELS = {
  auto: 'Auto', Auto: 'Auto', '1:1': 'Carré 1:1', '3:2': 'Paysage 3:2', '2:3': 'Portrait 2:3',
  '4:3': 'Paysage 4:3', '3:4': 'Portrait 3:4', '5:4': 'Paysage 5:4', '4:5': 'Portrait 4:5',
  '16:9': 'Paysage 16:9', '9:16': 'Portrait 9:16', '21:9': 'Cinéma 21:9',
  '4:1': 'Bandeau 4:1', '1:4': 'Colonne 1:4', '8:1': 'Bandeau 8:1', '1:8': 'Colonne 1:8',
};
const DEFAULTS = { resolution: ['1K', '720p'], duration: ['8'] };

// ---------- requête courante ----------
function currentRequest() {
  return {
    output: state.output,
    role: state.role,
    prompt: $('prompt').value,
    refs: state.refs.map(({ url, ...ref }) => ref),
    options: {
      aspect: $('aspect').value,
      resolution: $('resolution').value,
      duration: $('duration').value,
      background: $('background').value,
      outputFormat: $('outputFormat').value,
      translate: $('translate').checked,
      watermark: $('watermark').value,
    },
  };
}

// Remplit un menu. On ne garde que ce que l'utilisateur a choisi lui-même : sinon le
// 16:9 par défaut d'un mode resterait dans le suivant et recadrerait une vidéo verticale.
function fillSelect(el, values, label, defaults = [], key = el.id) {
  el.replaceChildren(...values.map((v) => new Option(label(v), v)));
  const wanted = [state.picked[key], ...defaults].find((v) => values.map(String).includes(v));
  if (wanted) el.value = wanted;
  el.closest('label').classList.toggle('hidden', !values.length);
}

let shownMode = null;

const formatCredits = (n) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
const formatUsd = (credits, digits = 3) => (credits * Plan.USD_PER_CREDIT).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: digits });

// Avec une vidéo, « durée » veut dire « ce qu'on en garde » : choix retenu à part, sinon
// les 8 s d'une vidéo inventée couperaient en silence la vidéo suivante.
const durationKey = () => (state.refs.some((r) => r.kind === 'video') ? 'cut' : 'duration');

// Redessine tout ce qui dépend de la sortie, des références et des réglages.
function refresh() {
  const req = currentRequest();
  const mode = Plan.modeOf(req);
  const role = Plan.roleOf(req);

  document.querySelectorAll('.tab').forEach((t) => {
    const on = t.dataset.output === state.output;
    t.classList.toggle('active', on);
    t.setAttribute('aria-pressed', on);
  });

  renderRefs(mode);
  renderRoles(req, role);
  $('btnYoutube').classList.toggle('hidden', state.output !== 'image' || Plan.videos(req).length > 0);
  if ($('btnYoutube').classList.contains('hidden')) $('youtubeRow').classList.add('hidden');
  $('btnMask').classList.toggle('hidden', mode !== 'img-mask');
  $('maskLabel').textContent = state.mask ? 'Zone peinte, cliquer pour la changer' : 'Peindre la zone à modifier';

  const choices = Plan.choices(req);
  fillSelect($('aspect'), choices.aspects, (v) => ASPECT_LABELS[v]);
  fillSelect($('resolution'), choices.resolutions, (v) => v.toUpperCase().replace('P', 'p'), mode === 'vid-replace' ? ['480p'] : DEFAULTS.resolution);
  const cutting = durationKey() === 'cut';
  const videoRef = Plan.videos(req)[0];
  fillSelect($('duration'), choices.durations, (v) => (v === 'full' ? `Tout (${Math.ceil(videoRef.duration)} s)` : `${v} s`),
    cutting ? ['full', String(choices.durations.at(-1))] : DEFAULTS.duration, durationKey());
  const cut = Plan.cutOf(currentRequest());
  $('cutHint').textContent = cut ? `Seules les ${cut} premières secondes de ta vidéo seront utilisées.` : '';
  $('cutHint').classList.toggle('hidden', !cut);
  const engine = Plan.engineOf(currentRequest()); // après les menus : la durée peut changer de modèle
  document.querySelectorAll('.adv-group').forEach((g) => g.classList.toggle('hidden', g.dataset.engine !== engine));
  $('advanced').classList.toggle('hidden', !['nano', 'veo'].includes(engine)); // les autres n'ont aucun réglage avancé
  $('replaceTip').classList.toggle('hidden', state.output !== 'video' || state.refs.length > 0);
  $('replaceHint').classList.toggle('hidden', !Plan.isReplace(mode));
  $('promptLabel').textContent = Plan.needsPrompt(req) ? 'Décris ce que tu veux' : 'Consignes (facultatif)';
  shownMode = mode;
  $('backgroundField').classList.toggle('hidden', mode === 'img-mask');

  $('prompt').placeholder = {
    'img-ref': 'Ex : mets cette personne dans un café parisien, lumière du matin',
    'img-mask': 'Ex : remplace le chapeau par une casquette rouge',
    'vid-frames': 'Décris le mouvement. Ex : la caméra avance doucement, la neige tombe',
    'vid-replace': 'Ex : garde ses lunettes, mets-lui une veste rouge',
    'vid-replace-pro': 'Ex : garde ses lunettes, mets-lui une veste rouge',
    'vid-edit': 'Ex : transforme la scène en dessin animé, garde les mêmes mouvements',
  }[mode] || 'Ex : un renard roux assis dans une forêt enneigée au coucher du soleil, style cinématique';

  updateSummary();
}

function updateSummary() {
  const req = currentRequest(); // relu : les menus viennent peut-être de changer
  const problem = Plan.validate(req);
  $('modeHint').textContent = problem || `${Plan.labelOf(req)} · ${Plan.modelOf(req)}`;
  $('modeHint').classList.toggle('bad', !!problem);
  $('btnGenerate').disabled = state.busy || !!problem;

  const credits = problem ? null : Plan.credits(req);
  if (problem) $('costHint').textContent = '';
  else if (credits === null) $('costHint').textContent = 'Coût : dépend de la durée de ta vidéo';
  else {
    const price = document.createElement('b');
    price.textContent = `≈ ${formatUsd(credits)} $`;
    $('costHint').replaceChildren('Coût estimé : ', price, ` · ${formatCredits(credits)} crédits`);
  }
  // Prévenir sans bloquer : l'estimation peut être un peu trop haute.
  const short = credits !== null && balance !== null && credits > balance;
  $('balanceWarning').classList.toggle('hidden', !short);
  if (short) $('balanceWarning').textContent = `Il te reste ${formatCredits(balance)} crédits : recharge ton compte sur kie.ai.`;
}

// ---------- références ----------
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp'];
const VIDEO_EXT = ['mp4', 'mov', 'webm'];

function readVideoInfo(url) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => resolve({
      duration: Number.isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight,
    });
    v.onerror = () => resolve({ duration: 0, width: 0, height: 0 }); // codec illisible ici, mais peut-être pas chez kie
    v.src = url;
  });
}

function readImageInfo(url) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve({ width: 0, height: 0 });
    image.src = url;
  });
}

async function addFiles(files) {
  clearError();
  const rejected = [];
  for (const file of files) {
    const ext = file.name.split('.').pop().toLowerCase();
    const kind = IMAGE_EXT.includes(ext) ? 'image' : VIDEO_EXT.includes(ext) ? 'video' : null;
    const path = kind && window.api.pathOf(file);
    if (!path) { rejected.push(file.name); continue; }
    const ref = { id: nextId++, kind, name: file.name, ext, size: file.size, path, url: URL.createObjectURL(file) };
    Object.assign(ref, await (kind === 'video' ? readVideoInfo : readImageInfo)(ref.url));
    state.refs.push(ref);
  }
  if (rejected.length) showError(`Format non pris en charge : ${rejected.join(', ')}. Utilise PNG, JPEG, WebP, MP4, MOV ou WebM.`);
  refresh();
}

function removeRef(ref) {
  const first = state.refs.find((r) => r.kind === 'image');
  if (ref === first) state.mask = null; // la zone peinte appartenait à cette image
  if (ref.url) URL.revokeObjectURL(ref.url);
  state.refs = state.refs.filter((r) => r !== ref);
  if (ref.kind === 'video') delete state.picked.cut; // la découpe appartenait à cette vidéo
  refresh();
}

function renderRefs(mode) {
  const list = $('refList');
  list.classList.toggle('hidden', !state.refs.length);
  let imageIndex = 0;
  list.replaceChildren(...state.refs.map((ref) => {
    const box = document.createElement('div');
    box.className = 'ref';
    let badge = '';
    if (ref.youtube) {
      const yt = document.createElement('div');
      yt.className = 'yt';
      yt.textContent = 'YouTube';
      yt.title = ref.youtube;
      box.append(yt);
    } else {
      const media = document.createElement(ref.kind === 'video' ? 'video' : 'img');
      media.src = ref.url;
      media.title = ref.name;
      if (ref.kind === 'image') media.alt = ref.name;
      box.append(media);
    }
    if (ref.kind === 'image') {
      imageIndex += 1;
      badge = String(imageIndex);
      if (mode === 'vid-frames') badge = imageIndex === 1 ? 'Début' : 'Fin';
      if (mode === 'img-mask' && imageIndex === 1) badge = 'À retoucher';
    } else if (ref.duration) badge = `${Math.ceil(ref.duration)} s`;
    if (badge) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = badge;
      box.append(b);
    }
    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.innerHTML = ICON.close;
    remove.setAttribute('aria-label', `Retirer ${ref.name || 'la vidéo YouTube'}`);
    remove.addEventListener('click', () => removeRef(ref));
    box.append(remove);
    return box;
  }));
}

function renderRoles(req, role) {
  const roles = Plan.rolesFor(req);
  const n = Plan.images(req).length;
  const labels = {
    edit: n > 1 ? 'Combiner / modifier' : 'Modifier l\'image',
    mask: 'Retoucher une zone',
    frames: n === 2 ? 'Transition 1 → 2' : 'Animer la photo',
    reference: 'S\'en inspirer',
    transform: 'Transformer la vidéo',
    replace: 'Remplacer la personne',
  };
  $('roles').classList.toggle('hidden', !roles.length);
  const buttons = roles.map((r) => {
    const b = document.createElement('button');
    b.className = 'role' + (r === role ? ' active' : '');
    b.textContent = labels[r];
    b.setAttribute('aria-pressed', r === role);
    b.addEventListener('click', () => { state.role = r; refresh(); });
    return b;
  });
  if (role === 'frames' && n === 2) {
    const swap = document.createElement('button');
    swap.className = 'role';
    swap.textContent = 'Inverser';
    swap.addEventListener('click', () => { state.refs.reverse(); state.mask = null; refresh(); });
    buttons.push(swap);
  }
  $('roles').replaceChildren(...buttons);
}

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => { state.output = t.dataset.output; refresh(); }));
['aspect', 'resolution', 'duration'].forEach((id) => $(id).addEventListener('change', () => { state.picked[id === 'duration' ? durationKey() : id] = $(id).value; refresh(); }));
['background', 'outputFormat'].forEach((id) => $(id).addEventListener('change', refresh));
// Écrire une consigne peut changer de modèle, donc de prix. On ne redessine que si c'est le cas.
$('prompt').addEventListener('input', () => {
  const mode = Plan.modeOf(currentRequest());
  if (mode === shownMode) updateSummary();
  else refresh();
});

$('btnAddRef').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = ''; // permet de rechoisir le même fichier après l'avoir retiré
  await addFiles(files);
});
$('btnYoutube').addEventListener('click', () => {
  $('youtubeRow').classList.toggle('hidden');
  if (!$('youtubeRow').classList.contains('hidden')) $('youtubeUrl').focus();
});
function addYoutube() {
  const url = $('youtubeUrl').value.trim();
  if (!Plan.isYoutube(url)) return showError('Ce lien YouTube n\'est pas valide.');
  clearError();
  state.refs.push({ id: nextId++, kind: 'video', youtube: url });
  $('youtubeUrl').value = '';
  refresh();
}
$('btnAddYoutube').addEventListener('click', addYoutube);
$('youtubeUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') addYoutube(); });

// Glisser-déposer : on accepte le fichier n'importe où dans la fenêtre.
let dragDepth = 0;
const setDragging = (on) => $('refs').classList.toggle('dragging', on);
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth += 1; setDragging(true); });
window.addEventListener('dragleave', () => { dragDepth -= 1; if (dragDepth <= 0) { dragDepth = 0; setDragging(false); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  setDragging(false);
  if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]);
});

// ---------- pinceau (zone à modifier) ----------
const maskCanvas = $('maskCanvas');
const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
let erasing = false;
let lastPoint = null;

function setErasing(on) { erasing = on; $('btnEraser').setAttribute('aria-pressed', on); }

$('btnMask').addEventListener('click', async () => {
  const image = $('maskImage');
  image.src = state.refs.find((r) => r.kind === 'image').url;
  try { await image.decode(); } catch { return showError('Cette image ne peut pas être ouverte.'); }
  // On peint sur un calque réduit : une image 8K ferait ramer le pinceau.
  const scale = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight));
  maskCanvas.width = Math.round(image.naturalWidth * scale);
  maskCanvas.height = Math.round(image.naturalHeight * scale);
  setErasing(false);
  $('maskModal').classList.remove('hidden');
});

function paint(e) {
  const box = maskCanvas.getBoundingClientRect();
  const ratio = maskCanvas.width / box.width;
  const p = { x: (e.clientX - box.left) * ratio, y: (e.clientY - box.top) * ratio };
  maskCtx.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
  maskCtx.strokeStyle = '#ffb020';
  maskCtx.lineCap = 'round';
  maskCtx.lineJoin = 'round';
  maskCtx.lineWidth = Number($('brushSize').value) * ratio;
  maskCtx.beginPath();
  const from = lastPoint || p;
  maskCtx.moveTo(from.x, from.y);
  maskCtx.lineTo(p.x, p.y);
  maskCtx.stroke();
  lastPoint = p;
}
maskCanvas.addEventListener('pointerdown', (e) => { maskCanvas.setPointerCapture(e.pointerId); lastPoint = null; paint(e); });
maskCanvas.addEventListener('pointermove', (e) => { if (e.buttons & 1) paint(e); });
maskCanvas.addEventListener('pointerup', () => { lastPoint = null; });
$('btnEraser').addEventListener('click', () => setErasing(!erasing));
$('btnClearMask').addEventListener('click', () => maskCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height));
$('btnCancelMask').addEventListener('click', () => $('maskModal').classList.add('hidden'));

// PNG attendu par kie : même taille que l'image, blanc = à modifier, noir = à garder.
async function exportMask() {
  const { width, height } = maskCanvas;
  const pixels = maskCtx.getImageData(0, 0, width, height);
  let painted = false;
  for (let i = 0; i < pixels.data.length; i += 4) {
    const on = pixels.data[i + 3] > 127;
    if (on) painted = true;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = on ? 255 : 0;
    pixels.data[i + 3] = 255;
  }
  if (!painted) return null;
  const small = new OffscreenCanvas(width, height);
  small.getContext('2d').putImageData(pixels, 0, 0);
  const full = new OffscreenCanvas($('maskImage').naturalWidth, $('maskImage').naturalHeight);
  const ctx = full.getContext('2d');
  ctx.imageSmoothingEnabled = false; // garde un masque strictement noir et blanc
  ctx.drawImage(small, 0, 0, full.width, full.height);
  const blob = await full.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}
$('btnSaveMask').addEventListener('click', async () => {
  state.mask = await exportMask();
  $('maskModal').classList.add('hidden');
  refresh();
});

// ---------- génération ----------
function showError(msg) { $('error').textContent = msg; $('error').classList.remove('hidden'); }
function clearError() { $('error').classList.add('hidden'); }
function setBusy(busy) {
  state.busy = busy;
  $('status').classList.toggle('hidden', !busy);
  refresh();
}

$('btnGenerate').addEventListener('click', async () => {
  clearError();
  const req = currentRequest();
  if (Plan.needsPrompt(req) && !req.prompt.trim()) return showError('Écris d\'abord une description.');
  if (Plan.modeOf(req) === 'img-mask') {
    if (!state.mask) return showError('Peins d\'abord la zone à modifier.');
    req.mask = state.mask;
  }
  $('statusText').textContent = 'Préparation…';
  setBusy(true);
  try {
    await window.api.generate(req);
  } catch (e) {
    showError(cleanError(e));
  } finally {
    setBusy(false);
    await Promise.all([refreshGallery(), refreshBalance()]);
  }
});

window.api.onProgress((msg) => { $('statusText').textContent = msg; });

// ---------- solde ----------
let balance = null; // crédits restants, null = inconnu

async function refreshBalance() {
  const r = await window.api.getBalance();
  balance = typeof r.credits === 'number' ? r.credits : null;
  $('btnBalance').classList.toggle('hidden', !!r.noKey);
  $('balanceText').textContent = balance !== null ? `${formatCredits(balance)} crédits · ${formatUsd(balance, 2)} $` : r.badKey ? 'Clé refusée' : 'Solde indisponible';
  updateSummary();
  return r;
}
$('btnBalance').addEventListener('click', refreshBalance);

// ---------- galerie ----------
const cards = new Map(); // id -> { key, el } : on garde les cartes inchangées, une vidéo peut être en lecture

function button(className, content, label, onClick) {
  const b = document.createElement('button');
  b.className = className;
  b.innerHTML = content; // toujours une icône ou un texte fixe de ce fichier
  b.title = label;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => onClick(b));
  return b;
}
function line(className, text) {
  const el = document.createElement('p');
  el.className = className;
  el.textContent = text;
  return el;
}

function pendingBody(c) {
  const box = document.createElement('div');
  box.className = 'card-wait';
  if (c.active) {
    const spin = document.createElement('span');
    spin.className = 'spinner';
    box.append(spin, line('', 'En cours…'));
  } else {
    box.append(line('', c.problem || 'Résultat pas encore récupéré.'), button('chip', 'Réessayer', 'Récupérer cette création sans la repayer', () => resume(c.id)));
  }
  return box;
}

function makeCard(c) {
  const card = document.createElement('div');
  card.className = 'card';
  let body;
  if (c.status === 'pending') body = pendingBody(c);
  else {
    body = document.createElement(c.kind === 'video' ? 'video' : 'img');
    if (c.kind === 'video') Object.assign(body, { controls: true, loop: true, preload: 'metadata' });
    else Object.assign(body, { alt: c.prompt || c.label, loading: 'lazy' });
    body.src = c.file.url;
  }

  const info = document.createElement('div');
  info.className = 'card-info';
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.innerHTML = ICON[c.kind];
  tag.append(c.label);
  const date = new Date(c.createdAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const icons = document.createElement('div');
  icons.className = 'card-icons';
  icons.append(line('card-date', date));
  if (c.file) icons.append(button('icon-btn', ICON.folder, 'Montrer dans le dossier', () => window.api.showCreation(c.id)));
  if (!c.active) icons.append(button('icon-btn', ICON.trash, c.file ? 'Mettre à la corbeille' : 'Retirer de la liste', (b) => remove(c, b)));
  info.append(tag, icons);
  if (c.prompt) {
    const p = line('card-prompt', c.prompt);
    p.title = c.prompt;
    info.append(p);
  }

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  if (c.file) foot.append(button('chip', 'En référence', 'Utiliser cette création comme référence', () => useAsReference(c)));
  if (c.canRepeat) foot.append(button('chip', 'Reprendre', 'Remettre la description et les réglages', () => repeat(c.id)));

  card.append(body, info, foot);
  return card;
}

let galleryReady = false;
async function refreshGallery() {
  const list = await window.api.listCreations();
  const ids = new Set(list.map((c) => c.id));
  for (const [id, { el }] of cards) if (!ids.has(id)) { el.remove(); cards.delete(id); }
  list.forEach((c, i) => {
    const key = [c.status, c.active, c.problem].join('|');
    const old = cards.get(c.id);
    let el = old && old.el;
    if (!old || old.key !== key) {
      el = makeCard(c);
      if (old) old.el.replaceWith(el);
      cards.set(c.id, { key, el });
      if (galleryReady && c.file) anim((g) => g.from(el, { opacity: 0, scale: 0.92, y: 16, duration: 0.4, ease: 'back.out(1.4)' }));
    }
    if ($('gallery').children[i] !== el) $('gallery').insertBefore(el, $('gallery').children[i] || null);
  });
  $('galleryEmpty').classList.toggle('hidden', list.length > 0);
  galleryReady = true;
  return list;
}

const cleanError = (e) => String(e.message || e).replace(/^Error invoking remote method '\w+': (Error: )?/, ''); // préfixe technique d'Electron

async function resume(id) {
  const done = window.api.resumeCreation(id).catch((e) => showError(cleanError(e)));
  await refreshGallery(); // montre « En cours… »
  await done;
  await Promise.all([refreshGallery(), refreshBalance()]);
}

async function remove(c, b) {
  if (!b.classList.contains('sure')) {
    b.classList.add('sure');
    b.textContent = c.file ? 'Supprimer ?' : 'Retirer ?';
    setTimeout(() => { b.classList.remove('sure'); b.innerHTML = ICON.trash; }, 3000);
    return;
  }
  // Une vidéo ouverte bloque la mise à la corbeille sous Windows.
  const video = cards.get(c.id)?.el.querySelector('video');
  if (video) { video.removeAttribute('src'); video.load(); }
  await window.api.deleteCreation(c.id).catch((e) => showError(`Suppression impossible : ${cleanError(e)}`));
  cards.get(c.id)?.el.remove(); // reconstruite par refreshGallery si le fichier est encore là
  cards.delete(c.id);
  await refreshGallery();
}

async function measured(ref) {
  return { ...ref, id: nextId++, ...(await (ref.kind === 'video' ? readVideoInfo : readImageInfo)(ref.url)) };
}

async function useAsReference(c) {
  clearError();
  state.refs.push(await measured({ kind: c.kind, ...c.file }));
  refresh();
  $('refs').scrollIntoView({ block: 'nearest' });
}

async function repeat(id) {
  clearError();
  let r;
  try { r = await window.api.repeatCreation(id); } catch (e) { return showError(cleanError(e)); }
  const refs = await Promise.all(r.refs.map((ref) => (ref.youtube ? { ...ref, id: nextId++ } : measured(ref))));
  Object.assign(state, { output: r.output, role: r.role, refs, mask: null });
  const o = r.options;
  state.picked = { aspect: o.aspect, resolution: o.resolution, [Plan.videos(r).length ? 'cut' : 'duration']: o.duration };
  $('prompt').value = r.prompt;
  $('background').value = o.background;
  $('outputFormat').value = o.outputFormat;
  $('translate').checked = o.translate;
  $('watermark').value = o.watermark;
  refresh();
  if (r.missing.length) showError(`Référence introuvable sur ce PC, à ajouter de nouveau : ${r.missing.join(', ')}.`);
}

// ---------- réglages ----------
async function refreshSettings() {
  const s = await window.api.getSettings();
  $('outputDir').value = s.outputDir;
  $('keyStatus').textContent = s.hasKey ? '✓ une clé est enregistrée' : '✗ aucune clé pour l\'instant';
  $('keyStatus').style.color = s.hasKey ? 'var(--ok)' : 'var(--danger)';
}
function openSettings() {
  $('settingsModal').classList.remove('hidden');
  anim((g) => {
    g.fromTo('#settingsModal', { opacity: 0 }, { opacity: 1, duration: 0.18 });
    g.fromTo('.modal-box', { y: 12, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.28, ease: 'back.out(1.2)' });
  });
  refreshSettings();
}
function closeSettings() { $('settingsModal').classList.add('hidden'); $('apiKey').value = ''; }

$('btnSettings').addEventListener('click', openSettings);
$('btnCloseSettings').addEventListener('click', closeSettings);
$('btnOpenFolder').addEventListener('click', () => window.api.openOutputs());
$('btnChooseDir').addEventListener('click', async () => {
  const r = await window.api.chooseOutputDir();
  if (!r.canceled && r.dir) $('outputDir').value = r.dir;
});
$('btnSaveSettings').addEventListener('click', async () => {
  const key = $('apiKey').value.trim();
  if (key) {
    await window.api.setApiKey(key);
    await refreshSettings();
    if ((await refreshBalance()).badKey) {
      $('keyStatus').textContent = '✗ kie refuse cette clé, vérifie-la';
      $('keyStatus').style.color = 'var(--danger)';
      return;
    }
  }
  closeSettings();
});

// ---------- démarrage ----------
refresh();
anim((g) => {
  g.from('.titlebar .brand', { y: -8, opacity: 0, duration: 0.4, ease: 'power2.out' });
  g.from('.top-actions .chip', { y: -8, opacity: 0, duration: 0.35, stagger: 0.06, ease: 'power2.out', delay: 0.05 });
  // clearProps : sinon l'opacité laissée par GSAP empêche de griser le bouton bloqué.
  g.from('.panel > *', { y: 12, opacity: 0, duration: 0.4, stagger: 0.05, ease: 'power2.out', delay: 0.08, clearProps: 'opacity,transform' });
});
(async () => {
  const s = await window.api.getSettings();
  if (!s.hasKey) openSettings();
  refreshBalance();
  // Résultats payés mais pas récupérés avant la dernière fermeture.
  const list = await refreshGallery();
  list.filter((c) => c.status === 'pending' && !c.active).forEach((c) => resume(c.id));
})();
