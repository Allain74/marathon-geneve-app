# Objectif Marathon

Appli iPhone pour le marathon de Genève (9 mai 2027) et ses entraînements :

- **Messages vocaux des proches** joués au kilomètre choisi (distance GPS réelle), écran verrouillé, en baissant la musique (Spotify, Apple Music) le temps du message.
- **Suivi en direct** : la position et la distance sont envoyées toutes les ~20 s ; les proches suivent sur une page web avec carte.

Les proches n'installent rien : ils utilisent la page web (`docs/`, publiée par GitHub Pages) pour déposer un vocal et suivre la course.

## Organisation

| Dossier | Rôle |
|---|---|
| `App.tsx`, `src/` | Appli Expo (React Native) |
| `src/locationTask.ts` | GPS en arrière-plan, déclenchement des vocaux, envoi du direct |
| `src/voices.ts` | Téléchargement des vocaux et lecture avec baisse de la musique |
| `supabase/schema.sql` | Tables, droits d'accès et stockage audio (à lancer une fois) |
| `docs/` | Page web des proches (GitHub Pages) |
| `.github/workflows/ios-ipa.yml` | Fabrique le `.ipa` non signé sur un Mac GitHub |

## Mise en place (une fois)

### 1. Supabase (stockage gratuit)
1. Créer un compte sur [supabase.com](https://supabase.com), puis **New project** (région Europe, mot de passe au choix, à garder).
2. **SQL Editor > New query** : coller `supabase/schema.sql`, remplacer `CHANGE-MOI` par une phrase secrète (la *clé coureur*), **Run**.
3. **Project Settings > API** : noter l'**URL** du projet et la **clé publique** (`anon` ou `publishable`).

> Un projet Supabase gratuit se met en pause après 7 jours sans activité : l'ouvrir dans le tableau de bord pour le relancer.

### 2. Secrets GitHub
**Settings > Secrets and variables > Actions > New repository secret** :
`SUPABASE_URL`, `SUPABASE_KEY` (clé publique), `OWNER_KEY` (clé coureur).

### 3. Page des proches
Mettre l'URL et la clé publique dans `docs/config.js`, puis **Settings > Pages** : *Deploy from a branch*, `main`, dossier `/docs`.

## Installer l'appli sur l'iPhone sans Mac (gratuit)

1. **Actions > Appli iPhone > Run workflow** (≈ 20 min), puis télécharger l'artefact `ObjectifMarathon-ipa` et le dézipper.
2. Sur le PC Windows : installer [iTunes et iCloud *hors Microsoft Store*](https://sideloadly.io/#download) puis [Sideloadly](https://sideloadly.io).
3. Brancher l'iPhone en USB, glisser `ObjectifMarathon.ipa` dans Sideloadly, entrer son Apple ID, **Start**.
4. Sur l'iPhone : **Réglages > Général > VPN et gestion de l'appareil** → faire confiance à son Apple ID ; **Réglages > Confidentialité et sécurité > Mode développeur** → activer (redémarrage).
5. Au premier lancement : localisation **Toujours**.

Avec un Apple ID gratuit, l'appli **expire au bout de 7 jours** : refaire l'étape 3 (pas besoin de recompiler). Avec le compte développeur (99 $/an), passage à TestFlight et fin de cette contrainte.

## Avant chaque sortie

1. Onglet **Messages > Télécharger les messages** (avec réseau).
2. Lancer la musique, **Démarrer la course**, verrouiller l'écran. Ne pas fermer l'appli depuis le sélecteur d'applis.
3. **Mode test** : 1 km = 100 m réels, pour tout essayer en 1 km autour de chez soi.

## Limites connues
- La distance GPS dépasse souvent un peu la distance officielle (≈ +0,5 km sur un marathon) : les messages tombent un peu avant le panneau du km.
- Le message « Arrivée » est joué à 42,2 km GPS, donc peu avant la ligne.
- Sans réseau, les vocaux sont quand même joués (ils sont sur le téléphone) ; seul le direct s'interrompt.
