# Résidanat Constantine 2019 : médecine, chirurgie et biologie

Les trois documents fournis concernent le XLIIIᵉ concours des **26 et 27 octobre 2019**. Ils sont enregistrés séparément, avec leurs numéros, pages, options et grilles jointes :

| Épreuve | Source fournie | Pages d’énoncés | Page du corrigé | Questions | Cas cliniques |
| --- | --- | ---: | ---: | ---: | ---: |
| Médecine, 26/10 | [PDF archivé](https://web.archive.org/web/20251011190446if_/https://univ.ency-education.com/uploads/1/3/1/0/13102001/med_residanat-2019_25-medecine.pdf) | 1–16 | 17 | 100 | 16, Q20–100 |
| Chirurgie, 26/10 | [PDF archivé](https://web.archive.org/web/20251005224059if_/https://univ.ency-education.com/uploads/1/3/1/0/13102001/med_residanat-2019_25-chirurgie.pdf) | 1–16 | 17 | 100 | 17, Q1–94 |
| Biologie, 27/10 | [PDF archivé](https://web.archive.org/web/20251011191917if_/https://univ.ency-education.com/uploads/1/3/1/0/13102001/med_residanat-2019_25-biologie.pdf) | 1–15 | 16 | 100 | aucun |

Les Q95–100 de chirurgie figurent sous « QCM » et ne sont **pas** associés artificiellement au cas précédent. La médecine comporte 19 questions indépendantes, puis 16 cas. Il y a au total **33 cas** et **175 questions liées à un cas** parmi les 300 nouvelles questions.

## Provenance et prudence médicale

SHA-256 des fichiers téléchargés :

- Médecine : `3903a2a315b47401d6b622958f8b33772c404f0d403b2d96833415e14fd0f5db`
- Chirurgie : `355bf1c05d60a70cbb1f34d952be8a2fd826eacdef6eb1d6829dc242c76feea7`
- Biologie : `1399a91ae4782d387aa5204e45df94c606c4e5648f3f0df1a3cdf3f338e91ccc`

Les énoncés proviennent de la couche texte des PDF, avec réunification des fins de ligne. Les grilles finales sont des images : les lettres ont été relevées visuellement et comparées à une reconnaissance OCR des cellules. Les clés sont conservées dans `scripts/fixtures/residanat-2019-keys.json`, sans inventer de justification médicale.

**Attention : les grilles jointes aux PDF de médecine et de chirurgie portent un logo institutionnel différent de celui du sujet.** La correspondance exacte n’a pas pu être confirmée indépendamment ; un avertissement est affiché avant chaque question concernée et dans son corrigé. Les résultats et compteurs comparent seulement les choix à cette grille non vérifiée : ils ne constituent pas une validation médicale indépendante. La page de la faculté de Constantine référence les sujets et corrigés 2019, mais ses liens directs vérifiés étaient indisponibles au moment de l’extraction ; elle ne suffit donc pas à lever cette incertitude. Les lettres sont celles du document fourni, pas une recommandation clinique.

Le cas de médecine Q41–45 imprime la température « 385°C » : elle est conservée telle quelle, avec un avertissement et un lien vers la page 7. Pour Q52–56 de médecine, le début de la situation se trouve dans l’énoncé de Q52 ; il est repris comme contexte commun, sans supprimer le texte de Q52. Les intitulés de spécialité et de cours sont éditoriaux et modifiables ; ils ne sont pas un index officiel du concours.

## Navigation et préservation

Dans `/dashboard/residanat`, le bouton **Cas cliniques** permet de choisir une spécialité, un cours et éventuellement un document. Les questions d’une même histoire sont groupées sous son contexte commun, sans scinder la situation entre deux pages. Le mode **Tous les QCM** reste disponible : une question issue d’un cas y conserve son contexte. La page de la situation et celle de chaque question sont accessibles depuis leur source.

Un champ `clinical_case` JSONB nullable est ajouté sans modifier les questions existantes. Les anciens clients qui ne transmettent pas le champ lors d’une modification ne l’effacent pas. Déplacer seulement le cours d’un QCM préserve sa version et ses tentatives ; modifier son contenu conserve le contexte et crée une nouvelle version. Les importations sont réservées à la propriétaire, transactionnelles et identifiées par document : aucun doublon et aucune restauration d’une question supprimée. Les sept sources antérieures et les résultats ne sont pas remplacés.

## Vérifications locales

`scripts/test-residanat-2019.ts` vérifie la structure, les 300 clés, les pages et les liens de cas. `scripts/test-residanat-2019-integration.ts` refuse toute base autre qu’une base jetable locale `sb_residanat_test_<hex>` ; il vérifie l’import concurrent, les filtres, les autorisations, le maintien de 810 anciennes questions, des modifications et des tentatives, ainsi que les suppressions et les anciennes versions de client. Avec `PLAYWRIGHT_MODULE`, il vérifie aussi Chromium sur téléphone et ordinateur.

Ne jamais utiliser les tests d’écriture sur Neon. Le fichier PDF et les images de travail ne sont pas ajoutés à `public/`. Les clés restent côté serveur jusqu’à la correction.
