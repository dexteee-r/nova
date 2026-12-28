// plan.js — à partir de la sortie voulue et des références, décide quel mode kie
// utiliser, vérifie les limites, estime le coût et construit la requête.
// Aucune dépendance : chargé à la fois par le process principal (require) et par
// l'interface (<script>), pour que le coût affiché corresponde à ce qui est envoyé.
(function (root) {
  const USD_PER_CREDIT = 0.005;
  const MB = 1024 * 1024;

  const VEO = 'Veo 3.1 Lite';
  const NANO = 'Nano Banana 3';
  const OMNI = 'Gemini Omni 1.2 Flash';
  const WAN = 'Wan 2.2 Animate';
  const KLING = 'Kling 3.0 Omni';

  const MODES = {
    'img-text': { engine: 'nano', model: NANO, label: 'Image depuis ta description' },
    'img-ref': { engine: 'nano', model: NANO, label: 'Image à partir de tes références' },
    'img-mask': { engine: 'nano', model: NANO, label: 'Retouche de la zone peinte' },
    'vid-text': { engine: 'veo', model: VEO, label: 'Vidéo depuis ta description' },
    'vid-frames': { engine: 'veo', model: VEO, label: 'Animation de ta photo' },
    'vid-ref': { engine: 'veo', model: VEO, label: 'Vidéo inspirée de tes images' },
    'vid-omni-ref': { engine: 'omni', model: OMNI, label: 'Vidéo inspirée de tes images' },
    'vid-edit': { engine: 'omni', model: OMNI, label: 'Transformation de ta vidéo' },
    'vid-replace': { engine: 'wan', model: WAN, label: 'Remplacement de la personne' },
    'vid-replace-pro': { engine: 'kling', model: KLING, label: 'Remplacement précis de la personne' },
  };

  const NANO_ASPECTS = ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '21:9', '4:1', '1:4', '8:1', '1:8'];
  const CREDITS = {
    nano: { '1K': 4, '2K': 6, '4K': 9, '8K': 18 }, // par image
    veo: { '720p': 30, '1080p': 35, '4k': 150 }, // par vidéo, quelle que soit la durée
    omni: { '360p': 4, '720p': 9, '1080p': 10, '4k': 22 }, // par seconde
    wan: { '480p': 6, '580p': 9.5, '720p': 12.5 }, // par seconde
    kling: { '720p': 22.7, '1080p': 30.2, '4k': 75.5 }, // par seconde
  };

  const images = (req) => (req.refs || []).filter((r) => r.kind === 'image');
  const videos = (req) => (req.refs || []).filter((r) => r.kind === 'video');

  // Usages possibles des images, dans l'ordre d'affichage (le 1er est le défaut).
  function rolesFor(req) {
    const n = images(req).length;
    // Proposé dès qu'une vidéo est là, même sans photo : sinon personne ne le trouve.
    if (videos(req).length) return req.output === 'video' ? ['transform', 'replace'] : [];
    if (!n) return [];
    if (req.output === 'image') return ['edit', 'mask'];
    return n <= 2 ? ['frames', 'reference'] : [];
  }

  function roleOf(req) {
    const roles = rolesFor(req);
    return roles.includes(req.role) ? req.role : roles[0] || null;
  }

  function modeOf(req) {
    const n = images(req).length;
    const v = videos(req).length;
    const role = roleOf(req);
    if (req.output === 'image') {
      if (role === 'mask') return 'img-mask';
      return n || v ? 'img-ref' : 'img-text';
    }
    if (v && role === 'replace') {
      // Wan (moins cher) ne lit ni texte ni 2e photo : on passe à Kling dès qu'il y en a.
      return n > 1 || (req.prompt || '').trim() ? 'vid-replace-pro' : 'vid-replace';
    }
    if (v) return 'vid-edit';
    if (!n) return 'vid-text';
    if (role === 'frames') return 'vid-frames';
    return n <= 3 ? 'vid-ref' : 'vid-omni-ref';
  }

  function labelOf(req) {
    const mode = modeOf(req);
    if (mode === 'vid-frames' && images(req).length === 2) return 'Transition entre tes 2 images';
    return MODES[mode].label;
  }

  // Pour remplacer une personne, les consignes sont facultatives.
  const isReplace = (mode) => mode === 'vid-replace' || mode === 'vid-replace-pro';
  const needsPrompt = (req) => !isReplace(modeOf(req));

  // Choix proposés pour ce mode ; une liste vide = réglage imposé par kie.
  function choices(req) {
    const mode = modeOf(req);
    const engine = MODES[mode].engine;
    if (engine === 'nano') {
      return { aspects: mode === 'img-mask' ? [] : NANO_ASPECTS, resolutions: ['1K', '2K', '4K', '8K'], durations: [] };
    }
    if (engine === 'veo') {
      return {
        aspects: mode === 'vid-text' ? ['16:9', '9:16'] : ['Auto', '16:9', '9:16'],
        resolutions: ['720p', '1080p', '4k'],
        durations: mode === 'vid-ref' ? [] : [4, 6, 8],
      };
    }
    if (engine === 'kling') return { aspects: [], resolutions: ['720p', '1080p', '4k'], durations: [] };
    if (engine === 'wan') return { aspects: [], resolutions: ['480p', '580p', '720p'], durations: [] }; // format et durée suivent la vidéo
    return {
      aspects: ['auto', '16:9', '9:16'],
      resolutions: ['360p', '720p', '1080p', '4k'],
      durations: mode === 'vid-edit' ? [] : [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    };
  }

  function isYoutube(url) {
    try {
      const u = new URL(url);
      return /^https?:$/.test(u.protocol) && /^((www|m)\.)?youtube\.com$|^youtu\.be$/.test(u.hostname);
    } catch {
      return false;
    }
  }

  // Limites de Kling 3.0 Omni. Une dimension à 0 = illisible ici : on laisse kie décider.
  function validateKling(video, imgs, prompt) {
    if (imgs.length > 4) return '4 photos maximum pour remplacer la personne.';
    if (video.duration > 15.5) return `Ta vidéo dure ${Math.ceil(video.duration)} s : 15 secondes maximum avec plusieurs photos ou des consignes.`;
    if (video.duration && video.duration < 3) return 'La vidéo doit durer au moins 3 secondes.';
    if (video.width && Math.min(video.width, video.height) < 700) return `Ta vidéo est trop petite (${video.width} × ${video.height}) : il faut au moins 700 pixels de côté. Sans consigne et avec une seule photo, elle passe.`;
    if (imgs.some((r) => r.ext === 'webp')) return 'Tes photos doivent être en PNG ou JPEG (pas WebP).';
    if (imgs.some((r) => r.width && Math.min(r.width, r.height) < 300)) return 'Une photo est trop petite : il faut au moins 300 pixels de côté.';
    if ((prompt || '').trim().length > 2500) return 'Tes consignes sont trop longues : 2500 caractères maximum.';
    return null;
  }

  // Renvoie un message d'erreur en clair, ou null si la requête est valable.
  function validate(req) {
    const mode = modeOf(req);
    const imgs = images(req);
    const vids = videos(req);
    const opts = req.options || {};

    if (vids.length > 1) return 'Une seule vidéo de référence à la fois.';

    if (req.output === 'image') {
      const max = mode === 'img-mask' ? 13 : 14;
      if (imgs.length > max) return `${max} images maximum pour créer une image.`;
      const heavy = imgs.find((r) => r.size > 50 * MB);
      if (heavy) return `« ${heavy.name} » dépasse 50 Mo.`;
      if (mode !== 'img-mask' && opts.background && opts.background !== 'auto') {
        if (imgs.some((r) => r.ext === 'webp')) return 'Avec un fond transparent ou opaque, tes images doivent être en PNG ou JPEG (pas WebP).';
        if (opts.background === 'transparent' && opts.outputFormat === 'jpeg') return 'Le JPEG ne gère pas la transparence : choisis PNG ou WebP.';
      }
      if (vids[0] && vids[0].duration > 600) return 'La vidéo de référence doit durer 10 minutes maximum.';
    } else {
      const max = vids.length ? 5 : 6;
      if (imgs.length > max) return `${max} images maximum pour créer une vidéo${vids.length ? ' avec une vidéo de référence' : ''}.`;
      const heavy = imgs.find((r) => r.size > 20 * MB);
      if (heavy) return `« ${heavy.name} » dépasse 20 Mo.`;
      if (vids[0] && vids[0].youtube) return 'Un lien YouTube ne marche que pour créer une image. Pour créer une vidéo, ajoute un fichier vidéo.';
      if (isReplace(mode)) {
        if (!imgs.length) return 'Ajoute une photo de la nouvelle personne.';
        if (!['mp4', 'mov'].includes(vids[0].ext)) return 'Pour remplacer la personne, la vidéo doit être en MP4 ou MOV.';
        if (mode === 'vid-replace-pro') return validateKling(vids[0], imgs, req.prompt);
        if (vids[0].duration > 30) return `Ta vidéo dure ${Math.ceil(vids[0].duration)} s : 30 secondes maximum pour remplacer la personne.`;
        if (vids[0].size > 10 * MB) return 'Pour remplacer la personne : la vidéo dépasse 10 Mo.';
        if (imgs[0].size > 10 * MB) return 'Pour remplacer la personne : la photo dépasse 10 Mo.';
        return null;
      }
      if (vids[0] && vids[0].duration > 15) return `Ta vidéo dure ${Math.ceil(vids[0].duration)} s : 15 secondes maximum pour la transformer.`;
    }
    if (vids[0] && vids[0].youtube && !isYoutube(vids[0].youtube)) return 'Ce lien YouTube n\'est pas valide.';
    if (vids[0] && vids[0].size > 100 * MB) return 'La vidéo de référence dépasse 100 Mo.';
    return null;
  }

  // Crédits estimés, ou null si on ne peut pas savoir (durée de la vidéo illisible).
  function credits(req) {
    const mode = modeOf(req);
    const { engine } = MODES[mode];
    const opts = req.options || {};
    const rate = CREDITS[engine][opts.resolution];
    if (!rate) return null;
    if (engine === 'nano' || engine === 'veo') return rate;
    const seconds = videos(req).length ? Math.ceil(videos(req)[0].duration || 0) : Number(opts.duration);
    return seconds ? Math.round(rate * seconds * 10) / 10 : null;
  }

  function omniAspect(req, aspect) {
    const v = videos(req)[0];
    // Sans image de référence, kie traite "auto" comme 16:9 : une vidéo verticale
    // serait recadrée. On déduit donc l'orientation de la vidéo elle-même.
    if (aspect === 'auto' && v && v.width && v.height) return v.height > v.width ? '9:16' : '16:9';
    return aspect;
  }

  function closestAspect({ width, height }) {
    if (!width || !height) return '16:9';
    const gap = ([w, h]) => Math.abs(Math.log((width / height) / (w / h)));
    return [[16, 9], [9, 16], [1, 1]].sort((a, b) => gap(a) - gap(b))[0].join(':');
  }

  function klingInput(req, prompt, urls, resolution) {
    const video = videos(req)[0];
    const several = urls.images.length > 1;
    const who = several ? '@new_person' : 'the person shown in the reference image';
    const input = {
      prompt: `Replace the main person in the video with ${who}. Keep the original movements, camera, framing, lighting and background.${prompt ? ` Additional instructions: ${prompt}` : ''}`,
      video_urls: [urls.video],
      resolution,
      audio: false, // imposé par kie quand il y a une vidéo
    };
    if (several) {
      // Un seul personnage vu sous plusieurs angles (kie en demande 2 à 4).
      input.elements = [{ name: 'new_person', description: 'The person who replaces the main person of the video', element_input_urls: urls.images }];
      input.aspect_ratio = 'auto';
    } else {
      // Avec image_urls, kie refuse « auto » : on donne le format et la durée de la vidéo.
      input.image_urls = urls.images;
      input.aspect_ratio = closestAspect(video);
      if (video.duration) input.duration = String(Math.min(15, Math.round(video.duration)));
    }
    return input;
  }

  // urls = { images: [], video, mask } : adresses publiques après envoi à kie.
  function buildTask(req, urls = {}) {
    const mode = modeOf(req);
    const { engine } = MODES[mode];
    const opts = req.options || {};
    const imageUrls = urls.images || [];
    const prompt = (req.prompt || '').trim();

    if (engine === 'nano') {
      const masked = mode === 'img-mask';
      const input = {
        prompt,
        aspect_ratio: masked ? 'auto' : opts.aspect || 'auto',
        resolution: opts.resolution || '1K',
        background: masked ? 'auto' : opts.background || 'auto',
      };
      if (opts.outputFormat && opts.outputFormat !== 'auto') input.output_format = opts.outputFormat;
      if (imageUrls.length) input.image_input = imageUrls;
      if (urls.video) input.video_url = urls.video;
      if (masked) input.mask_url = urls.mask;
      return { model: 'nano-banana-3', input };
    }

    if (engine === 'veo') {
      const input = {
        model: 'veo3_lite',
        prompt,
        generation_type: { 'vid-text': 'TEXT_2_VIDEO', 'vid-frames': 'FIRST_AND_LAST_FRAMES_2_VIDEO', 'vid-ref': 'REFERENCE_2_VIDEO' }[mode],
        aspect_ratio: opts.aspect || '16:9',
        resolution: opts.resolution || '720p',
        duration: mode === 'vid-ref' ? 8 : Number(opts.duration) || 8, // référence : 8 s imposées
      };
      if (imageUrls.length) input.image_urls = imageUrls;
      if (opts.translate) input.enable_translation = true;
      if (opts.watermark && opts.watermark.trim()) input.watermark = opts.watermark.trim();
      return { model: 'veo-3-1', input };
    }

    if (engine === 'kling') {
      return { model: 'kling-3.0-omni/transformation', input: klingInput(req, prompt, { ...urls, images: imageUrls }, opts.resolution || '720p') };
    }

    if (engine === 'wan') {
      return {
        model: 'wan/2-2-animate-replace',
        input: { video_url: urls.video, image_url: imageUrls[0], resolution: opts.resolution || '480p', nsfw_checker: true },
      };
    }

    const input = { prompt, aspect_ratio: omniAspect(req, opts.aspect || 'auto'), resolution: opts.resolution || '720p' };
    if (imageUrls.length) input.image_urls = imageUrls;
    if (mode === 'vid-edit') input.video_list = [urls.video]; // pas de duration : kie suit la vidéo
    else input.duration = Number(opts.duration) || 8;
    return { model: 'google/gemini-omni-flash-1-2', input };
  }

  const api = { USD_PER_CREDIT, MODES, images, videos, rolesFor, roleOf, modeOf, labelOf, isReplace, needsPrompt, choices, isYoutube, validate, credits, buildTask };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NovaPlan = api;
})(typeof window !== 'undefined' ? window : globalThis);
