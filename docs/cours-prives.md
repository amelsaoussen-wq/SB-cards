# Bibliothèque « Cours » privée

`/dashboard/cours` est réservée au propriétaire réel selon `isSiteOwner`, exactement comme Résidanat. Le lien « Cours · privé » apparaît uniquement pour ce compte ; la page, chaque API et chaque PDF vérifient les droits côté serveur. Un compte qui utilise le même nom affiché n’obtient aucun accès.

## Utilisation

- Les six années sont affichées sans imposer de programme universitaire.
- Dans chaque année, la propriétaire crée autant de spécialités que nécessaire, avec un nom libre et un emoji choisi ou saisi.
- Dans chaque spécialité, elle crée des cours avec un titre libre et un PDF facultatif. Un PDF peut aussi être ajouté ou remplacé plus tard. Noms, emoji et titres sont modifiables ; les suppressions demandent confirmation.
- Un PDF est limité à **25 Mo**. Il peut être ouvert ou téléchargé par le compte propriétaire uniquement. Supprimer une spécialité supprime ses cours et leurs fichiers.

## Stockage et fiabilité

Les métadonnées et les octets PDF sont stockés dans PostgreSQL/Neon, pas dans le système de fichiers éphémère de Vercel ni dans `public/`. Les requêtes de liste n’incluent pas les fichiers. Le transfert est découpé en blocs d’au plus 1 Mo pour rester sous la limite de requête Vercel. La taille, l’ordre, l’en-tête PDF, la fin et l’empreinte SHA-256 sont contrôlés avant qu’une transaction ne publie le cours ; une partie répétée à l’identique et une finalisation répétée sont idempotentes. Un remplacement incomplet ne modifie pas le PDF existant. Les transferts abandonnés expirent après 24 heures et sont nettoyés lors d’un prochain transfert.

Si la réponse de finalisation est interrompue, le client peut relire le statut du transfert et retrouver le cours déjà créé sans le dupliquer. Le téléchargement est servi avec `private, no-store` et une réponse en flux après vérification des droits. La lecture capture les blocs dans une transaction cohérente afin d’éviter de mélanger deux versions lors d’un remplacement. La vérification de signature n’est pas un antivirus : n’ouvrez que des fichiers de confiance. Les PDF occupent le stockage du plan Neon ; prévoir une capacité adaptée.

Les tables `course_specialties`, `course_lessons`, `course_pdf_chunks`, `course_uploads` et `course_upload_chunks` sont ajoutées de manière non destructive dans `src/db/courses-bootstrap.ts` et reflétées dans le schéma Drizzle. Aucune carte, question ou tentative Résidanat n’est modifiée par ces opérations.

## Vérifications

`scripts/test-cours-integration.ts` refuse toute base sauf une base locale jetable `sb_courses_test_<hex>`. Il couvre notamment les six années, les noms et emoji, les refus d’accès, les requêtes cross-site, l’envoi d’un PDF de plus de 4,5 Mo, les reprises de blocs, l’intégrité, le téléchargement, le remplacement, la suppression et la conservation de données Résidanat. Avec `PLAYWRIGHT_MODULE`, il teste aussi téléphone et ordinateur. Ne pas exécuter les tests d’écriture sur Neon.
