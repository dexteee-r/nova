// Pilote la vraie fenêtre (npm run test:ui). kie est simulé et la config est
// temporaire : aucun crédit dépensé, la vraie clé n'est jamais lue.
const { app, BrowserWindow, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-ui-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ apiKey: 'fausse-cle', outputDir: path.join(tmp, 'out') }));

const kie = require('../src/kie');
const sent = { tasks: [], files: [], masks: [] };
let failWith = null;
Object.assign(kie, {
  uploadFile: async (_k, p) => { sent.files.push(p); return `https://x/${sent.files.length}`; },
  uploadBuffer: async (_k, buf) => { sent.masks.push(buf); return 'https://x/mask'; },
  createTask: async (_k, model, input) => { if (failWith) throw new Error(failWith); sent.tasks.push({ model, input }); return 't'; },
  waitForResult: async () => ({ urls: ['https://x/result.png'] }),
  downloadTo: async () => {},
});
require('../src/main.js');

const fixture = (f) => path.join(__dirname, 'fixtures', f);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = process.env.NOVA_SHOTS;

// Attend une condition au lieu d'une durée fixe : un PC chargé est lent, pas en panne.
async function until(what, check) {
  for (const end = Date.now() + 15000; Date.now() < end; await sleep(50)) if (await check()) return;
  throw new Error(`Jamais arrivé en 15 s : ${what}`);
}

