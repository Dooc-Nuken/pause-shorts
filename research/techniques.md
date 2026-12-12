# Recherche — Techniques anti-scroll à ajouter

> 2026-12-12 — Claude (sous-agent web). Outils étudiés : one sec, ScreenZen, Clearspace, Opal, Unhook, DF Tube, News Feed Eradicator, IGPlus, LeechBlock.

Faisabilité : F facile, M moyen (sélecteurs DOM fragiles). Classées impact/effort.

| # | Technique | Description | Source | Fais. | Impact | Retenue v1 |
|---|---|---|---|---|---|---|
| 1 | Respiration avant ouverture | 5-10 s animées, puis « Continuer » / « Finalement non » au même niveau | one sec, ScreenZen | F | ★★★ | oui (#9) |
| 2 | Intention déclarée | « Tu viens pour quoi ? », affichée pendant la session | one sec, Clearspace | F | ★★★ | oui (#9) |
| 3 | Budget de session à l'entrée | 2, 5, 10 min ou N vidéos, rappel de son propre choix | Clearspace | F | ★★★ | oui (#9) |
| 4 | Délai progressif | attente qui grandit à chaque ouverture du jour, plafonnée | ScreenZen | F | ★★ | plus tard |
| 5 | Points d'arrêt naturels | carte « 10 vidéos vues, 7 min » qui casse le scroll infini | Polito, CHT | M | ★★★ | oui (#5, au temps) |
| 6 | Compteur vidéos et ouvertures | « vidéo n° 23 · 4e ouverture » | ScreenZen, Opal | F/M | ★★ | oui (#4) |
| 7 | Masquer points d'entrée | onglet et étagère Shorts, onglet Reels | Unhook, DF Tube | M | ★★★ | oui (#10) |
| 8 | Remplacer le fil | citation + stat + intention à la place des recommandations | News Feed Eradicator | M | ★★ | plus tard |
| 9 | Effet visuel progressif | désaturation qui monte avec le temps | Meinhardt 2026 | F | ★★ | oui (#7, option) |
| 10 | Humeur avant/après | 3 émojis entrée/sortie, corrélation dans le rapport | one sec | F | ★★ | plus tard |
| 11 | Rappel du soir | message à partir d'une heure, à la fin de la vidéo | YouTube Bedtime | F | ★★ | plus tard |
| 12 | Alternatives personnelles | 3 activités tirées de sa liste sur l'écran de pause | Clearspace | F | ★ | oui (#5) |
| 13 | Masquer likes et vues | retirer la preuve sociale | IGPlus, Unhook | M | ★ | plus tard |
| 14 | Rapport hebdo, meilleure série | série positive sans signaler la casse | Opal | F | ★ | oui (#3, série) |

Hors classement : rediriger `/shorts` vers `/feed/subscriptions` (YouTube seul).

## Preuves clés
- one sec (PNAS, 280 pers., 6 sem.) : 36 % des ouvertures abandonnées, −37 % de tentatives. Le « 57 % » vient du marketing.
- Haliburton CHI 2024 (1 039 pers.) : ouvertures plus intentionnelles, mais rechute rapide sans l'outil.
- Meinhardt 2026 : le pop-up s'use vite, l'effet visuel graduel tient mieux ; pop-up meilleur pour les impulsifs → proposer les deux.
- Niveaux de gris : −20 à −39 min/j, surtout réseaux sociaux, peu sur la vidéo.

## Pièges
- Action exigée à chaque vidéo : 53 % frustrés, temps passé en hausse (Ruiz 2024). Espacer.
- Même intervention toujours : habituation. Faire tourner (one sec : respiration, miroir, journal, texte).
- Instagram et TikTok : classes CSS obfusquées → cibler URL, `aria-label`, `<video>` + `MutationObserver`.
- `GM_setValue` partagé par script, pas par domaine : un seul stockage pour les 3 sites.

## Sources
- https://pmc.ncbi.nlm.nih.gov/articles/PMC9974409 · https://arxiv.org/html/2401.16668v2 · https://one-sec.app
- https://play.google.com/store/apps/details?id=com.screenzen · https://apps.apple.com/us/app/clearspace-screentime-control/id1572515807
- https://chrome.google.com/webstore/detail/unhook-remove-youtube-rec/khncfooichmfjbepaaaebmommgaepoid/ · https://addons.mozilla.org/firefox/addon/news-feed-eradicator
- https://elite.polito.it/research/initiatives/digital-attention-heuristics · https://arxiv.org/abs/2607.15818 · https://arxiv.org/html/2407.18803v3
- https://journals.sagepub.com/doi/10.1177/20501579231212062 · https://support.google.com/youtube/answer/9884905
