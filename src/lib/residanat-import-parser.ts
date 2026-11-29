import { inferResidanatLesson } from "@/lib/residanat-course-map";
import { RESIDANAT_SPECIALTIES, type ClinicalCase, type QcmOption } from "@/lib/residanat-model";

export type ExtractedPage = { page: number; text: string; fileName: string; method: "text" | "ocr" };
export type ImportCandidate = {
  uid: string;
  sourceNumber: number;
  sourcePage: number;
  specialty: string;
  lesson: string;
  prompt: string;
  options: QcmOption[];
  correctOptionIds: string[];
  clinicalCase?: ClinicalCase;
  answerSource: "grid" | "inline" | "missing" | "conflict";
  included: boolean;
};
export type ImportParseResult = { questions: ImportCandidate[]; warnings: string[]; answerKeysFound: number };

type RawCase = { sequence: number; page: number; parts: string[] };
type RawQuestion = { number: number; page: number; prompt: string[]; options: { id: string; parts: string[] }[]; clinicalCase?: RawCase; heading?: string; inline?: string[]; duplicates: boolean };

const clean = (value: string) => value.normalize("NFC").replace(/\u00ad/g, "").replace(/\s+/g, " ").trim();
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/gi, "oe").replace(/[’‘]/g, "'").toLowerCase();
const questionPattern = /^(?:(?:q(?:uestion)?\s*)?(?:n[°ºo]\s*)?)?(\d{1,4})\s*[.)\-–:]\s*(.*)$/i;
const optionPattern = /^\(?([A-F])\)?\s*[.)\-–:]\s*(.*)$/i;
const casePattern = /^(?:cas|dossier)\s+clinique(?:\s*(?:n[°ºo]\s*)?\d+)?\s*[:.\-–]?\s*(.*)$/i;
const correctionHeading = /^(?:corrig[ée](?:\s*[-–]?\s*type)?|correction(?:s)?|grille\s+(?:de\s+)?(?:correction|r[ée]ponses)|r[ée]ponses?\s*(?:correctes?|du\s+(?:sujet|qcm)|type))(?=$|[\s:.\-–])/i;
const inlineAnswer = /^(?:(?:bonnes?\s+)?r[ée]ponses?(?:\s+correctes?)?|solution(?:s)?|corrig[ée])\s*[:=\-]\s*([A-F](?:[A-F\s,;/+&-]*[A-F])?)\s*[.]?$/i;
const pageFooter = /^(?:page\s*)?\d{1,3}(?:\s*\/\s*\d{1,3})?$/i;