app.whenReady().then(async () => {
  try {
    const { webContents: wc } = BrowserWindow.getAllWindows()[0];
    const consoleErrors = [];
    wc.on('console-message', (e) => { if (e.level === 'error' && !/x\/result|ERR_/.test(e.message)) consoleErrors.push(e.message); });
    wc.debugger.attach();
    const js = (code) => wc.executeJavaScript(code);
    await until('fenêtre prête', () => js(`!!document.getElementById('costHint')?.textContent && !window.gsap?.globalTimeline.getChildren().some((t) => t.isActive())`).catch(() => false));
    const click = async (sel) => { await js(`document.querySelector(${JSON.stringify(sel)}).click()`); await sleep(60); };
    const text = (id) => js(`document.getElementById('${id}').textContent`);
    const visible = (sel) => js(`!!document.querySelector(${JSON.stringify(sel)})?.offsetParent`);
    const role = async (label) => { await js(`[...document.querySelectorAll('.role')].find(b => b.textContent === ${JSON.stringify(label)}).click()`); await sleep(60); };
    const shot = async (name) => { if (shots) { await sleep(350); fs.writeFileSync(path.join(shots, `${name}.png`), (await wc.capturePage()).toPNG()); } };
    const count = () => js(`document.querySelectorAll('.ref').length`);
    const add = async (...files) => {
      const wanted = (await count()) + files.length;
      const { root } = await wc.debugger.sendCommand('DOM.getDocument');
      const { nodeId } = await wc.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
      await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: files.map(fixture) });
      await until(`${files} ajoutés`, async () => (await count()) === wanted);
    };
    const clear = async () => { while (await js(`document.querySelectorAll('.ref .remove').length`)) await click('.ref .remove'); };
    const generate = async () => { await click('#btnGenerate'); await until('génération finie', () => js(`document.getElementById('status').classList.contains('hidden')`)); return sent.tasks.at(-1); };
    const step = (name) => console.log(`  OK  ${name}`);
    await js(`document.getElementById('prompt').value = 'test'`);

    assert.match(await text('costHint'), /0,02 \$ · 4 crédits/);
    await until('ouverture finie', () => js(`getComputedStyle(document.querySelector('.action-bar')).opacity === '1'`));
    await shot('1-image');
    step('démarrage : image, coût affiché');

    await click('#btnSettings');
    await until('réglages ouverts', () => js(`getComputedStyle(document.getElementById('settingsModal')).opacity === '1'`));
    assert.ok(await js(`(() => { const r = document.getElementById('btnGenerate').getBoundingClientRect(); return !!document.elementFromPoint(r.x + 20, r.y + r.height / 2).closest('#settingsModal'); })()`), 'le bouton Générer passe devant les réglages');
    await shot('0-reglages');
    await click('#btnCloseSettings');
    step('réglages au premier plan');

    await add('photo.png', 'autre/photo.png');
    assert.match(await text('modeHint'), /références · Nano Banana 3/);
    assert.equal((await generate()).input.image_input.length, 2);
    assert.deepEqual(sent.files.map((f) => path.relative(path.join(__dirname, 'fixtures'), f)), ['photo.png', path.join('autre', 'photo.png')]);
    assert.equal(await js(`document.querySelectorAll('.card').length`), 1);
    step('images -> image, dans le bon ordre');

    await click('[data-output="video"]');
    assert.match(await text('modeHint'), /Transition entre tes 2 images/);
    await shot('2-transition');
    await role('Inverser');
    sent.files.length = 0;
    assert.equal((await generate()).input.generation_type, 'FIRST_AND_LAST_FRAMES_2_VIDEO');
    assert.match(sent.files[0], /autre/);
    await role('S\'en inspirer');
    assert.equal(await visible('#duration'), false);
    assert.equal((await generate()).input.generation_type, 'REFERENCE_2_VIDEO');
    step('images -> vidéo : transition, inversion, inspiration');

    await clear();
    assert.equal(await visible('#replaceTip'), true);
    await add('clip.mp4');
    assert.equal(await visible('#replaceTip'), false);
    await role('Remplacer la personne'); // proposé dès que la vidéo est là
    assert.match(await text('modeHint'), /Ajoute une photo/);
    assert.equal(await js(`document.getElementById('btnGenerate').disabled`), true);
    await until('bouton bloqué et grisé', async () => (await js(`Number(getComputedStyle(document.getElementById('btnGenerate')).opacity)`)) < 0.7);
    await shot('7-photo-demandee');
    await role('Transformer la vidéo');
    await clear();
    await add('clip.mp4', 'photo.png');
    assert.match(await text('modeHint'), /Transformation de ta vidéo/);
    assert.match(await text('costHint'), /27 crédits/); // 3 s x 9
    await shot('3-video-transformee');
    const edit = (await generate()).input;
    assert.equal(edit.aspect_ratio, '9:16');
    assert.equal(edit.video_list.length, 1);
    assert.ok(!('duration' in edit));
    const type = (value) => js(`(() => { const p = document.getElementById('prompt'); p.value = ${JSON.stringify(value)}; p.dispatchEvent(new Event('input')); })()`);
    await role('Remplacer la personne');
    await type('');
    assert.match(await text('promptLabel'), /Consignes \(facultatif\)/);
    assert.equal(await visible('#replaceHint'), true);
    assert.equal(await visible('#aspect'), false);
    assert.match(await text('costHint'), /18 crédits/); // 3 s x 6
    await shot('6-remplacer');
    const swap = await generate();
    assert.equal(swap.model, 'wan/2-2-animate-replace');
    assert.ok(swap.input.video_url && swap.input.image_url && swap.input.video_url !== swap.input.image_url);
    step('remplacer la personne : une photo, sans consigne');

    await clear();
    await add('hd.mp4', 'photo.png');
    assert.match(await text('modeHint'), /Wan/);
    await type('garde ses lunettes'); // la consigne change le modèle et le prix en direct
    assert.match(await text('modeHint'), /Kling/);
    assert.match(await text('costHint'), /90,8 crédits/); // 4 s x 22,7
    await add('autre/photo.png');
    await shot('8-remplacer-precis');
    // Plus petite taille permise : le prix et le bouton doivent rester visibles sans défiler.
    const win = BrowserWindow.getAllWindows()[0];
    const size = win.getSize();
    win.setSize(...win.getMinimumSize());
    await until('petite fenêtre', () => js(`innerWidth < 1000 && innerHeight < 680`));
    const inView = (id) => js(`(() => { const e = document.getElementById('${id}'), r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`);
    for (const id of ['btnGenerate', 'costHint']) assert.ok(await inView(id), `${id} caché sur un petit écran`);
    assert.ok(await js(`Math.abs(document.querySelector('.action-bar').getBoundingClientRect().bottom - innerHeight) < 2`), 'du texte dépasse sous la barre');
    await shot('9-petite-fenetre');
    win.setSize(...size);
    await until('taille remise', () => js(`innerHeight >= 680`));
    const pro = (await generate()).input;
    assert.equal(pro.elements[0].element_input_urls.length, 2);
    assert.match(pro.prompt, /garde ses lunettes/);
    step('remplacer la personne : plusieurs photos et consignes');

    await clear();
    await add('clip.mp4', 'photo.png');
    await role('Transformer la vidéo');
    await type('test');
    assert.match(await text('promptLabel'), /Décris/);
    await click('[data-output="image"]');
    const fromVideo = (await generate()).input;
    assert.ok(fromVideo.video_url && fromVideo.image_input.length === 1);
    step('vidéo + image -> vidéo, puis -> image');

    await clear();
    await add('long.mp4');
    await click('[data-output="video"]');
    assert.match(await text('modeHint'), /15 secondes maximum/);
    assert.equal(await js(`document.getElementById('btnGenerate').disabled`), true);
    await shot('4-limite');
    step('vidéo trop longue bloquée avant de payer');

    await clear();
    await click('[data-output="image"]');
    await click('#btnYoutube');
    await js(`document.getElementById('youtubeUrl').value = 'https://youtu.be/abc'`);
    await click('#btnAddYoutube');
    assert.equal((await generate()).input.video_url, 'https://youtu.be/abc');
    step('lien YouTube -> image');

    await clear();
    await add('photo.png');
    await role('Retoucher une zone');
    const before = sent.tasks.length;
    await generate();
    assert.equal(sent.tasks.length, before);
    assert.match(await text('error'), /Peins d'abord/);
    await click('#btnMask');
    await until('pinceau ouvert', () => js(`document.getElementById('maskCanvas').getBoundingClientRect().width > 100`));
    const box = await js(`(() => { const r = document.getElementById('maskCanvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const at = (type, fx, fy) => wc.sendInputEvent({ type, x: Math.round(box.x + box.w * fx), y: Math.round(box.y + box.h * fy), button: 'left', clickCount: 1, modifiers: ['leftButtonDown'] });
    at('mouseDown', 0.25, 0.5); at('mouseMove', 0.35, 0.5); at('mouseMove', 0.45, 0.5); at('mouseUp', 0.45, 0.5);
    await until('trait peint', () => js(`(() => { const c = document.getElementById('maskCanvas'); return c.getContext('2d').getImageData(Math.round(c.width * 0.45), Math.round(c.height / 2), 1, 1).data[3] > 127; })()`));
    await shot('5-pinceau');
    await click('#btnSaveMask');
    await until('zone validée', () => js(`document.getElementById('maskModal').classList.contains('hidden')`));
    assert.equal((await generate()).input.mask_url, 'https://x/mask');
    const mask = nativeImage.createFromBuffer(sent.masks.at(-1));
    assert.deepEqual(mask.getSize(), { width: 640, height: 480 });
    const px = mask.toBitmap();
    const lum = (fx, fy) => px[(Math.round(480 * fy) * 640 + Math.round(640 * fx)) * 4];
    assert.equal(lum(0.35, 0.5), 255);
    assert.equal(lum(0.9, 0.5), 0);
    const layout = await js(`(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); return { prompt: r('prompt').height, gap: r('costHint').top - r('btnGenerate').bottom }; })()`);
    assert.ok(layout.prompt > 80, `zone de texte écrasée : ${layout.prompt}px`);
    assert.ok(layout.gap > 8, `coût collé au bouton : ${layout.gap}px`);
    step('retouche : masque noir/blanc à la taille de l\'image');

    failWith = 'Crédits kie insuffisants (402). Recharge ton compte kie.';
    await generate();
    assert.equal(await text('error'), failWith);
    step('erreur kie affichée sans jargon technique');

    assert.deepEqual(consoleErrors, []);
    step('aucune erreur dans la console');
    console.log('\nInterface : tout est OK.');
    app.exit(0);
  } catch (e) {
    console.error('\nÉCHEC', e);
    app.exit(1);
  }
});
