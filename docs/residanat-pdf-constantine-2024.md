# Import du résidanat de Constantine du 12/10/2024

Nouvelle collection demandée : le PDF fourni par le propriétaire, jusque-là
seulement vérifié (taille et empreinte) mais jamais extrait ni importé.

| Champ | Valeur |
| --- | --- |
| Épreuve | XLVIII<sup>e</sup> Concours d'accès au Résidanat de Médecine |
| Institution | Université Salah Boubnider — Constantine 3, Faculté de médecine Pr B. Bensmail |
| Date | 12 octobre 2024 (imprimée sur la page 1 et sur la grille) |
| Durée annoncée | 150 questions en 04 heures |
| Pages | 22 (énoncés 1–20, « Corrigé Type » 21–22) |
| Questions importées | 150 |
| Clés de correction | 150 (116 à réponses multiples, 34 à réponse unique) |
| URL source | https://www.ency-education.net/_files/ugd/414868_50609e804d8f48fd96de995ea1a5ed29.pdf?index=true |
| Taille téléchargée | 808 251 octets |
| SHA-256 | `8d858a829e984aa3b75cf4a5c4153e8943504456970f813e77532bf11b64586e` |
| Grille | page 21 (Q1–100), page 22 (Q101–150) |

L'empreinte et la taille correspondent exactement à celles consignées dans
`PROJECT_HANDOFF_AR.md`. Ni l'URL ni le SHA-256 n'étaient présents dans le
registre : aucune collection existante n'a été réimportée et les six groupes
précédents (810 questions) restent inchangés.

## Extraction

- Les pages 1 à 20 sont des **scans sans couche texte** (images CCITTFaxDecode).
  Extraction OCR française (Tesseract, `fra`) sur un rendu pdf.js à l'échelle 4.
- Le scan est incliné de −1,8° à +1,7° selon les pages, ce qui fusionnait
  plusieurs propositions sur une même ligne OCR. Les pages ont été **redressées**
  par recherche d'angle (profil de projection), puis ré-OCRisées.
- Les lignes ont été regroupées par ligne visuelle (coordonnées `bbox`) afin de
  recoller les propositions renvoyées à la ligne dans la colonne de droite.
- Segmentation : alignement par programmation dynamique des 150 lignes de
  numéro détectées sur la séquence attendue 1…150, puis lecture des propositions
  dans l'ordre A→E avec jeu de confusions OCR (`À`→A, `€`/`£`→C/E, `8`→B…).
- Les pages 21 et 22 possèdent une **couche texte** : les 150 clés ont été lues
  directement dans les tableaux « Corrigé Type », sans OCR et sans déduction
  médicale. Aucune réponse n'a été inventée ni complétée.

## Numéros et lignes dégradés

- Numéros mal lus par l'OCR et corrigés par l'alignement : Q9 (lu « 3 »),
  Q49 (lu « A9 »/« 9 »), Q60 (lu « 50 »).
- Q88 et Q89 n'ont **aucun numéro lisible** sur le scan (marge gauche abîmée).
  Leur position est déduite de l'ordre des énoncés et de la grille ; c'est
  signalé dans leur `transcriptionNote`.
- Une bande sombre traverse certaines lignes du scan. Les propositions masquées
  ont été reprises par OCR mono-ligne multi-passes (échelles 2 à 5, avec et sans
  binarisation, PSM 6/7/11) sur pages redressées : Q50 C, Q55 C–E, Q61 A, Q66 D,
  Q69 D, Q71 E, Q90 C, Q95 D, Q132 E, Q135 C.
- Chaque ligne dont la lecture reste partielle porte un `transcriptionNote`
  explicite avec la page à vérifier (15 questions concernées). Aucune réponse
  n'a été modifiée à partir de ces notes : la clé reste celle de la grille.

## Classement Spécialité → Cours → QCM

Le classement par spécialité suit les blocs thématiques de l'épreuve
(Anatomie pathologique 1–14, Immunologie 15–18, Biologie moléculaire 19–22,
Biochimie 23–34, Physiologie 35–50, Cardiologie 51–54, Infectiologie 55–60,
Pédiatrie 61–67, Neurologie 68–73, Hématologie 74–76, Dermatologie 77–80,
Hépato-gastro-entérologie 81–83, Ophtalmologie 84–85, Médecine légale 86–87,
Santé publique 88–89, Psychiatrie 90–92, ORL 93–94, Endocrinologie 95–100,
Traumatologie-orthopédie 101–115, Neurochirurgie 116, Chirurgie digestive
117–130, Urgences 131–132, Chirurgie digestive 133, Gynécologie-obstétrique
134–143, Anesthésie-réanimation 144–145, Dermatologie 146, Urologie 147–149,
Chirurgie endocrinienne 150), avec les mêmes intitulés que les collections
précédentes (par exemple Altemeier et l'antibioprophylaxie en
Anesthésie-réanimation, comme en 2023 et 2025).

Le cours (`lesson`) n'est pas imprimé dans le PDF : il est proposé par
`src/lib/residanat-course-map.ts` à l'import, exactement comme pour les six
collections existantes. C'est une organisation SB Cards, modifiable par le
propriétaire dans « Modifier → Cours », et non un index universitaire officiel.

## Intégration

- `src/data/residanat/constantine-2024-10.json` : les 150 questions, leurs
  cinq propositions, la clé de la grille, la spécialité, le numéro et la page.
- `src/lib/residanat-document-data.ts` : enregistrement du document avec sa
  référence et ses plages de corrigé. Le contrôle d'unicité des `id` et des
  empreintes SHA-256 continue de s'appliquer à tout le registre.
- L'import reste **réservé au propriétaire**, transactionnel et idempotent par
  document : le marqueur `residanat_document_imports` empêche tout second
  import, et les questions déjà supprimées ou modifiées ne sont jamais
  restaurées ni écrasées.
- Aucun PDF, image de travail ni clé de correction n'est ajouté à `public/` ou
  aux bundles du navigateur : `residanat-document-data.ts` reste `server-only`
  et les fichiers de travail demeurent dans `.artifacts/`, ignoré par Git.

## Vérifications

```bash
npx drizzle-kit push
npm exec --yes --package=tsx -- tsx scripts/test-residanat-batch.ts
npm exec --yes --package=tsx -- tsx scripts/test-residanat-lessons.ts
npx next typegen && npm exec tsc -- --noEmit && npm run build
```

Contrôles effectués sur le jeu généré : 150 questions numérotées 1 à 150 sans
trou, cinq propositions A–E distinctes par question, énoncés entre 3 et
3 000 caractères, propositions non vides et ≤ 600 caractères, pages d'énoncé
comprises entre 1 et 20, spécialités toutes présentes dans
`RESIDANAT_SPECIALTIES`, clés non vides, triées et incluses dans A–E, et
conformes à la couche texte des pages 21 et 22.

## Limites

Une transcription OCR peut conserver des coquilles. Les corrigés proviennent
d'une grille ancienne et peuvent comporter des erreurs ; ils ne constituent pas
des recommandations médicales actuelles ou personnalisées. Le lien vers la page
du PDF est conservé dans la référence de chaque question pour vérifier un
terme, une unité ou une proposition douteuse.
