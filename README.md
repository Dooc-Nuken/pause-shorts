# Pause Shorts

Userscript (Tampermonkey, Violentmonkey) qui rend visible le temps passé sur les vidéos courtes :
YouTube Shorts, Instagram Reels et TikTok. Il ne bloque rien de lui-même. Il montre le temps,
propose des pauses et donne des outils que l'on choisit d'utiliser.

> Le but : donner conscience et pouvoir d'action. Rien n'est imposé. Les outils servent à sortir
> de la boucle créée par les émotions et les algorithmes, quand on le décide.

## Installer

1. Installer [Tampermonkey](https://www.tampermonkey.net/) ou [Violentmonkey](https://violentmonkey.github.io/).
2. Ouvrir [pause-shorts.user.js](https://raw.githubusercontent.com/Dooc-Nuken/pause-shorts/main/pause-shorts.user.js) : l'extension propose l'installation.

Rien n'est envoyé nulle part : toutes les données restent dans le stockage de l'extension.

## Ce que fait le script

- **Compteur** : badge discret avec le temps du jour, le numéro de la vidéo et le nombre d'ouvertures.
  Le temps compté est celui d’une vidéo qui joue dans un onglet visible ; deux fenêtres côte à côte ne comptent pas double.
  Si le script ne trouve pas la vidéo ou ne peut pas enregistrer, le badge le dit.
- **Écran d'entrée** : quelques secondes de respiration, « Tu viens pour quoi ? », budget de session.
- **Point d'arrêt** toutes les 20 min (réglable), toujours à la fin de la vidéo en cours : temps du jour, citation, question, alternatives. « J'arrête là » en premier, « Continuer » toujours là.
- **Objectif dépassé** : avertissement factuel et message à lire, « Continuer » actif après quelques secondes.
- **Noir et blanc** proposé après la Xe fois où l'on continue, ou désaturation progressive.
- **Blocage volontaire** (15 min, 1 h, chrono, jusqu'à une heure, jusqu'à demain, toujours) par appui long de 3 s. Le lever demande une minute d'attente.
- **Stats** : moyennes 7 et 30 jours, 14 derniers jours, par plateforme, jours sous l'objectif.
- **BrainPoints** : total et historique des points, grade actuel, meilleur grade et temps jusqu'au prochain palier dans le panneau.
- **RotPoints et barre intel / rot** : le temps regardé rapporté à une journée de 16 h (2 RP par minute au-delà de l'objectif ou du budget), et deux barres BP / RP (7 derniers jours, depuis l'installation).
- **Effacer du rot** : dépenser des BP (1 pour 1 RP, réglable) par appui long. Le total de BP gagnés, les grades et les badges ne changent pas.
- **Record de grade** : ton compagnon (Moni ou Glitch) fête un nouveau record ; après une session non contrôlée, un message neutre rappelle le record. Au prochain écran, jamais pendant une vidéo.
- **Badges** : BrainBadges et RotBadges, avec les conditions à venir et les dates d'obtention.
- **Masquer** l'onglet et les étagères Shorts (YouTube) et l'onglet Reels (Instagram), en option.

Clic sur le badge, ou menu de l'extension « Stats et réglages », pour tout régler.
Le pourquoi de chaque choix : [`specs/v1.md`](specs/v1.md) et [`research/`](research/).

## Tests

Les deux suites tournent sur chaque PR (`.github/workflows/tests.yml`).

```
node --test "tests/*.test.js"
```

Test de bout en bout dans Edge ou Chromium (fausse page Shorts interceptée, rien ne sort) :

```
PLAYWRIGHT_CORE=<chemin de playwright-core> node tests/e2e.js [dossier-captures]
```
