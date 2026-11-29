"use client";

import { useEffect, useRef, useState } from "react";
import { inferResidanatLesson, suggestedLessons } from "@/lib/residanat-course-map";
import { RESIDANAT_SPECIALTIES, validateQcm, type ClinicalCase } from "@/lib/residanat-model";
import { parseCorrectionText, parseImportedPages, type ExtractedPage, type ImportCandidate } from "@/lib/residanat-import-parser";
import { fingerprintFiles, readImportFiles, validateImportFiles, type ImportProgress } from "@/lib/residanat-import-reader";
import { validatePersonalImport, MAX_PERSONAL_IMPORT_QUESTIONS } from "@/lib/residanat-user-import-model";
import { practiceRequest } from "@/lib/residanat-client";

type Receipt = { status: "created" | "exists" | "known"; documentKey: string; title: string; count: number };
const REVIEW_PAGE = 6;

function candidateIssue(q: ImportCandidate, duplicates: Set<number>): string | null {
  if (!Number.isSafeInteger(q.sourceNumber) || q.sourceNumber < 1 || q.sourceNumber > 9999) return "Numéro à corriger";
  if (duplicates.has(q.sourceNumber)) return "Numéro répété";
  if (q.clinicalCase?.note?.startsWith("Contexte tronqué")) return "Corrigez le contexte clinique tronqué.";
  const result = validateQcm({ ...q, source: "", explanation: "Corrigé du document personnel vérifié par la propriétaire." });
  return "error" in result ? result.error : null;
}

