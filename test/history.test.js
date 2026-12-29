// Historique des créations, dans un dossier temporaire.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openHistory } = require('../src/history');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-histo-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let dir;
let file;
beforeEach(() => { dir = fs.mkdtempSync(path.join(root, 't-')); file = path.join(dir, 'config', 'history.json'); });
const touch = (name) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); return f; };

test('une tâche en cours survit à la fermeture de Nova', () => {
  const { id } = openHistory(file).add({ taskId: 't1', prompt: 'un renard' });
  const again = openHistory(file);
  assert.deepEqual(again.pending().map((e) => [e.id, e.taskId, e.prompt]), [[id, 't1', 'un renard']]);
  again.update(id, { status: 'done', file: touch('img-text-2026-12-29T10-00-00.png') });
  const last = openHistory(file);
  assert.equal(last.pending().length, 0);
  assert.equal(last.list(dir).length, 1); // et pas une 2e fois parce que le fichier est dans le dossier
  assert.equal(last.list(dir)[0].prompt, 'un renard');
});

test('les créations d\'avant l\'historique sont retrouvées, pas les autres fichiers', () => {
  ['img2video-2026-12-28T01-03-33.mp4', 'vid-replace-2026-12-28T16-25-42.mp4', 'img-ref-2026-12-28T01-38-06.jpeg', 'vacances.png', 'img-ref-2026-12-28T01-38-06.txt'].forEach(touch);
  const list = openHistory(file).list(dir);
  assert.deepEqual(list.map((e) => [e.kind, e.label]), [
    ['video', 'Remplacement de la personne'], ['image', 'Image à partir de tes références'], ['video', 'Vidéo'],
  ]);
  assert.equal(new Date(list[0].createdAt).toISOString(), '2026-12-28T16:25:42.000Z');
});

test('un fichier effacé n\'est plus montré, une tâche en cours toujours', () => {
  const h = openHistory(file);
  const f = touch('img-text-2026-12-29T10-00-00.png');
  h.add({ status: 'done', file: f });
  h.add({ taskId: 't2' });
  assert.equal(h.list(dir).length, 2);
  fs.unlinkSync(f);
  assert.deepEqual(h.list(dir).map((e) => e.taskId), ['t2']);
  h.remove(h.list(dir)[0].id);
  assert.equal(openHistory(file).list(dir).length, 0);
});

test('un historique illisible est mis de côté, pas écrasé', () => {
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '[{"taskId":"payée"');
  const h = openHistory(file);
  h.add({ taskId: 'neuve' });
  assert.match(fs.readFileSync(`${file}.illisible`, 'utf8'), /payée/);
  assert.equal(openHistory(file).pending().length, 1);
});
