// Quelle requête part chez kie, selon les références et la sortie choisies ?
const { test } = require('node:test');
const assert = require('node:assert/strict');
const plan = require('../src/plan');

const img = (over = {}) => ({ kind: 'image', name: 'p.png', ext: 'png', size: 1000, ...over });
const vid = (over = {}) => ({ kind: 'video', name: 'v.mp4', ext: 'mp4', size: 1000, duration: 6.4, width: 1920, height: 1080, ...over });
const imgs = (n) => Array.from({ length: n }, () => img());
const req = (output, refs = [], over = {}) => ({ output, refs, prompt: ' un chat ', options: {}, ...over });
const urls = (n) => Array.from({ length: n }, (_, i) => `https://x/${i}`);

test('choix du mode pour chaque combinaison', () => {
  const cases = [
    ['image', [], null, 'img-text'],
    ['image', imgs(1), null, 'img-ref'],
    ['image', imgs(3), null, 'img-ref'],
    ['image', imgs(1), 'mask', 'img-mask'],
    ['image', [vid()], null, 'img-ref'],
    ['image', [vid(), img()], 'mask', 'img-ref'], // masque + vidéo interdit par kie
    ['video', [], null, 'vid-text'],
    ['video', imgs(1), null, 'vid-frames'],
    ['video', imgs(2), null, 'vid-frames'],
    ['video', imgs(1), 'reference', 'vid-ref'],
    ['video', imgs(3), 'frames', 'vid-ref'], // une transition n'a que 2 images
    ['video', imgs(4), null, 'vid-omni-ref'],
    ['video', [vid()], null, 'vid-edit'],
    ['video', [vid(), ...imgs(5)], null, 'vid-edit'],
    ['video', [vid(), img()], null, 'vid-edit'],
    ['video', [vid(), img()], 'replace', 'vid-replace-pro'], // req() contient une consigne
    ['video', [vid(), ...imgs(2)], 'replace', 'vid-replace-pro'],
    ['video', [vid()], 'replace', 'vid-replace-pro'], // visible dès la vidéo ajoutée, la photo est demandée ensuite
    ['image', [vid(), img()], 'replace', 'img-ref'],
  ];
  for (const [output, refs, role, expected] of cases) {
    assert.equal(plan.modeOf(req(output, refs, { role })), expected, `${output} + ${refs.length} réf. + ${role}`);
  }
});

test('image : références et vidéo transmises', () => {
  const r = req('image', [img(), img(), vid()], { options: { aspect: '16:9', resolution: '2K', outputFormat: 'webp' } });
  assert.deepEqual(plan.buildTask(r, { images: urls(2), video: 'https://x/v' }), {
    model: 'nano-banana-3',
    input: { prompt: 'un chat', aspect_ratio: '16:9', resolution: '2K', background: 'auto', output_format: 'webp', image_input: urls(2), video_url: 'https://x/v' },
  });
});

test('retouche : format et fond forcés à auto, comme kie l\'exige', () => {
  const r = req('image', imgs(1), { role: 'mask', options: { aspect: '16:9', background: 'transparent' } });
  const { input } = plan.buildTask(r, { images: urls(1), mask: 'https://x/m' });
  assert.equal(input.aspect_ratio, 'auto');
  assert.equal(input.background, 'auto');
  assert.equal(input.mask_url, 'https://x/m');
});

test('vidéo Veo : début/fin, référence à 8 s, texte seul', () => {
  const frames = plan.buildTask(req('video', imgs(2), { options: { duration: '4' } }), { images: urls(2) }).input;
  assert.equal(frames.generation_type, 'FIRST_AND_LAST_FRAMES_2_VIDEO');
  assert.equal(frames.duration, 4);
  assert.deepEqual(frames.image_urls, urls(2));
  const ref = plan.buildTask(req('video', imgs(3), { options: { duration: '4' } }), { images: urls(3) }).input;
  assert.equal(ref.generation_type, 'REFERENCE_2_VIDEO');
  assert.equal(ref.duration, 8);
  const text = plan.buildTask(req('video')).input;
  assert.equal(text.generation_type, 'TEXT_2_VIDEO');
  assert.ok(!('image_urls' in text));
});

test('traduction et filigrane : envoyés à Veo seulement si demandés', () => {
  const on = plan.buildTask(req('video', [], { options: { translate: true, watermark: ' Moi ' } })).input;
  assert.equal(on.enable_translation, true);
  assert.equal(on.watermark, 'Moi');
  const off = plan.buildTask(req('video', [], { options: { translate: false, watermark: '  ' } })).input;
  assert.ok(!('enable_translation' in off) && !('watermark' in off));
});