export function DocumentImporter({ onClose, onImported }: { onClose: () => void; onImported: (receipt: Receipt) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [pages, setPages] = useState<ExtractedPage[]>([]);
  const [questions, setQuestions] = useState<ImportCandidate[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [existing, setExisting] = useState<Receipt | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [reviewPage, setReviewPage] = useState(0);
  const [textPage, setTextPage] = useState(0);
  const [grid, setGrid] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { abort.current?.abort(); dialog?.close(); document.body.style.overflow = previous; };
  }, []);

  function setFileSelection(list: FileList | null) {
    const selected = Array.from(list ?? []);
    setFiles(selected); setTitle(selected[0]?.name.replace(/\.[^.]+$/, "").slice(0, 150) ?? "");
    setReviewing(false); setExisting(null); setPages([]); setQuestions([]); setWarnings([]); setError(""); setNotice(""); setConfirmed(false);
  }
  function moveFile(index: number, direction: number) {
    const next = [...files]; const destination = index + direction;
    if (destination < 0 || destination >= next.length) return;
    [next[index], next[destination]] = [next[destination], next[index]]; setFiles(next);
  }
  function updateQuestion(uid: string, update: Partial<ImportCandidate>) {
    setQuestions(current => current.map(q => q.uid === uid ? { ...q, ...update } : q)); setConfirmed(false); setNotice("");
  }
  function updateCase(id: string, update: Partial<ClinicalCase>) {
    setQuestions(current => current.map(q => q.clinicalCase?.id === id ? { ...q, clinicalCase: { ...q.clinicalCase, ...update } } : q)); setConfirmed(false);
  }
  function classify(q: ImportCandidate, specialty: string, lesson?: string) {
    const nextLesson = lesson ?? inferResidanatLesson(specialty, `${q.clinicalCase?.context ?? ""} ${q.prompt}`);
    setQuestions(current => current.map(item => item.uid === q.uid || (q.clinicalCase && item.clinicalCase?.id === q.clinicalCase.id)
      ? { ...item, specialty, lesson: nextLesson } : item)); setConfirmed(false);
  }
  async function analyze() {
    const invalid = validateImportFiles(files);
    if (invalid) { setError(invalid); return; }
    const controller = new AbortController(); abort.current = controller;
    setBusy(true); setError(""); setNotice(""); setExisting(null); setConfirmed(false);
    try {
      setProgress({ file: "", current: 0, total: files.length, stage: "Vérification du document" });
      const hash = await fingerprintFiles(files);
      const status = await practiceRequest<{ import: Receipt | null }>(`/api/residanat/import?fingerprint=${hash}`, { signal: controller.signal });
      if (status.import) { setExisting(status.import); setFingerprint(hash); return; }
      const extracted = await readImportFiles(files, setProgress, controller.signal);
      const result = parseImportedPages(extracted, hash);
      setFingerprint(hash); setPages(extracted); setQuestions(result.questions); setWarnings(result.warnings); setReviewPage(0); setTextPage(0); setReviewing(true);
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Lecture impossible. Vérifiez vos fichiers et réessayez.");
    } finally { if (abort.current === controller) { abort.current = null; setBusy(false); setProgress(null); } }
  }
  function reparse() {
    const result = parseImportedPages(pages, fingerprint);
    setQuestions(result.questions); setWarnings(result.warnings); setReviewPage(0); setConfirmed(false);
    setNotice("Texte relu. Vérifiez à nouveau tous les QCM et les réponses.");
  }
  function applyGrid() {
    const result = parseCorrectionText(grid);
    setQuestions(current => current.map(q => {
      if (result.conflicts.includes(q.sourceNumber)) return { ...q, correctOptionIds: [], answerSource: "conflict" };
      const answers = result.answers[q.sourceNumber];
      if (!answers?.length) return q;
      if (answers.some(id => !q.options.some(option => option.id === id))) return { ...q, correctOptionIds: [], answerSource: "conflict" };
      return { ...q, correctOptionIds: answers, answerSource: "grid" };
    }));
    setConfirmed(false);
    const count = Object.keys(result.answers).length;
    setNotice(count ? `${count} numéro(s) lus dans la grille. Vérifiez les correspondances et les options avant d’enregistrer.` : "Aucune réponse reconnue. Utilisez par exemple : 1: AC, puis 2: B sur une nouvelle ligne.");
    if (result.conflicts.length) setError(`Réponses contradictoires pour : ${result.conflicts.join(", ")}. Vérifiez ces questions.`); else setError("");
  }
  async function save() {
    const selected = questions.filter(q => q.included);
    const checked = validatePersonalImport({ title, fingerprint, questions: selected, confirmed });
    if ("error" in checked) { setError(checked.error); return; }
    setSaving(true); setError("");
    try {
      const receipt = await practiceRequest<Receipt>("/api/residanat/import", { method: "POST", body: JSON.stringify({ title, fingerprint, questions: selected, confirmed }) });
      onImported(receipt);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Enregistrement impossible. Votre sélection reste disponible."); }
    finally { setSaving(false); }
  }

  const selected = questions.filter(q => q.included);
  const numberCounts = new Map<number, number>();
  for (const q of selected) numberCounts.set(q.sourceNumber, (numberCounts.get(q.sourceNumber) ?? 0) + 1);
  const duplicates = new Set([...numberCounts].filter(([, count]) => count > 1).map(([number]) => number));
  const invalid = selected.filter(q => candidateIssue(q, duplicates));
  const pagesCount = Math.max(1, Math.ceil(questions.length / REVIEW_PAGE));
  const currentPage = Math.min(reviewPage, pagesCount - 1);
  const displayed = questions.slice(currentPage * REVIEW_PAGE, (currentPage + 1) * REVIEW_PAGE);

  return <dialog ref={dialogRef} aria-labelledby="document-import-title" onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
    className="m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-3xl overflow-y-auto rounded-3xl border border-blush-200 bg-white p-0 text-plum-900 shadow-2xl backdrop:bg-plum-900/45 backdrop:backdrop-blur-sm">
    <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-blush-100 bg-white/95 px-5 py-4 backdrop-blur sm:px-7">
      <div><p className="text-[0.65rem] font-bold uppercase tracking-widest text-blush-500">Résidanat · import privé</p><h2 id="document-import-title" className="mt-1 font-serif text-xl font-bold">Importer des QCM</h2></div>
      <button type="button" onClick={onClose} disabled={saving} className="sb-btn-ghost" aria-label="Fermer l’import">Fermer</button>
    </div>
    <div className="space-y-5 p-5 sm:p-7">
      <div className="rounded-2xl border border-gold-300/60 bg-amber-50/60 p-4 text-sm leading-relaxed text-plum-900/75">
        Choisis un PDF ou des images d’une même annale, <strong>questions et corrigé compris</strong>. La lecture se fait sur ton appareil ; les fichiers d’origine ne sont pas enregistrés. Seuls les QCM confirmés sont envoyés à ton espace privé.
      </div>
      {error && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="rounded-2xl border border-blush-200 bg-blush-50 p-3 text-sm text-blush-800">{notice}</p>}
      {!reviewing && !existing && <>
        <div><label htmlFor="import-files" className="sb-label">PDF ou images (JPG, PNG, WebP)</label>
          <input id="import-files" data-testid="import-files" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp" disabled={busy} onChange={event => setFileSelection(event.target.files)} className="block w-full rounded-2xl border border-blush-200 bg-blush-50/40 p-3 text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-blush-100 file:px-3 file:py-2 file:font-semibold file:text-blush-800" />
          <p className="mt-2 text-xs text-plum-900/55">15 fichiers, 50 pages et 75 Mo maximum par import. Si le corrigé est séparé, sélectionne-le après les questions.</p>
        </div>
        {files.length > 0 && <ol className="space-y-2">{files.map((file, index) => <li key={`${file.name}:${file.size}:${index}`} className="flex items-center gap-2 rounded-xl border border-blush-100 bg-white px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 break-all">{index + 1}. {file.name}</span>
          <button type="button" disabled={busy || index === 0} onClick={() => moveFile(index, -1)} className="font-bold text-blush-700 disabled:opacity-30" aria-label={`Monter ${file.name}`}>↑</button>
          <button type="button" disabled={busy || index === files.length - 1} onClick={() => moveFile(index, 1)} className="font-bold text-blush-700 disabled:opacity-30" aria-label={`Descendre ${file.name}`}>↓</button>
        </li>)}</ol>}
        <div><label htmlFor="import-title" className="sb-label">Nom de l’annale</label><input id="import-title" maxLength={150} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} className="sb-input" placeholder="Ex. Résidanat Constantine 2020" /></div>
        {busy && <div role="status" className="rounded-2xl border border-blush-200 bg-blush-50 p-4 text-sm"><p className="font-semibold">{progress?.stage ?? "Préparation…"}</p><p className="mt-1 break-all text-xs text-plum-900/60">{progress?.file}{progress?.current ? ` · ${progress.current}/${progress.total}` : ""}{progress?.fraction !== undefined ? ` · ${Math.round(progress.fraction * 100)} %` : ""}</p></div>}
        <div className="flex flex-wrap justify-end gap-2"><button type="button" onClick={onClose} className="sb-btn-secondary">{busy ? "Annuler" : "Fermer"}</button><button type="button" disabled={busy || !files.length || !title.trim()} onClick={() => void analyze()} className="sb-btn-primary">{busy ? "Lecture en cours…" : "Lire les questions"}</button></div>
      </>}
      {existing && <div className="rounded-2xl border border-gold-300/60 bg-amber-50 p-5"><p className="font-serif text-lg font-bold">Document déjà enregistré</p><p className="mt-2 text-sm text-plum-900/70">{existing.title} · {existing.count} QCM à l’import initial. Les modifications et suppressions restent conservées : le fichier ne sera pas importé une deuxième fois.</p><button type="button" className="sb-btn-primary mt-4" onClick={() => onImported(existing)}>Ouvrir la collection</button></div>}
      {reviewing && <>
        <div className="rounded-2xl border border-blush-200 bg-blush-50/60 p-4"><p className="font-serif text-lg font-bold">{questions.length} QCM détecté{questions.length !== 1 ? "s" : ""}</p><p className="mt-1 text-sm text-plum-900/70">{selected.length} sélectionné{selected.length !== 1 ? "s" : ""} · {invalid.length} à compléter · {pages.length} page{pages.length !== 1 ? "s" : ""} lue{pages.length !== 1 ? "s" : ""}.</p><p className="mt-2 text-xs leading-relaxed text-plum-900/60">La reconnaissance et le classement sont des propositions automatiques, pas un diagnostic. Vérifie le texte, le cours et chaque réponse avec ton document.</p></div>
        {warnings.length > 0 && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900"><p className="font-bold">Points à vérifier</p><ul className="mt-2 list-disc space-y-1 pl-4">{warnings.slice(0, 20).map((warning, i) => <li key={`${i}:${warning}`}>{warning}</li>)}{warnings.length > 20 && <li>Autres remarques : {warnings.length - 20}.</li>}</ul></div>}
        <div><label htmlFor="import-review-title" className="sb-label">Nom de l’annale</label><input id="import-review-title" value={title} maxLength={150} onChange={event => { setTitle(event.target.value); setConfirmed(false); }} className="sb-input" /></div>
        <details className="rounded-2xl border border-blush-200 p-4"><summary className="cursor-pointer text-sm font-bold">Ajouter ou corriger une grille de réponses</summary><p className="mt-2 text-xs text-plum-900/60">Saisis une ligne par question, par exemple « 1: AC » puis « 2: B ». Aucune réponse n’est inventée.</p><textarea aria-label="Grille de réponses" value={grid} onChange={event => setGrid(event.target.value)} rows={4} className="sb-textarea mt-3" placeholder={'1: AC\n2: B'} /><button type="button" onClick={applyGrid} className="sb-btn-secondary mt-3 text-xs">Appliquer la grille</button></details>
        <details className="rounded-2xl border border-blush-200 p-4"><summary className="cursor-pointer text-sm font-bold">Corriger le texte lu</summary><p className="mt-2 text-xs text-plum-900/60">Modifie le texte si l’OCR a raté une question, puis relis-le. Cela remplace les modifications de la liste ci-dessous.</p>{pages.length > 0 && <><select aria-label="Page du texte reconnu" value={textPage} onChange={event => setTextPage(Number(event.target.value))} className="sb-input mt-3">{pages.map((page, i) => <option key={`${page.fileName}:${i}`} value={i}>Page {page.page} · {page.fileName} · {page.method === "ocr" ? "OCR" : "texte PDF"}</option>)}</select><textarea aria-label="Texte reconnu" value={pages[textPage]?.text ?? ""} onChange={event => setPages(current => current.map((page, i) => i === textPage ? { ...page, text: event.target.value } : page))} rows={8} className="sb-textarea mt-3" /><button type="button" onClick={reparse} className="sb-btn-secondary mt-3 text-xs">Relire le texte</button></>}</details>
        {questions.length > 0 && <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-plum-900/60"><span>Questions {currentPage * REVIEW_PAGE + 1}–{Math.min((currentPage + 1) * REVIEW_PAGE, questions.length)} sur {questions.length}</span><div className="flex gap-2"><button type="button" disabled={currentPage === 0} onClick={() => setReviewPage(currentPage - 1)} className="sb-btn-secondary px-3 py-1.5 text-xs">← Précédent</button><button type="button" disabled={currentPage + 1 >= pagesCount} onClick={() => setReviewPage(currentPage + 1)} className="sb-btn-secondary px-3 py-1.5 text-xs">Suivant →</button></div></div>
          <div className="space-y-3">{displayed.map(q => {
            const issue = q.included ? candidateIssue(q, duplicates) : null;
            return <details key={q.uid} data-testid="import-candidate" className="rounded-2xl border border-blush-200 bg-white p-4">
              <summary className="cursor-pointer text-sm font-semibold"><span>Q{q.sourceNumber} · {q.specialty}</span><span className={`ml-2 text-xs ${issue ? "text-rose-700" : "text-emerald-700"}`}>{q.included ? issue ? "À vérifier" : "Prêt à vérifier" : "Exclu"}</span></summary>
              <div className="mt-4 space-y-4">
                <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={q.included} onChange={event => updateQuestion(q.uid, { included: event.target.checked })} className="h-4 w-4 accent-blush-600" /> Inclure cette question</label>
                {issue && <p className="text-xs text-rose-700">{issue}</p>}
                <div className="grid gap-3 sm:grid-cols-2"><div><label className="sb-label" htmlFor={`import-number-${q.uid}`}>Numéro d’origine</label><input id={`import-number-${q.uid}`} type="number" min={1} max={9999} value={q.sourceNumber} onChange={event => updateQuestion(q.uid, { sourceNumber: Number(event.target.value) })} className="sb-input" /></div><div><p className="sb-label">Page lue</p><p className="py-2 text-sm">{q.sourcePage}</p></div></div>
                <div><label className="sb-label" htmlFor={`import-specialty-${q.uid}`}>Spécialité proposée</label><select id={`import-specialty-${q.uid}`} value={q.specialty} onChange={event => classify(q, event.target.value)} className="sb-input">{RESIDANAT_SPECIALTIES.map(s => <option key={s}>{s}</option>)}</select></div>
                <div><label className="sb-label" htmlFor={`import-lesson-${q.uid}`}>Cours proposé</label><input id={`import-lesson-${q.uid}`} maxLength={120} list={`lessons-${q.uid}`} value={q.lesson} onChange={event => classify(q, q.specialty, event.target.value)} className="sb-input" /><datalist id={`lessons-${q.uid}`}>{suggestedLessons(q.specialty).map(s => <option key={s} value={s} />)}</datalist>{q.clinicalCase && <p className="mt-1 text-xs text-plum-900/55">La spécialité et le cours s’appliquent aux questions de ce cas.</p>}</div>
                {q.clinicalCase && <div className="rounded-2xl border border-gold-300/60 bg-amber-50/60 p-3"><label className="sb-label" htmlFor={`import-case-${q.uid}`}>{q.clinicalCase.title} · contexte commun</label><textarea id={`import-case-${q.uid}`} rows={4} maxLength={5000} value={q.clinicalCase.context} onChange={event => updateCase(q.clinicalCase!.id, { context: event.target.value, ...(q.clinicalCase!.note?.startsWith("Contexte tronqué") ? { note: undefined } : {}) })} className="sb-textarea" /><p className="mt-1 text-xs text-plum-900/55">Une modification du contexte s’applique à toutes les questions de ce cas.</p></div>}
                <div><label className="sb-label" htmlFor={`import-prompt-${q.uid}`}>Énoncé</label><textarea id={`import-prompt-${q.uid}`} maxLength={3000} rows={3} value={q.prompt} onChange={event => updateQuestion(q.uid, { prompt: event.target.value })} className="sb-textarea" /></div>
                <fieldset className="space-y-2"><legend className="text-sm font-bold">Propositions et réponses correctes</legend><p className="text-xs text-plum-900/55">Coche uniquement les lettres figurant dans le corrigé.</p>{q.options.map(option => <div key={option.id} className="rounded-xl border border-blush-100 p-3"><div className="flex items-center justify-between gap-3"><label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={q.correctOptionIds.includes(option.id)} onChange={() => updateQuestion(q.uid, { correctOptionIds: q.correctOptionIds.includes(option.id) ? q.correctOptionIds.filter(id => id !== option.id) : [...q.correctOptionIds, option.id].sort(), answerSource: "inline" })} className="h-4 w-4 accent-emerald-600" /> {option.id} · réponse du document</label><button type="button" disabled={q.options.length <= 2} aria-label={`Retirer Q${q.sourceNumber} proposition ${option.id}`} className="text-xs font-semibold text-rose-700 disabled:opacity-30" onClick={() => updateQuestion(q.uid, { options: q.options.filter(o => o.id !== option.id), correctOptionIds: q.correctOptionIds.filter(id => id !== option.id) })}>Retirer</button></div><textarea aria-label={`Q${q.sourceNumber} proposition ${option.id}`} maxLength={600} rows={2} value={option.text} onChange={event => updateQuestion(q.uid, { options: q.options.map(o => o.id === option.id ? { ...o, text: event.target.value } : o) })} className="sb-textarea mt-2" /></div>)}{q.options.length < 6 && <button type="button" className="sb-btn-secondary text-xs" onClick={() => { const id = [..."ABCDEF"].find(letter => !q.options.some(o => o.id === letter)); if (id) updateQuestion(q.uid, { options: [...q.options, { id, text: "" }].sort((a,b) => a.id.localeCompare(b.id)) }); }}>+ Ajouter une proposition</button>}</fieldset>
              </div>
            </details>;
          })}</div>
          {invalid.length > 0 && <button type="button" className="text-xs font-semibold text-rose-700 underline" onClick={() => setReviewPage(Math.floor(questions.findIndex(q => q.uid === invalid[0].uid) / REVIEW_PAGE))}>Aller à la première question à compléter</button>}
        </>}
        {questions.length > MAX_PERSONAL_IMPORT_QUESTIONS && <p className="text-xs text-amber-800">Un import contient au maximum {MAX_PERSONAL_IMPORT_QUESTIONS} questions. Exclue les questions supplémentaires ou répartis-les en plusieurs documents.</p>}
        <label className="flex items-start gap-3 rounded-2xl border border-gold-300/60 bg-amber-50/60 p-4 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-blush-600" /> <span>J’ai vérifié les énoncés, les spécialités et les réponses avec le document d’origine.</span></label>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={saving} onClick={onClose} className="sb-btn-secondary">Annuler</button><button type="button" disabled={saving || !confirmed || !selected.length || invalid.length > 0 || selected.length > MAX_PERSONAL_IMPORT_QUESTIONS} onClick={() => void save()} className="sb-btn-primary">{saving ? "Enregistrement…" : `Enregistrer ${selected.length} QCM`}</button></div>
      </>}
    </div>
  </dialog>;
}
