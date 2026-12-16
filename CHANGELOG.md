# Change Log

Tous les changements notables du projet sont documentés dans ce fichier.

Le format suit [Keep a Changelog](http://keepachangelog.com/)
et le projet suit [Semantic Versioning](http://semver.org/).

## [Unreleased]

### Added

### Changed

### Fixed

- **Quatre expressions régulières signalées par CodeQL :** leur temps de traitement d'un texte piégé croissait au moins avec le carré de sa longueur. Il est maintenant proportionnel à la longueur, avec le même résultat :
  - `PathUtils.sanitizeFileName()` : longue suite d'espaces ;
  - `CollabStyler.formatProperties()` : longue suite de `${` sans `}` ;
  - lecture des géométries WKT de `CollabVectorSource` : long nombre ;
  - `PathUtils.getEscapedDomainFromURL()` : une URL piégée de 2 000 caractères prenait plusieurs secondes.
- **`PathUtils.getEscapedDomainFromURL()` trouve le domaine d'une URL avec un port, sans chemin ou avec des paramètres** (`http://localhost:8080/wfs`, `https://example.com`). Elle renvoyait l'URL entière, qui servait de nom de dossier de cache. Le cache WFS de ces URL change donc de dossier ; celui des URL habituelles (`https://data.geopf.fr/wfs/ows`) ne change pas.

## [1.0.10] - 2026-12-16

### Added

- Tests unitaires (Vitest), lint (ESLint) et CI GitHub Actions : à chaque push, lint, vérification des types, tests, puis reconstruction du `dist/` depuis zéro, qui doit être identique au `dist/` commité.

### Changed

- `AuthManager` : les erreurs `FAILED_TO_DISCONNECT` et `TOKEN_EXCHANGE_FAILED` portent l'erreur d'origine dans `cause`.

### Fixed

- **Couche collaborative tuilée :** une création en attente faisait échouer le chargement des tuiles suivantes (« The passed `feature` was already added to the source »), et leurs objets ne s'affichaient pas.
- **Annuler une suppression avec `SketchManager.undo()` :** l'objet supprimé est remis lui-même, avec son identifiant, au lieu d'une copie. Dans une couche collaborative, la suppression est annulée : elle n'envoie plus une suppression suivie de la création d'un double.
- **Annuler le dessin d'un objet sélectionné :** l'annulation le désélectionne. `deleteSelected()` ignore désormais un objet absent de la source du croquis, au lieu d'annoncer une suppression qui n'a pas lieu.
- **Brouillon de `CollabVectorSource` :** ces changements étaient perdus au redémarrage de l'application.
  - Une géométrie remplacée par `setGeometry()`, ce que fait l'annulation de `SketchManager`, est enregistrée dans le brouillon, et ses modifications suivantes sont suivies.
  - Toute modification d'une création, champ ou géométrie, réécrit le brouillon.
- **`WFSSource` en `once` :** la couche restait vide pour toujours. Un premier chargement en échec est maintenant retenté, et `refresh()` recharge la couche.
- **Styles des couches collaboratives :**
  - L'opacité des traits (`strokeOpacity`) est appliquée.
  - Un label sur plusieurs lignes ne fait plus planter l'affichage de la couche.
  - Une valeur qui contient `${...}` est écrite telle quelle.
  - L'opacité d'une règle ne change plus la couleur des autres règles de même couleur.
- **Styles prédéfinis choisis par nom de table :**
  - Ils reçoivent la résolution et leurs options par défaut, au lieu de la table : `toponyme` affiche de nouveau les noms selon le zoom.
  - La police des flèches et des noms est valide.
  - Les bâtiments hors service sont en pointillés.
  - `troncon_de_route` accepte `sens: false`.
- **`ExtentManager.addExtent()` sans nom :** le nom généré `Sans titre N` est toujours libre. Après une suppression, il pouvait reprendre le nom d'une zone existante et la remplacer.

## [1.0.9] - 2026-12-15

### Added

### Changed

### Fixed

- `ReportManager.feature2sketch()` donne à chaque objet du croquis le type que l'API associe à sa géométrie : `MultiPolygone` pour un MultiPolygon (au lieu de `Polygone`), `MultiLigne` pour un MultiLineString (qui n'avait pas de type) et `Ligne` pour un LineString (au lieu de `LineString`). L'API refusait les signalements liés à un objet surfacique multiple, comme la plupart des objets de la BDUni, avec l'erreur « [sketch error] type and geometry are incompatible » (IGNF/espaceco-mobile-refonte#116).

## [1.0.8] - 2026-12-10

### Added

- `TableColumn.readOnly` : une colonne en lecture seule, comme l'API la décrit.

### Changed

### Fixed

- Une modification d'objet existant qui n'avait pas encore été envoyée était perdue au redémarrage de l'application : le brouillon ne gardait pas la liste des champs modifiés, et l'envoi ne contenait plus que l'identifiant et l'empreinte. Le brouillon garde maintenant cette liste (`updates`). Pour les brouillons enregistrés par la version 1.0.7 et les précédentes, tous les champs modifiables et la géométrie sont envoyés.

## [1.0.7] - 2026-12-10

### Added

### Changed

- `CollabVectorSource.submitChanges()` renvoie la liste des transactions acceptées au lieu d'une seule transaction, et l'événement `saveend` porte `transactions` au lieu de `transaction`.
- Une transaction en conflit n'empêche plus l'envoi des autres : celles qui sont acceptées sont enregistrées et retirées du brouillon, et l'erreur levée à la fin (`{ status: 'conflicting', conflicts }`) rassemble les conflits de toutes les transactions.

### Fixed

- La contribution directe envoie au plus 40 actions par transaction, la limite acceptée par l'API. Au-delà, l'envoi était refusé à chaque essai.
- `saveend` n'est plus émis deux fois quand l'envoi échoue sur un conflit.
- Les labels de style des couches collaboratives (`${attribut}`) n'affichent plus « undefined » ou « null » quand l'objet n'a pas de valeur pour cet attribut : la valeur est remplacée par une chaîne vide, comme dans l'ancienne application.

## [1.0.6] - 2026-11-20

### Added

### Changed

- Montée de version de la dépendance Vite (voir https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7)

### Fixed

## [1.0.5] - 2026-11-05

### Added

### Changed

- `ol` passe en `peerDependencies` (`^10.6.1`) : l'application doit déclarer sa propre version d'OpenLayers, et une version hors de cette plage fait échouer l'installation au lieu d'ajouter une seconde copie.

### Fixed

- `ol`, `ol-ext` et `proj4` ne sont plus embarqués dans le `dist` : l'option `external` de Vite ne couvrait pas leurs sous-chemins, comme `ol/Feature`.


## [1.0.4] - 2026-11-03

### Added

### Changed

### Fixed

- Une tuile collaborative dont le chargement échoue est redemandée au plus trois fois, après 2 s, 4 s puis 8 s. Au-delà, elle reste marquée comme chargée jusqu'au prochain rafraîchissement.
- Une projection inconnue ou une URL WFS absente n'est pas rejouée.

## [1.0.3] - 2026-09-30

### Added

- Ajout de styles manquants liés au statut des signalements dans la const STATUS_STYLES

### Changed

### Fixed

## [1.0.2] - 2026-09-21

### Added

### Changed

### Fixed

- Corrige un problème de chargement des images (symbology) (l'authentification était requise)

## [1.0.1] - 2026-05-13

### Added

### Changed

- Mise à jour de la définition de l'interface 'Community'

### Fixed
