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
  picked: {}, // réglages choisis à la main (format, qualité, durée)
  busy: false,
};
let nextId = 1;

const ICON = {
  image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M21 15l-5-5L5 21"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2.5"/></svg>',
  folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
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
function fillSelect(el, values, label, defaults = []) {
  el.replaceChildren(...values.map((v) => new Option(label(v), v)));
  const wanted = [state.picked[el.id], ...defaults].find((v) => values.map(String).includes(v));
  if (wanted) el.value = wanted;
  el.closest('label').classList.toggle('hidden', !values.length);
}

let shownMode = null;

// Redessine tout ce qui dépend de la sortie, des références et des réglages.
function refresh() {
  const req = currentRequest();
  const mode = Plan.modeOf(req);
  const role = Plan.roleOf(req);
  const { engine, model } = Plan.MODES[mode];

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
  fillSelect($('duration'), choices.durations, (v) => `${v} s`, DEFAULTS.duration);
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

  updateSummary(model);
}

function updateSummary(model) {
  const req = currentRequest(); // relu : les menus viennent peut-être de changer
  const problem = Plan.validate(req);
  $('modeHint').textContent = problem || `${Plan.labelOf(req)} · ${model}`;
  $('modeHint').classList.toggle('bad', !!problem);
  $('btnGenerate').disabled = state.busy || !!problem;

  const credits = problem ? null : Plan.credits(req);
  if (problem) $('costHint').textContent = '';
  else if (credits === null) $('costHint').textContent = 'Coût : dépend de la durée de ta vidéo';
  else {
    const usd = (credits * Plan.USD_PER_CREDIT).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
    const price = document.createElement('b');
    price.textContent = `≈ ${usd} $`;
    $('costHint').replaceChildren('Coût estimé : ', price, ` · ${credits.toLocaleString('fr-FR')} crédits`);
  }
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
['aspect', 'resolution', 'duration'].forEach((id) => $(id).addEventListener('change', () => { state.picked[id] = $(id).value; refresh(); }));
['background', 'outputFormat'].forEach((id) => $(id).addEventListener('change', refresh));
// Écrire une consigne peut changer de modèle, donc de prix. On ne redessine que si c'est le cas.
$('prompt').addEventListener('input', () => {
  const mode = Plan.modeOf(currentRequest());
  if (mode === shownMode) updateSummary(Plan.MODES[mode].model);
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
    addToGallery(await window.api.generate(req));
  } catch (e) {
    // Electron ajoute un préfixe technique aux erreurs du process principal.
    showError(String(e.message || e).replace(/^Error invoking remote method '\w+': (Error: )?/, ''));
  } finally {
    setBusy(false);
  }
});

window.api.onProgress((msg) => { $('statusText').textContent = msg; });

// ---------- galerie ----------
function addToGallery(res) {
  $('galleryEmpty')?.remove();
  const card = document.createElement('div');
  card.className = 'card';
  const media = document.createElement(res.kind === 'video' ? 'video' : 'img');
  if (res.kind === 'video') Object.assign(media, { controls: true, loop: true });
  else media.alt = res.label;
  media.src = res.remoteUrl;

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.innerHTML = ICON[res.kind];
  tag.append(res.label);
  const open = document.createElement('button');
  open.className = 'icon-btn';
  open.innerHTML = ICON.folder;
  open.setAttribute('aria-label', 'Ouvrir le dossier des créations');
  open.addEventListener('click', () => window.api.openOutputs());
  foot.append(tag, open);

  card.append(media, foot);
  $('gallery').prepend(card);
  anim((g) => g.from(card, { opacity: 0, scale: 0.92, y: 16, duration: 0.4, ease: 'back.out(1.4)' }));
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
  if (key) await window.api.setApiKey(key);
  await refreshSettings();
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
})();
