# Nova

Application de bureau Windows pour créer des images et des vidéos avec l'IA, en payant à l'usage avec une clé [kie.ai](https://kie.ai) (pas d'abonnement).

## Ce que Nova sait faire

On choisit la sortie (image ou vidéo) et on ajoute des références si on veut. Nova prend le bon modèle et affiche le coût avant de générer.

| Références | Sortie image (Nano Banana 3) | Sortie vidéo |
|---|---|---|
| Aucune | depuis une description | depuis une description (Veo 3.1 Lite) |
| Images | modifier, combiner (14 max), retoucher une zone peinte | animer 1 photo, transition entre 2, s'en inspirer (Veo jusqu'à 3 images, Gemini Omni 1.2 Flash de 4 à 6) |
| Une vidéo | image tirée d'un fichier ou d'un lien YouTube | transformer la vidéo, 15 s max (Gemini Omni 1.2 Flash) ; avec une photo, remplacer la personne : 1 photo, 30 s max (Wan 2.2 Animate) ou jusqu'à 4 photos et des consignes, 15 s max, sans le son (Kling 3.0 Omni) |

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
- `src/main.js`, `src/preload.js` : process principal et pont vers l'interface
- `src/renderer/` : interface
- `DESIGN.md` : ligne directrice visuelle

## Clé API

La clé se colle dans les réglages. Elle est enregistrée en clair dans `%APPDATA%\Nova\config.json`, jamais dans ce dépôt.