const SPECIALTY_RULES: [string, RegExp][] = [
  ["Anatomie pathologique", /anatomo.patholog|carcinome|necrose|stroma|thrombus|histolog|cellules geantes/],
  ["Anesthésie-réanimation", /anesthes|reanimation|intubation|antibioprophylax|site operatoire/],
  ["Biochimie", /biochim|bilirubine|electrophorese|lipoprotein|creatinine plasm|transaminase/],
  ["Biologie moléculaire", /\badn\b|\barn[tm]?\b|genome|chromosome|nucleotide|traduction.*gene/],
  ["Cardiologie", /cardiaq|cardio|myocarde|coronar|\becg\b|arythmi|valvul|insuffisance cardiaque|bav/],
  ["Chirurgie digestive", /appendic|peritonite|occlusion intest|pancreatite|hernie|chirurg.*digest|angiocholite/],
  ["Chirurgie endocrinienne", /thyroid.*chirurg|chirurg.*thyroid|parathyroid.*chirurg/],
  ["Dermatologie", /dermat|eczema|psoriasis|cutane|melanome|pemphigus/],
  ["Endocrinologie", /endocrin|diabete|diabetique|thyroid|hypophy|surrenal|insuline|parathyroid/],
  ["Gynécologie-obstétrique", /grossesse|enceinte|gestante|uterin|uterus|ovaire|placenta|gyneco|accouchement|metrorra|endometre|menopause|leucorrh|fibrome/],
  ["Gériatrie", /geriat|vieillissement|sujet age/],
  ["Hématologie", /hematolog|anemie|leucemie|lymphome|hemoglobin|thrombopen|myelome|plaquettes/],
  ["Hépato-gastro-entérologie", /hepatite|cirrhose|gastro.enter|crohn|colite|ulcere gastr|hepatique/],
  ["Immunologie", /immunolog|lymphocyte|\bhla\b|\bcmh\b|anticorps|complement|immunoglob/],
  ["Infectiologie", /infecti|meningite|paludisme|antibiot|bacteri|\bvih\b|tuberculose/],
  ["Médecine légale", /medecine legale|medico.legal|certificat medical|cadaver|responsabilite civile/],
  ["Neurochirurgie", /neurochirurg|traumatisme cran|hematome.*cran/],
  ["Neurologie", /neurolog|parkinson|epilep|migraine|nevralgie|\bavc\b|neuropath/],
  ["Néphrologie", /nephrolog|nephrotique|insuffisance renale|glomerul|dialyse/],
  ["ORL", /\borl\b|otite|tympan|surdite|vertige|amygdal|sinusite/],
  ["Ophtalmologie", /ophtalm|retine|glaucome|cataracte|conjonctiv|oculaire/],
  ["Physiologie", /physiolog|spirometr|ventilation.perfusion|potentiel d.action/],
  ["Pneumologie", /pneumolog|pneumonie|asthme|\bbpco\b|pulmonaire|pleuresie|dyspnee/],
  ["Psychiatrie", /psychiatr|schizophren|delir|depressi|psychotique|bipolaire|angoisse/],
  ["Pédiatrie", /pediatr|nourrisson|nouveau.ne|enfant de \d|bronchiolite|neonat/],
  ["Rhumatologie", /rhumatolog|polyarthrite|lombosciatique|lombalgie|spondylarth|arthrose/],
  ["Santé publique", /sante publique|epidemiolog|incidence|prevalence|cas.temoin|surveillance sanitaire/],
  ["Traumatologie-orthopédie", /fracture|traumatisme.*(?:os|rachis|membre)|orthopedi|luxation|osteosynthese|impotence fonctionnelle|accident de circulation|rachis|rachidien|epaule|genou/],
  ["Urgences", /brulure|polytraumati|etat de choc|urgence vitale|reanimation initiale/],
  ["Urologie", /urolog|prostate|vesical|uretr|lithiase urinaire|colique nephretique/],
  ["Médecine interne", /medecine interne|lupus|vascularite|maladie systemique|saturnisme/],
];

/** Keyword-based proposal, deliberately not a medical diagnosis. */
export function suggestImportSpecialty(text: string, heading?: string): string {
  const normalizedHeading = normalize(heading ?? "");
  const exact = RESIDANAT_SPECIALTIES.find(s => normalize(s) === normalizedHeading);
  if (exact) return exact;
  const normalized = normalize(text);
  let best = "Médecine interne";
  let bestScore = 0;
  for (const [specialty, pattern] of SPECIALTY_RULES) {
    const matches = normalized.match(new RegExp(pattern.source, "g"))?.length ?? 0;
    const score = Math.min(matches, 6) + (normalized.includes(normalize(specialty)) ? 4 : 0);
    if (score > bestScore) { best = specialty; bestScore = score; }
  }
  return best;
}

function letters(raw: string): string[] {
  const stripped = raw.toUpperCase().replace(/[\s,;/+&.\-]/g, "");
  if (!/^[A-F]{1,6}$/.test(stripped) || new Set(stripped).size !== stripped.length) return [];
  return [...stripped].sort();
}

/** Parse only explicit answer-table rows; never infer an answer from medical text. */
function answerPairs(line: string): { number: number; keys: string[] }[] {
  const result: { number: number; keys: string[] }[] = [];
  const rx = /(?:^|\s)(?:Q(?:uestion)?\s*)?(\d{1,4})\s*(?:[:.)\-–]\s*|\s+)([A-F](?:[A-F]|\s*[,;/+&]\s*[A-F]){0,5})(?=\s|$)/gi;
  for (const match of line.matchAll(rx)) {
    const keys = letters(match[2]);
    if (keys.length && Number(match[1]) > 0) result.push({ number: Number(match[1]), keys });
  }
  for (const match of line.matchAll(/(?:^|\s)(\d{1,4})([A-F]{1,6})(?=\s|$)/gi)) {
    const keys = letters(match[2]);
    if (keys.length && Number(match[1]) > 0) result.push({ number: Number(match[1]), keys });
  }
  return result;
}

