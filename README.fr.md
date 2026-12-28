<p align="center"><a href="README.md">English</a> · <a href="README.ar.md">العربية</a> · <b>Français</b></p>

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo.svg" width="112" height="112" alt="Sift logo">
</picture>

# Sift

<p><b>L’annonce d’origine, pas la copie. Un index d’offres que vous hébergez vous-même.</b></p>

<p><a href="https://sift.sdxrnx.xyz"><b>Voir les offres</b></a> &nbsp;|&nbsp; <a href="https://t.me/Saddex_x">Telegram</a> &nbsp;|&nbsp; <a href="https://sdxrnx.xyz">Mes autres projets</a></p>

</div>

<p align="center">
  <img src="docs/home.webp" width="100%" alt="La page d'accueil de Sift">
</p>

## Pourquoi

Les sites d’emploi republient la même offre plusieurs fois, enlèvent le salaire et cachent l’entreprise. Sift lit directement les pages carrières des entreprises, regroupe les doublons et garde chaque source trouvée.

## Ce qu’il fait

- Lit 35 sources par défaut, dont Greenhouse, Lever, Ashby et Workday. Vous pouvez ajouter une entreprise par son nom.
- Ne regroupe deux annonces que si leurs textes sont presque identiques, et vous pouvez vérifier.
- Note chaque offre selon votre CV et montre la règle derrière chaque chiffre.
- Prépare un CV, une lettre et un e-mail pour chaque offre, à partir de vos informations, sans rien inventer.
- Suit vos candidatures : enregistrée, envoyée, entretien, offre.
- Des pages pour les stages, le bénévolat et les bourses.
- Tout le monde peut lire les offres sans compte.

## Démarrer

Il faut seulement **Node 22.18 ou plus récent**, sans base de données à part.

```sh
git clone https://github.com/SaddexRnx/sift.git
cd sift
npm run setup
npm start
```

Ouvrez `http://localhost:4173`, créez le premier compte, collez votre CV et appuyez sur **Sweep everything**. Tous les détails sont dans la [version anglaise](README.md).

## Vie privée

Votre CV reste sur la machine où tourne Sift. L’IA est facultative et désactivée par défaut.

## Licence

MIT.

## Contact

Un problème, une idée ? Écrivez-moi sur **[Telegram : @Saddex_x](https://t.me/Saddex_x)**.

Fait par [Saddek Renane](https://github.com/SaddexRnx), développeur algérien installé à Doha.