test('vidéo transformée : pas de durée, orientation gardée', () => {
  const r = req('video', [vid({ width: 1080, height: 1920 }), img()], { options: { aspect: 'auto', resolution: '720p', duration: '8' } });
  assert.deepEqual(plan.buildTask(r, { images: urls(1), video: 'https://x/v' }), {
    model: 'google/gemini-omni-flash-1-2',
    input: { prompt: 'un chat', aspect_ratio: '9:16', resolution: '720p', image_urls: urls(1), video_list: ['https://x/v'] },
  });
  assert.equal(plan.buildTask(req('video', imgs(4), { options: { duration: '5' } }), { images: urls(4) }).input.duration, 5);
});

test('remplacer la personne : requête, prix et limites', () => {
  const r = (v, i, resolution = '480p') => req('video', [vid(v), img(i)], { role: 'replace', prompt: '', options: { resolution, aspect: '9:16', duration: 'full' } });
  assert.deepEqual(plan.buildTask(r(), { images: urls(1), video: 'https://x/v' }), {
    model: 'wan/2-2-animate-replace',
    input: { video_url: 'https://x/v', image_url: 'https://x/0', resolution: '480p', nsfw_checker: true },
  });
  assert.equal(plan.needsPrompt(r()), false);
  assert.equal(plan.needsPrompt(req('video', [vid(), img()])), true);
  assert.equal(plan.credits(r({ duration: 11 })), 66);
  assert.equal(plan.credits(r({ duration: 11 }, {}, '580p')), 104.5);
  assert.equal(plan.credits(r({ duration: 11 }, {}, '720p')), 137.5);
  const MB = 1024 * 1024;
  assert.equal(plan.validate(r({ duration: 30, size: 10 * MB }, { size: 10 * MB })), null);
  assert.match(plan.validate(r({ duration: 30.5 })) || 'ACCEPTÉ', /30 secondes/);
  assert.match(plan.validate(r({ size: 10 * MB + 1 })) || 'ACCEPTÉ', /vidéo dépasse 10 Mo/);
  assert.match(plan.validate(r({}, { size: 10 * MB + 1 })) || 'ACCEPTÉ', /photo dépasse 10 Mo/);
  assert.match(plan.validate(req('video', [vid()], { role: 'replace', prompt: '' })) || 'ACCEPTÉ', /Ajoute une photo/);
  assert.deepEqual(plan.rolesFor(req('video', [vid()])), ['transform', 'replace']);
  assert.match(plan.validate(r({ ext: 'webm' })) || 'ACCEPTÉ', /MP4 ou MOV/);
});

test('remplacer avec plusieurs photos ou des consignes : Kling', () => {
  const r = (n, prompt = '', v = {}, i = {}, options = {}) => req('video', [vid({ duration: 11, ...v }), ...Array.from({ length: n }, () => img({ width: 800, height: 1000, ...i }))], { role: 'replace', prompt, options });
  assert.equal(plan.modeOf(r(1, '   ')), 'vid-replace'); // des espaces ne sont pas une consigne
  assert.equal(plan.modeOf(r(2)), 'vid-replace-pro');
  assert.equal(plan.modeOf(r(1, 'garde ses lunettes')), 'vid-replace-pro');

  // Plusieurs photos = un seul personnage vu sous plusieurs angles.
  const many = plan.buildTask(r(3, 'garde ses lunettes'), { images: urls(3), video: 'https://x/v' });
  assert.equal(many.model, 'kling-3.0-omni/transformation');
  assert.deepEqual(many.input.video_urls, ['https://x/v']);
  assert.equal(many.input.elements.length, 1);
  assert.deepEqual(many.input.elements[0].element_input_urls, urls(3));
  assert.ok(many.input.prompt.includes(`@${many.input.elements[0].name}`));
  assert.match(many.input.prompt, /garde ses lunettes/);
  assert.equal(many.input.aspect_ratio, 'auto');
  assert.equal(many.input.audio, false);
  assert.ok(!('image_urls' in many.input) && !('duration' in many.input));

  // Une seule photo : kie refuse un personnage à 1 image, et refuse « auto » avec image_urls.
  const one = plan.buildTask(r(1, 'sourire', { width: 720, height: 1280 }), { images: urls(1), video: 'https://x/v' }).input;
  assert.deepEqual(one.image_urls, urls(1));
  assert.ok(!('elements' in one));
  assert.equal(one.aspect_ratio, '9:16');
  assert.equal(one.duration, '11');
  assert.equal(plan.buildTask(r(1, 'x', { width: 1000, height: 1040 }), { images: urls(1) }).input.aspect_ratio, '1:1');

  assert.equal(plan.credits(r(2, '', {}, {}, { resolution: '720p' })), 249.7);
  assert.equal(plan.needsPrompt(r(2)), false);

  const bad = (request, pattern) => assert.match(plan.validate(request) || 'ACCEPTÉ', pattern);
  assert.equal(plan.validate(r(4)), null);
  bad(r(5), /4 photos/);
  bad(r(2, '', { duration: 15.6 }), /15 secondes/);
  bad(r(2, '', { duration: 2.5 }), /3 secondes/);
  bad(r(2, '', { width: 640, height: 360 }), /trop petite/);
  bad(r(2, '', {}, { width: 200, height: 900 }), /300 pixels/);
  bad(r(2, '', {}, { ext: 'webp' }), /PNG ou JPEG/);
  bad(r(2, '', { ext: 'webm' }), /MP4 ou MOV/);
  bad(r(2, 'a'.repeat(2501)), /consignes sont trop longues/);
});

