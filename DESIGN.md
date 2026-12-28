# Nova — Ligne directrice design

**Direction artistique : « Atelier noir »** — noir mat + un seul accent ambre, grille nette,
zéro dégradé, bords sobres, motion rapide et discrète. Objectif : original mais simple,
sort du look « violet IA » générique.

## Principes
1. **Un seul accent** (ambre) — il sert aux actions et aux états importants, nulle part ailleurs.
2. **Zéro dégradé.** Les surfaces se distinguent par la valeur (du plus sombre au plus clair) et des **bordures 1px**, pas par des ombres lourdes.
3. **Hiérarchie par le contraste typographique**, pas par la couleur.
4. **Motion = sens** : court (150–450 ms), jamais décoratif à l'excès, respecte `prefers-reduced-motion`.
5. **Icônes SVG uniquement** (trait 1.8, style Lucide) — jamais d'emoji comme icône.

## Jetons de couleur (voir `:root` dans `styles.css`)
| Rôle | Valeur |
|------|--------|
| Fond | `#0a0a0b` |
| Surface / carte | `#121214` |
| Surface 2 / 3 | `#17171a` / `#1e1e22` |
| Bordure | `#26262b` (forte `#34343b`) |
| Texte | `#ededed` · Atténué `#8a8a92` |
| **Accent (ambre)** | `#ffb020` (survol `#ffc24d`) · texte sur accent `#0a0a0b` |
| Erreur / OK | `#ff5d5d` / `#7cf0a0` |

## Typographie
- **Space Grotesk** (400/500/600/700), embarquée en local (`fonts/`, `fonts.css`) — fonctionne hors-ligne.
- Corps 15 px, titres de section en capitales atténuées (lettre-espacement).

## Espacement & formes
- Rayons : `--radius 7px`, `--radius-lg 10px`. Pas de coins très ronds.
- Transitions UI : `--dur .18s`.

## Motion (GSAP, embarqué `vendor/gsap.min.js`)
- Entrée : cascade `power2.out` sur l'en-tête et le panneau.
- Nouvelle création : `back.out(1.4)` (opacity + scale + y).
- Modale : fade + léger scale `back.out(1.2)`.
- Toujours conditionné à `!prefers-reduced-motion`.

## Fenêtre
- Barre de titre masquée + `titleBarOverlay` (couleur = fond) → la barre native **fusionne** avec l'en-tête, aucun « trait » de séparation. En-tête = zone déplaçable ; les boutons sont `no-drag`.

## À éviter
- Dégradés, emojis-icônes, deuxième couleur d'accent, ombres portées marquées, animations longues ou systématiques.
