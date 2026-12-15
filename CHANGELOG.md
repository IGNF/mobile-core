# Change Log

Tous les changements notables du projet sont documentés dans ce fichier.

Le format suit [Keep a Changelog](http://keepachangelog.com/)
et le projet suit [Semantic Versioning](http://semver.org/).

## [Unreleased]

### Added

### Changed

### Fixed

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
