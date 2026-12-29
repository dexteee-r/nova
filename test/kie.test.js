// Client kie avec un réseau simulé : aucun crédit dépensé.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const kie = require('../src/kie');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const success = { code: 200, data: { state: 'success', resultJson: '{"resultUrls":["https://x/a.png"]}' } };

test('extractUrls lit toutes les formes de réponse connues', () => {
  assert.deepEqual(kie.extractUrls('{"resultUrls":["a"]}'), ['a']);
  assert.deepEqual(kie.extractUrls({ resultUrls: ['b'] }), ['b']);
  assert.deepEqual(kie.extractUrls('{"data":{"origin_urls":["720"]}}'), ['720']);
  assert.deepEqual(kie.extractUrls('{"resultUrl":"c"}'), ['c']);
  for (const bad of ['', null, 'pas du json', '{"foo":1}']) assert.deepEqual(kie.extractUrls(bad), []);
});

test('extractUrls préfère la vidéo HD payée à la version 720p', () => {
  assert.deepEqual(kie.extractUrls({ data: { origin_urls: ['720'], result_urls: ['hd'] } }), ['hd']);
});

test('une coupure réseau pendant l\'attente ne perd pas la génération', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw new Error('réseau coupé');
    if (calls === 2) return reply('<html>502</html>', 502);
    if (calls === 3) return reply({ code: 429, msg: 'slow down' });
    return reply(success);
  };
  const { urls } = await kie.waitForResult('k', 't', { intervalMs: 1 });
  assert.deepEqual(urls, ['https://x/a.png']);
  assert.equal(calls, 4);
});

test('une panne qui dure finit par être signalée', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('réseau coupé'); };
  await assert.rejects(kie.waitForResult('k', 't', { intervalMs: 1, maxFailures: 3 }), /Connexion à kie impossible/);
  assert.equal(calls, 3);
});

test('une clé refusée arrête tout de suite', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return reply({ code: 401, msg: 'no' }); };
  await assert.rejects(kie.waitForResult('k', 't', { intervalMs: 1 }), /401/);
  assert.equal(calls, 1);
});

test('un échec kie remonte sa raison, et l\'attente finit par expirer', async () => {
  globalThis.fetch = async () => reply({ code: 200, data: { state: 'fail', failMsg: 'contenu refusé' } });
  await assert.rejects(kie.waitForResult('k', 't', { intervalMs: 1 }), /contenu refusé/);
  globalThis.fetch = async () => reply({ code: 200, data: { state: 'generating' } });
  await assert.rejects(kie.waitForResult('k', 't', { intervalMs: 1, timeoutMs: 20 }), /payer deux fois/);
});

test('un refus de Google est expliqué en français', async () => {
  const fail = (failMsg) => { globalThis.fetch = async () => reply({ code: 200, data: { state: 'fail', failMsg } }); return kie.waitForResult('k', 't', { intervalMs: 1 }); };
  await assert.rejects(fail('Our policies prevent editing or generating speech for people in uploaded videos.'), /Remplacer la personne/);
  await assert.rejects(fail('Blocked by our safety policy'), (e) => /règles du modèle/.test(e.message) && /Blocked by/.test(e.message) && !/Remplacer/.test(e.message));
  await assert.rejects(fail('internal error'), /Génération échouée : internal error/);
});

test('seul un vrai refus de kie est définitif', async () => {
  const outcome = async (body, opts) => { globalThis.fetch = async () => reply(body); return kie.waitForResult('k', 't', { intervalMs: 1, ...opts }).catch((e) => !!e.refused); };
  assert.equal(await outcome({ code: 200, data: { state: 'fail', failMsg: 'non' } }), true);
  assert.equal(await outcome({ code: 200, data: { state: 'generating' } }, { timeoutMs: 10 }), false);
  assert.equal(await outcome({ code: 401, msg: 'no' }), false);
});

test('solde : lu tel quel, une clé refusée est reconnue', async () => {
  let asked;
  globalThis.fetch = async (url, { headers }) => { asked = [url, headers.Authorization]; return reply({ code: 200, msg: 'success', data: 100.5 }); };
  assert.equal(await kie.getCredits('k'), 100.5);
  assert.deepEqual(asked, ['https://api.kie.ai/api/v1/chat/credit', 'Bearer k']);
  globalThis.fetch = async () => reply({ code: 200, data: 0 });
  assert.equal(await kie.getCredits('k'), 0);
  globalThis.fetch = async () => reply({ code: 401, msg: 'no' });
  await assert.rejects(kie.getCredits('k'), (e) => e.badKey === true);
  globalThis.fetch = async () => reply({ code: 200, data: null });
  await assert.rejects(kie.getCredits('k'), /solde/);
});

test('chaque envoi a un nom unique et le bon type', async () => {
  const sent = [];
  globalThis.fetch = async (_url, { body }) => { sent.push(body); return reply({ code: 200, data: { downloadUrl: 'https://x/up' } }); };
  await kie.uploadBuffer('k', Buffer.from('1'), 'jpg');
  await kie.uploadBuffer('k', Buffer.from('2'), 'jpg');
  assert.notEqual(sent[0].get('fileName'), sent[1].get('fileName'));
  assert.match(sent[0].get('fileName'), /\.jpg$/);
  assert.equal(sent[0].get('file').type, 'image/jpeg');
});