export function parseCorrectionText(text: string): { answers: Record<number, string[]>; conflicts: number[] } {
  const found = new Map<number, string[] | null>();
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) for (const { number, keys } of answerPairs(line)) {
    const prior = found.get(number);
    if (prior === null) continue;
    found.set(number, prior && prior.join("") !== keys.join("") ? null : keys);
  }
  return { answers: Object.fromEntries([...found].filter((entry): entry is [number, string[]] => entry[1] !== null)),
    conflicts: [...found].filter(([, value]) => value === null).map(([number]) => number) };
}

export function parseImportedPages(pages: ExtractedPage[], fingerprint: string): ImportParseResult {
  if (!/^[a-f0-9]{64}$/i.test(fingerprint)) throw new Error("Empreinte du document invalide.");
  const raw: RawQuestion[] = [];
  const allCases: RawCase[] = [];
  const answers = new Map<number, string[] | null>();
  const warnings: string[] = [];
  let current: RawQuestion | undefined;
  let activeCase: RawCase | undefined;
  let collectingCase = false;
  let heading: string | undefined;
  let answerSection = false;
  let ignoredOptions = 0;
  function flush() { if (current) { raw.push(current); current = undefined; } }
  function putAnswer(number: number, keys: string[]) {
    if (!keys.length) return;
    const prior = answers.get(number);
    if (prior === null) return;
    if (prior && prior.join("") !== keys.join("")) answers.set(number, null);
    else answers.set(number, keys);
  }
  for (const page of pages) {
    const lines = page.text.replace(/\r\n?/g, "\n").split("\n").map(line => line.trim()).filter(Boolean);
    const gridLine = /^(?:\s*(?:q(?:uestion)?\s*)?\d{1,4}\s*[:.)\-–]?\s*[A-F](?:[A-F]|\s*[,;/+&]\s*[A-F]){0,5}\s*)+$/i;
    if (!answerSection && lines.filter(line => gridLine.test(line) && answerPairs(line).length > 0).length >= 2 && !lines.some(line => optionPattern.test(line))) {
      flush(); answerSection = true;
    }
    for (const line of lines) {
      if (correctionHeading.test(line)) {
        const inline = current && current.options.length >= 2 ? inlineAnswer.exec(line) : null;
        if (inline && current) { current.inline = letters(inline[1]); continue; }
        flush(); answerSection = true;
        for (const pair of answerPairs(line)) putAnswer(pair.number, pair.keys);
        continue;
      }
      if (answerSection) {
        for (const pair of answerPairs(line)) putAnswer(pair.number, pair.keys);
        continue;
      }
      if (pageFooter.test(line) || /^(?:www\.)?ency-education\.(?:com|net)$/i.test(line)) continue;
      const section = RESIDANAT_SPECIALTIES.find(s => normalize(s) === normalize(line));
      if (section) { flush(); heading = section; activeCase = undefined; collectingCase = false; continue; }
      const caseMatch = casePattern.exec(line);
      if (caseMatch) {
        flush(); activeCase = { sequence: allCases.length + 1, page: page.page, parts: [] }; allCases.push(activeCase);
        collectingCase = true; if (caseMatch[1]) activeCase.parts.push(caseMatch[1]); continue;
      }
      if (/^qcm\s*[:.]?$/i.test(line)) { flush(); activeCase = undefined; collectingCase = false; continue; }
      const inline = current && current.options.length >= 2 ? inlineAnswer.exec(line) : null;
      if (inline && current) { current.inline = letters(inline[1]); continue; }
      const q = questionPattern.exec(line);
      if (q) {
        flush(); collectingCase = false;
        current = { number: Number(q[1]), page: page.page, prompt: q[2] ? [q[2]] : [], options: [], clinicalCase: activeCase, heading, duplicates: false };
        continue;
      }
      const opt = optionPattern.exec(line);
      if (opt && current) {
        const id = opt[1].toUpperCase();
        if (current.options.some(option => option.id === id)) { current.duplicates = true; ignoredOptions++; }
        else current.options.push({ id, parts: opt[2] ? [opt[2]] : [] });
        continue;
      }
      if (collectingCase && activeCase) activeCase.parts.push(line);
      else if (current) {
        const last = current.options[current.options.length - 1];
        if (last) last.parts.push(line); else current.prompt.push(line);
      }
    }
  }
  flush();
  if (ignoredOptions) warnings.push(`${ignoredOptions} proposition(s) répétée(s) ou mal lue(s) : vérifiez les options.`);
  const counts = new Map<number, number>();
  for (const item of raw) counts.set(item.number, (counts.get(item.number) ?? 0) + 1);
  const duplicateNumbers = [...counts].filter(([, count]) => count > 1).map(([number]) => number);
  if (duplicateNumbers.length) warnings.push(`Numéros répétés : ${duplicateNumbers.join(", ")}. Corrigez-les ou excluez les doublons avant l’enregistrement.`);
  const caseMeta = new Map<number, { clinicalCase: ClinicalCase; specialty: string; lesson: string }>();
  for (const item of allCases) {
    const related = raw.filter(q => q.clinicalCase === item);
    if (!related.length) continue;
    const explicit = clean(item.parts.join(" "));
    const context = explicit || clean(related[0].prompt.join(" "));
    if (context.length < 10) { warnings.push(`Le contexte du cas ${item.sequence} est trop court : vérifiez le document.`); continue; }
    if (context.length > 5000) warnings.push(`Le contexte du cas ${item.sequence} dépasse 5 000 caractères et a été tronqué : corrigez-le avant l’enregistrement.`);
    const caseNote = context.length > 5000 ? "Contexte tronqué à 5 000 caractères : vérifiez et corrigez avec la source." : !explicit ? "Le contexte semble intégré à la première question : vérifiez la source." : "";
    const clinicalCase: ClinicalCase = {
      id: `upload-${fingerprint.slice(0, 24).toLowerCase()}-cas-${item.sequence}`,
      title: `Cas clinique ${item.sequence}`,
      context: context.slice(0, 5000),
      sourcePage: item.page,
      ...(caseNote ? { note: caseNote } : {}),
    };
    const specialty = suggestImportSpecialty(`${context} ${clean(related[0].prompt.join(" "))}`, related[0].heading);
    const lesson = inferResidanatLesson(specialty, `${context} ${clean(related[0].prompt.join(" "))}`);
    caseMeta.set(item.sequence, { clinicalCase, specialty, lesson });
  }
  const questions: ImportCandidate[] = raw.map((item, index) => {
    const options = item.options.map(option => ({ id: option.id, text: clean(option.parts.join(" ")) }));
    const prompt = clean(item.prompt.join(" "));
    const caseInfo = item.clinicalCase ? caseMeta.get(item.clinicalCase.sequence) : undefined;
    const specialty = caseInfo?.specialty ?? suggestImportSpecialty(`${prompt} ${options.map(o=>o.text).join(" ")}`, item.heading);
    const lesson = caseInfo?.lesson ?? inferResidanatLesson(specialty, prompt);
    const table = answers.get(item.number);
    const inline = item.inline;
    let answerSource: ImportCandidate["answerSource"] = "missing";
    let correctOptionIds: string[] = [];
    if (table === null || (table && inline?.length && table.join("") !== inline.join(""))) answerSource = "conflict";
    else if (table?.length) { answerSource = "grid"; correctOptionIds = table; }
    else if (inline?.length) { answerSource = "inline"; correctOptionIds = inline; }
    if (correctOptionIds.some(id => !options.some(o => o.id === id))) {
      warnings.push(`Question ${item.number} : la grille cite une proposition absente ; contrôlez les options.`);
      correctOptionIds = []; answerSource = "conflict";
    }
    if (item.duplicates) { correctOptionIds = []; answerSource = "conflict"; }
    return { uid: `${fingerprint.slice(0, 12)}-${index}`, sourceNumber: item.number, sourcePage: item.page,
      specialty, lesson, prompt, options, correctOptionIds, ...(caseInfo ? { clinicalCase: caseInfo.clinicalCase } : {}), answerSource, included: true };
  });
  if (!questions.length) warnings.push("Aucun QCM numéroté reconnu. Vérifiez la qualité du fichier ou utilisez des images plus nettes.");
  if (questions.length > 300) warnings.push("Plus de 300 questions détectées : importez le document en plusieurs lots.");
  return { questions, warnings, answerKeysFound: [...answers.values()].filter(Boolean).length };
}
