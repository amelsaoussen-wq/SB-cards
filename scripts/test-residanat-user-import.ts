import assert from "node:assert/strict";
import { parseCorrectionText, parseImportedPages, suggestImportSpecialty } from "@/lib/residanat-import-parser";
import { validatePersonalImport } from "@/lib/residanat-user-import-model";
import { textItemsToLines } from "@/lib/residanat-import-reader";

const fingerprint = "a".repeat(64);
const pages = [
  { page: 1, fileName: "sujet.pdf", method: "text" as const, text: `CARDIOLOGIE\n1. Le rythme cardiaque est exploré par :\nA. ECG\nB. Urée\nC. Échographie\nD. Scintigraphie\nE. NFS\nCas clinique\nUn patient de 65 ans consulte pour une douleur thoracique avec ECG anormal.\n2. Quel examen demander ?\nA. ECG\nB. Troponine\nC. Radiographie\nD. Bilan urinaire\nE. IRM\n3. Quelle surveillance choisir ?\nA. Clinique\nB. Urinaire\nC. Respiratoire\nD. ECG\nE. Aucune` },
  { page: 2, fileName: "corrige.png", method: "ocr" as const, text: `Corrigé Type\nN° Rép.    N° Rép.\n1 AC    2 B\n3 AD` },
];
const result = parseImportedPages(pages, fingerprint);
assert.equal(result.questions.length, 3);
assert.deepEqual(result.questions.map(q => q.correctOptionIds.join("")), ["AC", "B", "AD"]);
const untitledGrid = parseImportedPages([pages[0], { ...pages[1], text: "1 AC\n2 B\n3 AD" }], fingerprint);
assert.deepEqual(untitledGrid.questions.map(q => q.correctOptionIds.join("")), ["AC", "B", "AD"]);
assert.equal(result.questions[0].specialty, "Cardiologie");
assert.equal(suggestImportSpecialty("Patient avec maladie de Crohn et colite inflammatoire"), "Hépato-gastro-entérologie");
assert.equal(suggestImportSpecialty("Chute avec impotence fonctionnelle du membre et fracture du genou"), "Traumatologie-orthopédie");
assert.equal(result.questions[0].clinicalCase, undefined);
assert.ok(result.questions[1].clinicalCase?.context.includes("douleur thoracique"));
assert.equal(result.questions[1].clinicalCase?.id, result.questions[2].clinicalCase?.id);
assert.deepEqual(parseCorrectionText("1: A,C\n2 B\n3: AD").answers, { 1: ["A", "C"], 2: ["B"], 3: ["A", "D"] });
assert.deepEqual(parseCorrectionText("1AC 2B").answers, { 1: ["A", "C"], 2: ["B"] });
assert.deepEqual(parseCorrectionText("1: A\n1: B").conflicts, [1]);
const noAnswers = parseImportedPages([{ ...pages[0], text: pages[0].text }], fingerprint);
assert.ok(noAnswers.questions.every(q => q.correctOptionIds.length === 0 && q.answerSource === "missing"));
const conflicting = parseImportedPages([...pages, { page: 3, fileName: "autre.png", method: "ocr", text: "Corrigé type\n1 B" }], fingerprint);
assert.equal(conflicting.questions[0].answerSource, "conflict");
assert.equal(conflicting.questions[0].correctOptionIds.length, 0);
const duplicate = parseImportedPages([{ page: 1, fileName: "double.png", method: "ocr", text: "1. Première ?\nA. Oui\nB. Non\n1. Deuxième ?\nA. Oui\nB. Non\nCorrigé type\n1 A" }], fingerprint);
assert.ok(duplicate.warnings.some(warning => warning.includes("répétés")));
const batch = { fingerprint, title: "Annale test", questions: result.questions, confirmed: true };
const checked = validatePersonalImport(batch);
assert.ok(!("error" in checked));
assert.equal(checked.data.questions.length, 3);
assert.ok("error" in validatePersonalImport({ ...batch, confirmed: false }));
assert.ok("error" in validatePersonalImport({ ...batch, questions: noAnswers.questions }));
assert.ok("error" in validatePersonalImport({ ...batch, questions: [result.questions[0], result.questions[0]] }));
const rows = textItemsToLines([
  { str: "Question", transform: [1, 0, 0, 1, 50, 100], width: 40, height: 10 },
  { str: "1.", transform: [1, 0, 0, 1, 20, 100], width: 10, height: 10 },
  { str: "A. Oui", transform: [1, 0, 0, 1, 25, 80], width: 40, height: 10 },
]);
assert.equal(rows, "1.   Question\nA. Oui");
console.log("PASS personal import: text parsing, answer grids, case context, no guessed answers and validation.");
