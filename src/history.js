// history.js — mémoire des créations : description, réglages et tâche kie de chacune.
// Une tâche est notée dès que kie l'accepte, donc retrouvable si Nova est fermée avant la fin.
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { MODES } = require('./plan');

const VIDEO = ['mp4', 'mov', 'webm'];
const NAME = /^([a-z0-9-]+?)-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)(?:-\d+)?\.(png|jpe?g|webp|mp4|mov|webm)$/i;

// Écrit à côté puis renomme : une coupure de courant ne laisse pas un fichier à moitié écrit.
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}

// Création d'une version de Nova sans historique : on ne connaît que le nom du fichier.
function fromFile(dir, name) {
  const m = NAME.exec(name);
  if (!m) return null;
  const [, mode, day, h, min, s, ext] = m;
  const kind = VIDEO.includes(ext.toLowerCase()) ? 'video' : 'image';
  const label = MODES[mode] ? MODES[mode].label : kind === 'video' ? 'Vidéo' : 'Image';
  return { id: `file:${name}`, status: 'done', kind, label, createdAt: Date.parse(`${day}T${h}:${min}:${s}Z`), file: path.join(dir, name) };
}

function openHistory(file) {
  let entries = [];
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(saved)) throw new Error('format inattendu');
    entries = saved;
  } catch (e) {
    // Illisible : on le met de côté au lieu de l'écraser, il peut contenir une tâche payée.
    if (e.code !== 'ENOENT') try { fs.renameSync(file, `${file}.illisible`); } catch { /* tant pis */ }
  }
  const save = () => writeJson(file, entries);

  return {
    add(entry) {
      const full = { id: randomUUID(), status: 'pending', createdAt: Date.now(), ...entry };
      entries.push(full);
      save();
      return full;
    },
    update(id, patch) {
      const entry = entries.find((e) => e.id === id);
      if (entry) { Object.assign(entry, patch); save(); }
      return entry;
    },
    remove(id) {
      entries = entries.filter((e) => e.id !== id);
      save();
    },
    pending: () => entries.filter((e) => e.status === 'pending'),
    // Les plus récentes d'abord. Un fichier effacé ou déplacé n'est plus montré.
    list(dir) {
      const known = new Set(entries.filter((e) => e.file).map((e) => path.resolve(e.file).toLowerCase()));
      let names = [];
      try { names = fs.readdirSync(dir); } catch { /* dossier absent */ }
      const older = names.map((n) => fromFile(dir, n)).filter((e) => e && !known.has(path.resolve(e.file).toLowerCase()));
      return [...entries.filter((e) => e.status === 'pending' || fs.existsSync(e.file)), ...older]
        .sort((a, b) => b.createdAt - a.createdAt);
    },
  };
}

module.exports = { openHistory, writeJson };
