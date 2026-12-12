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

## Tests

```
node --test "tests/*.test.js"
```
