# Nova

Application de bureau Windows pour créer des images et des vidéos avec l'IA, en payant à l'usage avec une clé [kie.ai](https://kie.ai) (pas d'abonnement).

## Ce que Nova sait faire

On choisit la sortie (image ou vidéo) et on ajoute des références si on veut. Nova prend le bon modèle et affiche le coût avant de générer.

| Références | Sortie image (Nano Banana 3) | Sortie vidéo |
|---|---|---|
| Aucune | depuis une description | depuis une description (Veo 3.1 Lite jusqu'à 8 s, Gemini Omni 1.2 Flash jusqu'à 15 s) |
| Images | modifier, combiner (14 max), retoucher une zone peinte | animer 1 photo, transition entre 2, s'en inspirer (Veo jusqu'à 3 images et 8 s, Gemini Omni 1.2 Flash au-delà) |
| Une vidéo | image tirée d'un fichier ou d'un lien YouTube | transformer la vidéo, 15 s max (Gemini Omni 1.2 Flash) ; avec une photo, remplacer la personne : 1 photo, 30 s max (Wan 2.2 Animate) ou jusqu'à 4 photos et des consignes, 15 s max, sans le son (Kling 3.0 Omni) |

Pour transformer une vidéo ou remplacer une personne, on peut ne garder que les premières secondes (MP4 ou MOV). Une vidéo trop longue est coupée au maximum permis.

La galerie garde les créations, leur description et leurs réglages. On peut les réutiliser comme référence, les reprendre ou les mettre à la corbeille. Si Nova est fermée pendant une génération, le résultat est récupéré au prochain démarrage. Le solde kie s'affiche en haut.

## Commandes

```bash
npm ci
npm start          # lancer l'application
npm test           # logique et client kie, réseau simulé
npm run test:ui    # pilote la vraie fenêtre, kie simulé
npm run dist       # installateur Windows dans dist/
```

Aucun test ne dépense de crédits.

## Organisation

- `src/plan.js` : choix du mode, limites, coût et requête (partagé par l'interface et le process principal)
- `src/kie.js` : client de l'API kie
- `src/cut.js` : découpe des vidéos, sans réencoder ([mediabunny](https://mediabunny.dev), licence MPL-2.0)
- `src/history.js` : historique des créations (`%APPDATA%\Nova\history.json`)
- `src/main.js`, `src/preload.js` : process principal et pont vers l'interface
- `src/renderer/` : interface
- `DESIGN.md` : ligne directrice visuelle

## Clé API

La clé se colle dans les réglages. Elle est chiffrée par Windows pour ce compte et enregistrée dans `%APPDATA%\Nova\config.json`, jamais dans ce dépôt. Sur un autre PC, il faut la recoller.