test('coût estimé', () => {
  const cost = (output, refs, options) => plan.credits(req(output, refs, { options }));
  assert.equal(cost('image', [], { resolution: '1K' }), 4);
  assert.equal(cost('image', [], { resolution: '8K' }), 18);
  assert.equal(cost('video', [], { resolution: '720p', duration: '4' }), 30); // prix fixe par vidéo
  assert.equal(cost('video', imgs(4), { resolution: '720p', duration: '5' }), 45);
  assert.equal(cost('video', [vid()], { resolution: '720p' }), 63); // 6,4 s arrondies à 7
  assert.equal(cost('video', [vid({ duration: 0 })], { resolution: '720p' }), null);
});

test('limites kie refusées avant de payer', () => {
  const bad = (output, refs, pattern, options = {}) => assert.match(plan.validate(req(output, refs, { options })) || 'ACCEPTÉ', pattern);
  bad('image', imgs(15), /14 images/);
  bad('video', imgs(7), /6 images/);
  bad('video', [vid(), ...imgs(6)], /5 images/);
  bad('image', [vid(), vid()], /Une seule vidéo/);
  bad('video', [vid({ duration: 15.2 })], /15 secondes/);
  bad('video', [{ kind: 'video', youtube: 'https://youtu.be/abc' }], /YouTube/);
  bad('image', [img({ ext: 'webp' })], /PNG ou JPEG/, { background: 'transparent' });
  bad('image', [], /transparence/, { background: 'transparent', outputFormat: 'jpeg' });
  bad('image', [img({ size: 60e6 })], /50 Mo/);
  bad('video', [img({ size: 25e6 })], /20 Mo/);
  bad('image', [vid({ duration: 601 })], /10 minutes/);
  bad('image', [vid({ size: 101 * 1024 * 1024 })], /100 Mo/);
  assert.match(plan.validate(req('image', imgs(14), { role: 'mask' })) || 'ACCEPTÉ', /13 images/); // le masque prend une place
  assert.equal(plan.validate(req('image', imgs(13), { role: 'mask' })), null);
  assert.equal(plan.validate(req('image', imgs(14))), null);
  assert.equal(plan.validate(req('video', [vid({ duration: 15 }), ...imgs(5)])), null);
  assert.equal(plan.validate(req('image', [{ kind: 'video', youtube: 'https://youtu.be/abc' }])), null);
});

test('liens YouTube', () => {
  for (const ok of ['https://youtu.be/a', 'https://www.youtube.com/watch?v=a', 'https://m.youtube.com/watch?v=a']) assert.ok(plan.isYoutube(ok), ok);
  for (const ko of ['', 'youtu.be/a', 'https://youtube.com.evil.net/a', 'javascript:alert(1)']) assert.ok(!plan.isYoutube(ko), ko);
});

test('durée : les choix proposés selon le mode', () => {
  const choices = (refs, over) => plan.choices(req('video', refs, over)).durations;
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  assert.deepEqual(choices([]), [4, 6, 8, 10, 12, 15]);
  assert.deepEqual(choices(imgs(1)), [4, 6, 8, 10, 12, 15]);
  assert.deepEqual(choices(imgs(2)), [4, 6, 8, 10]); // début + fin : 10 s maximum chez kie
  assert.deepEqual(choices(imgs(2), { role: 'reference' }), [8, 10, 12, 15]);
  assert.deepEqual(choices(imgs(5)), range(3, 15));
  assert.deepEqual(choices([vid()]), ['full', 3, 4, 5, 6]); // vidéo de 6,4 s
  assert.deepEqual(choices([vid({ duration: 3 })]), []); // rien à couper
  assert.deepEqual(choices([vid({ duration: 0 })]), []); // durée illisible
  assert.deepEqual(choices([vid({ duration: 9, ext: 'webm' })]), []); // on ne sait pas couper les WebM
  // Trop longue : « toute la vidéo » disparaît, on coupe au maximum du modèle.
  assert.deepEqual(choices([vid({ duration: 40 })]), range(3, 15));
  assert.deepEqual(choices([vid({ duration: 40 }), img()], { role: 'replace', prompt: '' }), range(3, 30));
  assert.deepEqual(choices([vid({ duration: 15.4 }), img()], { role: 'replace' }), ['full', ...range(3, 15)]);
  assert.deepEqual(plan.choices(req('image', [vid()])).durations, []);
});

