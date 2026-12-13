# Recherche — Android : concurrents, règles Play, faisabilité

> 2026-12-13 — Claude (sous-agent web). Prix de Swipecap, StayFree, Regain et identifiants de vues non vérifiés à la source.

## Concurrents
| Appli | Ce qu'elle fait | API | Prix |
|---|---|---|---|
| Digital Wellbeing | minuteur par appli, modes Concentration et Coucher ; ne voit pas les Shorts | système | gratuit |
| YouTube natif (22/10/2025) | limite quotidienne du fil Shorts, message qu'on peut fermer | interne | gratuit |
| ScreenZen | délai avant ouverture (qui s'allonge), limite d'ouvertures, plages | Accessibility | gratuit (dons) |
| one sec | respiration avant ouverture ; bloque Reels et Shorts (Android) | Accessibility | ~20 $/an |
| Opal | règles, sessions, score quotidien | Accessibility | 100 $/an |
| StayFree | stats, limites, masque les Shorts | UsageStats + Accessibility | gratuit |
| ActionDash | stats, limites par appli | UsageStats | 5-7 $ |
| Swipecap | compte chaque Reel/Short, compteur flottant, masque le lecteur au plafond | Accessibility + overlay | ? |
| Scrolless (open source) | blocage ou limite Shorts/Reels | Accessibility | gratuit |
| Regain, Decafly, Reels/Shorts Blocker | blocage, retour arrière automatique | Accessibility | gratuits |

Constat : tout le marché bloque (retour arrière, écran masqué) ou retarde l'ouverture. Personne ne propose un point d'arrêt à la fin d'une vidéo en laissant le choix.

## Règles Google Play (Accessibility)
- Autorisé pour le bien-être numérique, avec `isAccessibilityTool=false` (true = réservé au handicap).
- Obligations (API 31+) : déclaration dans la Play Console ; divulgation visible dans l'appli (pas dans un menu, distincte de la politique de confidentialité) ; consentement actif (bouton ou case) ; vidéo de démo (ouverture, divulgation, accepter et refuser, fonction cœur) ; nouvelle déclaration à chaque changement d'usage.
- Interdit : actions autonomes. Permis : règle fixe choisie par l'humain (« si X, faire Y »).
- Acceptées : one sec, ScreenZen, Opal, Swipecap, Scrolless. Refusées : Soccialstopper (mai 2026, divulgation introuvable, 4 rejets), Boomerang (2020, empêchait la désinstallation).
- Android 17 Advanced Protection (optionnel) retire l'Accessibility aux applis non-accessibilité. APK hors Store : « Autoriser les paramètres restreints » depuis Android 13.

## Faisabilité
- Détection : YouTube `reel_recycler`, `shorts_player_container`, `reel_player_page_container` (exiger plusieurs nœuds, sinon confusion avec l'étagère de l'accueil) ; Instagram `clips_viewer…` ; TikTok obscurci → appli entière ou `contentDescription`. Vidéo suivante : `TYPE_VIEW_SCROLLED`, `TYPE_WINDOW_CONTENT_CHANGED`. Meta change ses identifiants souvent → signatures mises à jour sans nouvelle version.
- Overlay : `TYPE_ACCESSIBILITY_OVERLAY` (sans permission en plus) ou `SYSTEM_ALERT_WINDOW`. Android 12+ : au-delà de 0,8 d'opacité les touches ne traversent plus → compteur translucide ; la carte d'arrêt peut capter les touches. Android 15 : service de premier plan via SAW = overlay déjà visible.
- Sans Accessibility : UsageStats donne temps et ouvertures par appli (~800 ms de latence), sans distinguer Shorts et reste de YouTube.

## Remercier par une pub, sans pub dans l'appli
1. AdSense rewarded ad unit (bêta) sur une page web : exige un site validé AdSense (domaine à soi).
2. Google Ad Manager rewarded web + Offerwall : plus lourd.
3. Ko-fi ou Liberapay en lien : sans pub, gain modeste.

## Ce qui nous distinguerait
Jamais de blocage de soi-même · point d'arrêt à la fin d'une vidéo · mêmes règles sur 3 applis et le script · zéro collecte, open source · signatures de vues partagées script/appli.

## Sources
https://support.google.com/googleplay/android-developer/answer/10964491 · https://support.google.com/googleplay/android-developer/answer/18100766 · https://dev.to/lui61140/why-i-removed-accessibilityservice-from-my-android-app-and-finally-got-into-play-store-4i52 · https://techcrunch.com/2020/08/04/parental-control-app-boomerang-repeatedly-blocked-from-play-store-losing-business · https://www.androidauthority.com/android-17-beta-2-advanced-protection-mode-accessibility-apps-3648860 · https://developer.android.com/about/versions/15/behavior-changes-15 · https://tutorials.one-sec.app/en/articles/4071170 · https://www.screenzen.co/ · https://play.google.com/store/apps/details?id=app.swipecap · https://play.google.com/store/apps/details?id=com.scrolless.app · https://github.com/atick-faisal/Shorts-Blocker · https://techcrunch.com/2025/10/22/youtube-adds-at-timer-for-you-to-stop-scrolling-shorts · https://support.google.com/adsense/answer/15405199 · https://support.google.com/admanager/answer/9116812
