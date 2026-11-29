import { validateQcm, type QcmInput } from "@/lib/residanat-model";

export const MAX_PERSONAL_IMPORT_QUESTIONS = 300;
export const MAX_PERSONAL_IMPORT_BODY = 1_500_000;
export type PersonalImportQuestion = QcmInput & { sourceNumber: number; sourcePage: number };
export type PersonalImportBatch = { fingerprint: string; title: string; questions: PersonalImportQuestion[] };

/** Validate all rows before any transaction; missing or inferred answers are never filled here. */
export function validatePersonalImport(raw: unknown): { data: PersonalImportBatch } | { error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Données d’import invalides." };
  const value = raw as Record<string, unknown>;
  if (value.confirmed !== true) return { error: "Confirmez la vérification des énoncés et des réponses avant l’enregistrement." };
  if (typeof value.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.fingerprint)) return { error: "Empreinte du document invalide." };
  if (typeof value.title !== "string" || !value.title.trim() || value.title.trim().length > 150 || /[\u0000-\u001f\u007f]/.test(value.title)) return { error: "Le titre du document doit contenir de 1 à 150 caractères." };
  if (!Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > MAX_PERSONAL_IMPORT_QUESTIONS) return { error: `Choisissez entre 1 et ${MAX_PERSONAL_IMPORT_QUESTIONS} QCM par import.` };
  const title = value.title.normalize("NFC").trim().replace(/\s+/g, " ");
  const numbers = new Set<number>();
  const cases = new Map<string, string>();
  const questions: PersonalImportQuestion[] = [];
  for (const [index, rawQuestion] of value.questions.entries()) {
    if (!rawQuestion || typeof rawQuestion !== "object" || Array.isArray(rawQuestion)) return { error: `Question ${index + 1} invalide.` };
    const item = rawQuestion as Record<string, unknown>;
    if (typeof item.sourceNumber !== "number" || !Number.isSafeInteger(item.sourceNumber) || item.sourceNumber < 1 || item.sourceNumber > 9999 || numbers.has(item.sourceNumber)) return { error: `Numéro invalide ou répété à la question ${index + 1}.` };
    if (typeof item.sourcePage !== "number" || !Number.isSafeInteger(item.sourcePage) || item.sourcePage < 1 || item.sourcePage > 50) return { error: `Page source invalide à la question ${index + 1}.` };
    numbers.add(item.sourceNumber);
    const result = validateQcm({ ...item,
      source: `Document personnel : ${title} · Q. ${item.sourceNumber} · page ${item.sourcePage}`,
      explanation: "Réponses relevées du document personnel puis confirmées lors de l’import. L’OCR et la grille peuvent comporter des erreurs : vérifiez le document d’origine et vos références médicales.",
    });
    if ("error" in result) return { error: `Question ${item.sourceNumber} : ${result.error}` };
    const clinicalCase = result.data.clinicalCase;
    if (clinicalCase) {
      if (clinicalCase.note?.startsWith("Contexte tronqué")) return { error: `Corrigez le contexte clinique tronqué à la question ${item.sourceNumber}.` };
      if (!clinicalCase.id.startsWith(`upload-${value.fingerprint.slice(0, 24)}-cas-`) || clinicalCase.sourcePage > item.sourcePage) return { error: `Contexte clinique invalide à la question ${item.sourceNumber}.` };
      const canonical = JSON.stringify(clinicalCase);
      if (cases.has(clinicalCase.id) && cases.get(clinicalCase.id) !== canonical) return { error: `Le contexte du cas doit être identique pour toutes ses questions.` };
      cases.set(clinicalCase.id, canonical);
    }
    questions.push({ ...result.data, sourceNumber: item.sourceNumber, sourcePage: item.sourcePage });
  }
  return { data: { fingerprint: value.fingerprint, title, questions } };
}
