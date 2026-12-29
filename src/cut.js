// cut.js — garde les premières secondes d'une vidéo MP4 ou MOV, sans réencoder
// (copie directe : rapide et sans perte). Process principal uniquement.
const mb = require('mediabunny');

const open = (file) => new mb.Input({ source: new mb.FilePathSource(file), formats: [mb.MP4, mb.QTFF] });

async function durationOf(file) {
  const input = open(file);
  try {
    return await input.computeDuration();
  } finally {
    input.dispose();
  }
}

async function copyStart(src, dest, end) {
  const input = open(src);
  try {
    const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target: new mb.FilePathTarget(dest) });
    const job = await mb.Conversion.init({ input, output, trim: { start: 0, end }, showWarnings: false });
    const kept = new Set(job.utilizedTracks.map((t) => t.type));
    const lost = job.discardedTracks.map(({ track }) => track.type);
    if (!job.isValid || !kept.has('video')) throw new Error('Nova ne sait pas couper cette vidéo. Raccourcis-la avec une autre application, puis ajoute-la de nouveau.');
    if (lost.includes('audio') && !kept.has('audio')) throw new Error('Couper cette vidéo lui ferait perdre le son. Raccourcis-la avec une autre application, puis ajoute-la de nouveau.');
    await job.execute();
  } finally {
    input.dispose();
  }
}

// Une copie s'arrête sur une image entière, parfois un peu après la durée demandée
// (jusqu'à 0,4 s sur une vidéo à 5 images/s). Avec strict, on recule jusqu'à passer
// dessous : kie refuse ce qui dépasse la limite du modèle.
async function cutVideo(src, dest, seconds, { strict = true } = {}) {
  let end = seconds;
  for (let tries = 0; tries < 6; tries++) {
    await copyStart(src, dest, end);
    const duration = await durationOf(dest);
    if (!strict || duration <= seconds + 0.001) return duration;
    end -= duration - seconds;
  }
  throw new Error('Nova n\'arrive pas à couper cette vidéo à la bonne durée. Choisis une autre durée.');
}

module.exports = { cutVideo, durationOf };
