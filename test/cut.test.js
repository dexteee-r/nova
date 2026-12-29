// Découpe de vraies petites vidéos, sans réseau.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cutVideo, durationOf } = require('../src/cut');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-cut-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const fixture = (f) => path.join(__dirname, 'fixtures', f);
const out = path.join(tmp, 'coupe.mp4');

test('la vidéo coupée ne dépasse jamais la durée demandée', async () => {
  for (const [file, seconds] of [['clip.mp4', 2], ['hd.mp4', 3], ['long.mp4', 15], ['long.mp4', 5], ['son.mov', 2]]) {
    const announced = await cutVideo(fixture(file), out, seconds);
    const real = await durationOf(out);
    assert.equal(announced, real);
    assert.ok(real <= seconds + 0.001 && real > seconds - 0.7, `${file} à ${seconds} s : ${real} s`);
  }
});

test('sans strict, la durée demandée est un minimum (Kling refuse moins de 3 s)', async () => {
  const real = await cutVideo(fixture('hd.mp4'), out, 3, { strict: false });
  assert.ok(real >= 3 && real < 3.2, `${real} s`);
});

test('la découpe garde le son, la taille et l\'original', async () => {
  const mb = require('mediabunny');
  const before = fs.readFileSync(fixture('son.mov'));
  await cutVideo(fixture('son.mov'), out, 2);
  const input = new mb.Input({ source: new mb.FilePathSource(out), formats: mb.ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  assert.ok(await input.getPrimaryAudioTrack(), 'son perdu');
  assert.deepEqual([video.displayWidth, video.displayHeight], [240, 320]); // filmée debout
  input.dispose();
  assert.deepEqual(fs.readFileSync(fixture('son.mov')), before);
});

test('un fichier illisible est refusé avant tout envoi', async () => {
  await assert.rejects(cutVideo(fixture('photo.png'), out, 3));
});