test('au-delà de 8 s, Veo laisse la place à Gemini Omni', () => {
  const r = (n, duration, over = {}) => req('video', imgs(n), { ...over, options: { duration, resolution: '720p', aspect: n ? 'Auto' : '9:16', translate: true, watermark: 'Moi' } });
  assert.equal(plan.engineOf(r(0, '8')), 'veo');
  assert.equal(plan.engineOf(r(0, '10')), 'omni');
  assert.equal(plan.credits(r(0, '8')), 30);
  assert.equal(plan.credits(r(0, '10')), 90);
  assert.deepEqual(plan.buildTask(r(0, '10')), {
    model: 'google/gemini-omni-flash-1-2', input: { prompt: 'un chat', aspect_ratio: '9:16', resolution: '720p', duration: 10 },
  });
  // 1re et dernière image, pas des « références » : sinon la vidéo ne commencerait pas par la photo.
  assert.deepEqual(plan.buildTask(r(2, '10'), { images: urls(2) }).input, {
    prompt: 'un chat', aspect_ratio: 'auto', resolution: '720p', duration: 10, first_frame_url: 'https://x/0', last_frame_url: 'https://x/1',
  });
  const tall = r(1, '15');
  Object.assign(tall.refs[0], { width: 800, height: 1200 });
  const one = plan.buildTask(tall, { images: urls(1) }).input;
  assert.equal(one.aspect_ratio, '9:16');
  assert.ok(!('last_frame_url' in one) && !('image_urls' in one));
  assert.deepEqual(plan.buildTask(r(3, '12'), { images: urls(3) }).input.image_urls, urls(3));
  assert.equal(plan.engineOf(req('image', [], { options: { duration: '15' } })), 'nano');
  assert.equal(plan.engineOf(req('video', [vid(), img()], { role: 'replace', prompt: '', options: { duration: '15' } })), 'wan');
});

test('garder les premières secondes : prix, limites et requête', () => {
  const MB = 1024 * 1024;
  const swap = (v, duration, prompt = '', i = {}) => req('video', [vid(v), img(i)], { role: 'replace', prompt, options: { resolution: '720p', duration } });
  assert.equal(plan.cutOf(swap({ duration: 11 }, 'full')), null);
  assert.equal(plan.cutOf(swap({ duration: 11 }, '3')), 3);
  assert.equal(plan.cutOf(swap({ duration: 11 }, '12')), null); // plus long que la vidéo
  assert.equal(plan.cutOf(req('image', [vid()], { options: { duration: '3' } })), null);
  assert.equal(plan.credits(swap({ duration: 11 }, '3')), 37.5);
  assert.equal(plan.credits(req('video', [vid()], { options: { resolution: '720p', duration: '3' } })), 27);
  // Une vidéo trop longue ou trop lourde passe une fois coupée.
  assert.equal(plan.validate(swap({ duration: 40, size: 30 * MB }, '5')), null);
  assert.match(plan.validate(swap({ duration: 40, size: 80 * MB }, '30')) || 'ACCEPTÉ', /10 Mo/);
  assert.match(plan.validate(swap({ duration: 40 }, 'full')) || 'ACCEPTÉ', /30 secondes/);
  assert.equal(plan.validate(swap({ duration: 40 }, '3', 'sourire')), null);
  assert.equal(plan.buildTask(swap({ duration: 11 }, '4', 'sourire'), { images: urls(1), video: 'v' }).input.duration, '4');
  assert.ok(!('duration' in plan.buildTask(req('video', [vid()], { options: { duration: '3' } }), { video: 'v' }).input));
});

test('tous les réglages proposés ont un prix', () => {
  const all = [req('image'), req('image', imgs(1)), req('image', imgs(1), { role: 'mask' }), req('video'), req('video', imgs(1)), req('video', imgs(3)), req('video', imgs(5)), req('video', [vid()]), req('video', [vid(), img()], { role: 'replace' }), req('video', [vid(), img()], { role: 'replace', prompt: '' })];
  for (const r of all) for (const resolution of plan.choices(r).resolutions) {
    assert.ok(plan.credits({ ...r, options: { resolution, duration: '8' } }) > 0, `${plan.modeOf(r)} ${resolution}`);
  }
});
