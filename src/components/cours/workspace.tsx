"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/ui";
import { practiceRequest } from "@/lib/residanat-client";
import { COURSE_EMOJI_SUGGESTIONS, COURSE_MAX_PDF_BYTES, COURSE_YEARS, cleanCourseEmoji, cleanCourseText, formatCourseSize, safePdfName, type CourseData, type CourseLesson, type CourseUploadInfo } from "@/lib/courses-model";

type Editor = { type: "specialty" | "lesson"; id?: string; name: string; emoji: string; file: File | null };
type Removal = { type: "specialty" | "lesson"; id: string; name: string };

function yearLabel(year: number) { return year === 1 ? "1ʳᵉ année" : `${year}ᵉ année`; }
function Dialog({ title, busy, onClose, children }: { title: string; busy?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current; dialog?.showModal();
    const previous = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { dialog?.close(); document.body.style.overflow = previous; };
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-3xl border border-blush-200 bg-white p-0 text-plum-900 shadow-2xl backdrop:bg-plum-900/45 backdrop:backdrop-blur-sm">
    <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-blush-100 bg-white/95 px-5 py-4 backdrop-blur"><div><p className="text-[0.65rem] font-bold uppercase tracking-widest text-blush-500">Cours · espace privé</p><h2 className="mt-1 font-serif text-xl font-bold">{title}</h2></div><button type="button" className="sb-btn-ghost" disabled={busy} onClick={onClose} aria-label="Fermer">Fermer</button></div>
    <div className="space-y-4 p-5 sm:p-6">{children}</div>
  </dialog>;
}

export function CourseWorkspace({ initial, initialYear, initialSpecialty }: { initial: CourseData; initialYear: number | null; initialSpecialty: string | null }) {
  const [data, setData] = useState(initial);
  const [year, setYear] = useState<number | null>(initialYear);
  const [specialtyId, setSpecialtyId] = useState<string | null>(initialSpecialty);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [progress, setProgress] = useState<{ title: string; current: number; total: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const activeUpload = useRef<AbortController | null>(null);
  useEffect(() => () => activeUpload.current?.abort(), []);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(""), 4500); return () => clearTimeout(timer); }, [toast]);

  const specialty = data.specialties.find(item => item.id === specialtyId && item.year === year);
  const yearSpecialties = data.specialties.filter(item => item.year === year);
  const lessons = data.lessons.filter(item => item.specialtyId === specialtyId);
  function navigate(nextYear: number | null, nextSpecialty: string | null = null) {
    setYear(nextYear); setSpecialtyId(nextSpecialty); setError("");
    const params = new URLSearchParams(); if (nextYear) params.set("annee", String(nextYear)); if (nextSpecialty) params.set("specialite", nextSpecialty);
    const query = params.toString(); window.history.replaceState(null, "", query ? `/dashboard/cours?${query}` : "/dashboard/cours");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function refresh() { setData(await practiceRequest<CourseData>("/api/cours")); }
  function showError(cause: unknown) { setError(cause instanceof Error ? cause.message : "Une erreur est survenue. Réessayez."); }
  function newSpecialty() { setEditor({ type: "specialty", name: "", emoji: "🩺", file: null }); setError(""); }
  function editSpecialty() { if (specialty) { setEditor({ type: "specialty", id: specialty.id, name: specialty.name, emoji: specialty.emoji, file: null }); setError(""); } }
  function newLesson() { setEditor({ type: "lesson", name: "", emoji: "", file: null }); setError(""); }
  function editLesson(lesson: CourseLesson) { setEditor({ type: "lesson", id: lesson.id, name: lesson.title, emoji: "", file: null }); setError(""); }

  async function uploadPdf(file: File, input: { specialtyId: string; title: string; lessonId?: string }): Promise<string> {
    if (!safePdfName(file.name) || file.size < 1 || file.size > COURSE_MAX_PDF_BYTES) throw new Error("Choisissez un fichier PDF de 25 Mo maximum.");
    if (await file.slice(0, 5).text() !== "%PDF-") throw new Error("Ce fichier ne semble pas être un PDF valide.");
    if (!globalThis.crypto?.subtle) throw new Error("Le navigateur ne peut pas vérifier ce fichier. Utilisez une connexion HTTPS et un navigateur récent.");
    const controller = new AbortController(); activeUpload.current = controller;
    let uploadId: string | undefined;
    try {
      setProgress({ title: "Vérification du PDF", current: 0, total: 1 });
      const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, "0")).join("");
      if (controller.signal.aborted) throw new DOMException("Transfert annulé.", "AbortError");
      const session = await practiceRequest<CourseUploadInfo>("/api/cours", { method: "POST", signal: controller.signal, body: JSON.stringify({ type: "upload", ...input, fileName: file.name, fileSize: file.size, sha256 }) });
      uploadId = session.id;
      for (let position = 0; position < session.chunkCount; position++) {
        const part = file.slice(position * session.chunkSize, Math.min(file.size, (position + 1) * session.chunkSize));
        let done = false;
        for (let attempt = 0; attempt < 2 && !done; attempt++) {
          let response: Response;
          try { response = await fetch(`/api/cours/uploads/${session.id}/${position}`, { method: "PUT", credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/octet-stream" }, body: part }); }
          catch (cause) { if (controller.signal.aborted || attempt === 1) throw cause; continue; }
          if (!response.ok) {
            const body = await response.json().catch(() => null);
            if (response.status >= 500 && attempt === 0) continue;
            throw new Error(body?.error ?? "Le transfert du PDF a échoué.");
          }
          done = true;
        }
        setProgress({ title: "Envoi sécurisé du PDF", current: position + 1, total: session.chunkCount });
      }
      setProgress({ title: "Enregistrement du cours", current: session.chunkCount, total: session.chunkCount });
      let result: { id: string } | undefined;
      for (let attempt = 0; attempt < 2 && !result; attempt++) {
        try { result = await practiceRequest<{ id: string }>(`/api/cours/uploads/${session.id}`, { method: "POST", signal: controller.signal }); }
        catch (cause) { if (controller.signal.aborted || attempt === 1) throw cause; }
      }
      if (!result) throw new Error("Le cours n’a pas pu être enregistré.");
      return result.id;
    } catch (cause) {
      if (uploadId) {
        try {
          const state = await practiceRequest<{ status: string; lessonId: string | null }>(`/api/cours/uploads/${uploadId}`);
          if (state.status === "complete" && state.lessonId) return state.lessonId;
        } catch { /* A network failure is handled by the retry message below. */ }
        await fetch(`/api/cours/uploads/${uploadId}`, { method: "DELETE", credentials: "same-origin", cache: "no-store" }).catch(() => undefined);
      }
      if (controller.signal.aborted) throw new Error("Transfert annulé. Aucun PDF incomplet n’a été enregistré.");
      throw cause;
    } finally { activeUpload.current = null; setProgress(null); }
  }

  async function saveEditor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editor || busy) return;
    const value = cleanCourseText(editor.name, editor.type === "specialty" ? 120 : 160);
    if (!value) { setError("Saisis un nom valide."); return; }
    if (editor.type === "specialty" && !cleanCourseEmoji(editor.emoji)) { setError("Choisis un emoji pour la spécialité."); return; }
    setBusy(true); setError("");
    try {
      if (editor.type === "specialty") {
        if (!year) throw new Error("Choisis une année.");
        await practiceRequest("/api/cours", { method: editor.id ? "PATCH" : "POST", body: JSON.stringify({ type: "specialty", id: editor.id, year, name: value, emoji: editor.emoji }) });
      } else {
        if (!specialty) throw new Error("Choisis une spécialité.");
        if (editor.id) await practiceRequest("/api/cours", { method: "PATCH", body: JSON.stringify({ type: "lesson", id: editor.id, title: value }) });
        else if (editor.file) await uploadPdf(editor.file, { specialtyId: specialty.id, title: value });
        else await practiceRequest("/api/cours", { method: "POST", body: JSON.stringify({ type: "lesson", specialtyId: specialty.id, title: value }) });
      }
      await refresh(); setEditor(null); setToast(editor.type === "specialty" ? "Spécialité enregistrée." : "Cours enregistré.");
    } catch (cause) { showError(cause); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!removal || busy) return; setBusy(true); setError("");
    try {
      await practiceRequest("/api/cours", { method: "DELETE", body: JSON.stringify({ type: removal.type, id: removal.id }) });
      await refresh(); if (removal.type === "specialty" && specialtyId === removal.id) navigate(year); setRemoval(null); setToast("Suppression effectuée.");
    } catch (cause) { showError(cause); }
    finally { setBusy(false); }
  }
  async function replacePdf(file: File | undefined) {
    const lesson = data.lessons.find(item => item.id === replaceId.current); replaceId.current = null;
    if (!file || !lesson || !specialty || busy) return; setBusy(true); setError("");
    try { await uploadPdf(file, { specialtyId: specialty.id, lessonId: lesson.id, title: lesson.title }); await refresh(); setToast("PDF enregistré."); }
    catch (cause) { showError(cause); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-5xl space-y-6">
    <PageHeader eyebrow="Espace privé · SB Cards" title="Cours" description="Organise tes cours de médecine, de la 1ʳᵉ à la 6ᵉ année, à ton rythme." />
    <section className="relative overflow-hidden rounded-3xl border border-gold-300/70 bg-[linear-gradient(125deg,#fffaf0,#fdf0f6_65%,#f9e6ef)] p-5 sm:p-7">
      <svg aria-hidden="true" viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="3" className="absolute -right-4 -top-4 h-32 w-32 text-gold-500/15"><path d="M14 21c17-6 28-4 36 3v57c-8-7-19-9-36-3V21Zm72 0c-17-6-28-4-36 3v57c8-7 19-9 36-3V21Z" /><path d="M24 34c8-2 14-1 18 1m-18 10c8-2 14-1 18 1m34-12c-8-2-14-1-18 1m18 10c-8-2-14-1-18 1" /></svg>
      <p className="text-[0.65rem] font-bold uppercase tracking-[0.2em] text-gold-500">Ma bibliothèque médicale</p>
      <h2 className="mt-2 font-serif text-2xl font-bold">Tes six années, à ta façon</h2>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-plum-900/65">Ajoute tes spécialités, choisis leur emoji et classe chaque cours avec son PDF.</p>
      <div className="mt-4 flex flex-wrap gap-2"><span className="sb-chip">6 années</span><span className="sb-chip">{data.specialties.length} spécialité{data.specialties.length !== 1 ? "s" : ""}</span><span className="sb-chip">{data.lessons.length} cours</span></div>
    </section>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gold-300/60 bg-white/80 px-4 py-3 text-xs"><span className="flex items-center gap-2 font-semibold text-blush-800"><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></svg>Réservé au compte propriétaire</span><span className="text-plum-900/55">Tes cours et PDF restent privés.</span></div>
    {error && !editor && !removal && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
    {progress && <div role="status" className="rounded-2xl border border-blush-200 bg-white p-4"><div className="flex flex-wrap justify-between gap-2 text-sm"><span className="font-semibold">{progress.title}</span><span className="text-blush-700">{Math.round(progress.current * 100 / progress.total)} %</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-blush-100"><div className="h-full rounded-full bg-blush-500 transition-all" style={{ width: `${progress.current * 100 / progress.total}%` }} /></div><button type="button" onClick={() => activeUpload.current?.abort()} className="mt-2 text-xs font-semibold text-blush-700 underline">Annuler le transfert</button></div>}
    <nav aria-label="Parcours des cours" className="flex flex-wrap items-center gap-2 text-xs"><button type="button" onClick={() => navigate(null)} className={`rounded-full border px-3 py-1.5 font-semibold ${!year ? "border-blush-300 bg-blush-100 text-blush-800" : "border-blush-200 bg-white text-blush-700"}`} aria-current={!year ? "page" : undefined}>1 · Années</button>{year && <><span aria-hidden="true" className="text-blush-400">›</span><button type="button" onClick={() => navigate(year)} className={`rounded-full border px-3 py-1.5 font-semibold ${!specialty ? "border-blush-300 bg-blush-100 text-blush-800" : "border-blush-200 bg-white text-blush-700"}`} aria-current={!specialty ? "page" : undefined}>2 · {yearLabel(year)}</button></>}{specialty && <><span aria-hidden="true" className="text-blush-400">›</span><span aria-current="page" className="max-w-full break-words rounded-full border border-gold-300/70 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900">3 · {specialty.emoji} {specialty.name}</span></>}</nav>
    {!year ? <section aria-label="Années de médecine"><div className="mb-4"><h2 className="font-serif text-xl font-bold">Choisir une année</h2><p className="mt-1 text-xs text-plum-900/55">Les spécialités sont à ajouter selon ton programme.</p></div><div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{COURSE_YEARS.map(item => {
      const modules = data.specialties.filter(s => s.year === item), count = modules.reduce((n, s) => n + s.lessonCount, 0);
      return <button key={item} type="button" data-testid="course-year" aria-label={`Ouvrir ${yearLabel(item)}`} onClick={() => navigate(item)} className="sb-panel group min-w-0 p-4 text-left transition hover:-translate-y-0.5 hover:border-blush-400 sm:p-5"><span className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl border border-gold-300/60 bg-amber-50 font-serif text-lg font-bold text-amber-800">{String(item).padStart(2, "0")}</span><span className="block font-serif text-lg font-bold">{yearLabel(item)}</span><span className="mt-2 block text-xs text-plum-900/55">{modules.length} spécialité{modules.length !== 1 ? "s" : ""} · {count} cours <span className="text-blush-600">→</span></span></button>;
    })}</div></section> : !specialty ? <section aria-label={`Spécialités ${yearLabel(year)}`}><div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blush-500">{yearLabel(year)}</p><h2 className="mt-1 font-serif text-xl font-bold">Mes spécialités</h2><p className="mt-1 text-xs text-plum-900/55">Écris librement le nom et choisis un emoji.</p></div><button type="button" className="sb-btn-primary" onClick={newSpecialty}>+ Ajouter une spécialité</button></div>{yearSpecialties.length ? <div className="grid gap-3 sm:grid-cols-2">{yearSpecialties.map(item => <article key={item.id} className="sb-panel min-w-0 p-4"><button type="button" data-testid="course-specialty" aria-label={`Ouvrir ${item.name}`} onClick={() => navigate(year, item.id)} className="flex w-full min-w-0 items-center gap-4 text-left"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-gold-300/60 bg-amber-50 text-2xl" aria-hidden="true">{item.emoji}</span><span className="min-w-0 flex-1"><span className="block break-words font-serif text-lg font-bold">{item.name}</span><span className="mt-1 block text-xs text-plum-900/55">{item.lessonCount} cours</span></span><span className="text-blush-600">→</span></button><div className="mt-3 flex justify-end gap-3 border-t border-blush-100 pt-3"><button type="button" className="text-xs font-semibold text-blush-700" onClick={() => { setEditor({ type: "specialty", id: item.id, name: item.name, emoji: item.emoji, file: null }); setError(""); }}>Modifier</button><button type="button" className="text-xs font-semibold text-rose-700" onClick={() => { setRemoval({ type: "specialty", id: item.id, name: item.name }); setError(""); }}>Supprimer</button></div></article>)}</div> : <div className="rounded-3xl border border-dashed border-blush-300 bg-white/70 px-5 py-12 text-center"><div className="text-3xl">🩺</div><h3 className="mt-3 font-serif text-lg font-bold">Aucune spécialité pour cette année</h3><p className="mt-2 text-sm text-plum-900/60">Ajoute la première avec son nom et son emoji.</p><button type="button" className="sb-btn-primary mt-4" onClick={newSpecialty}>+ Ajouter une spécialité</button></div>}</section> : <section aria-label={`Cours ${specialty.name}`}><div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blush-500">{yearLabel(year)} · spécialité</p><h2 className="mt-1 break-words font-serif text-xl font-bold">{specialty.emoji} {specialty.name}</h2><p className="mt-1 text-xs text-plum-900/55">{lessons.length} cours · PDF jusqu’à 25 Mo chacun</p></div><div className="flex flex-wrap gap-2"><button type="button" className="sb-btn-secondary" onClick={editSpecialty}>Modifier</button><button type="button" className="sb-btn-primary" onClick={newLesson}>+ Ajouter un cours</button></div></div>
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void replacePdf(file); }} />
      {lessons.length ? <div className="space-y-3">{lessons.map(lesson => <article key={lesson.id} data-testid="course-lesson" className="sb-panel flex flex-wrap items-start gap-4 p-4 sm:p-5"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-gold-300/60 bg-amber-50 text-xl" aria-hidden="true">📄</span><div className="min-w-0 flex-1"><h3 className="break-words font-serif text-lg font-bold">{lesson.title}</h3><p className="mt-1 break-all text-xs text-plum-900/55">{lesson.pdfSize ? `${lesson.pdfName} · ${formatCourseSize(lesson.pdfSize)}` : "Aucun PDF ajouté"}</p><div className="mt-3 flex flex-wrap items-center gap-2">{lesson.pdfSize > 0 && <><a href={`/api/cours/files/${lesson.id}`} target="_blank" rel="noopener noreferrer" className="sb-btn-primary px-3 py-2 text-xs">Ouvrir le PDF ↗</a><a href={`/api/cours/files/${lesson.id}?download=1`} className="sb-btn-secondary px-3 py-2 text-xs">Télécharger</a></>}<button type="button" disabled={busy} className="sb-btn-secondary px-3 py-2 text-xs" onClick={() => { replaceId.current = lesson.id; fileRef.current?.click(); }}>{lesson.pdfSize ? "Remplacer le PDF" : "Ajouter un PDF"}</button><button type="button" disabled={busy} className="sb-btn-ghost px-2 py-2 text-xs" onClick={() => editLesson(lesson)}>Modifier</button><button type="button" disabled={busy} className="sb-btn-ghost px-2 py-2 text-xs text-rose-700" onClick={() => { setRemoval({ type: "lesson", id: lesson.id, name: lesson.title }); setError(""); }}>Supprimer</button></div></div></article>)}</div> : <div className="rounded-3xl border border-dashed border-blush-300 bg-white/70 px-5 py-12 text-center"><div className="text-3xl">📖</div><h3 className="mt-3 font-serif text-lg font-bold">Aucun cours pour le moment</h3><p className="mt-2 text-sm text-plum-900/60">Ajoute un titre et, si tu le souhaites, son PDF.</p><button type="button" className="sb-btn-primary mt-4" onClick={newLesson}>+ Ajouter un cours</button></div>}</section>}
    {editor && <Dialog title={editor.type === "specialty" ? editor.id ? "Modifier la spécialité" : "Nouvelle spécialité" : editor.id ? "Modifier le cours" : "Nouveau cours"} busy={busy} onClose={() => setEditor(null)}><form onSubmit={saveEditor} className="space-y-4">{error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}<div><label htmlFor="course-editor-name" className="sb-label">{editor.type === "specialty" ? "Nom de la spécialité" : "Titre du cours"}</label><input id="course-editor-name" className="sb-input" required maxLength={editor.type === "specialty" ? 120 : 160} value={editor.name} onChange={event => setEditor({ ...editor, name: event.target.value })} placeholder={editor.type === "specialty" ? "Ex. Anatomie" : "Ex. Anatomie du cœur"} /></div>{editor.type === "specialty" ? <div><label htmlFor="course-editor-emoji" className="sb-label">Emoji</label><input id="course-editor-emoji" className="sb-input" required maxLength={32} value={editor.emoji} onChange={event => setEditor({ ...editor, emoji: event.target.value })} /><div className="mt-2 flex flex-wrap gap-2">{COURSE_EMOJI_SUGGESTIONS.map(item => <button type="button" key={item} aria-label={`Choisir ${item}`} aria-pressed={editor.emoji === item} onClick={() => setEditor({ ...editor, emoji: item })} className={`flex h-10 w-10 items-center justify-center rounded-xl border text-xl ${editor.emoji === item ? "border-blush-500 bg-blush-100" : "border-blush-200 bg-white"}`}>{item}</button>)}</div></div> : !editor.id && <div><label htmlFor="course-editor-pdf" className="sb-label">PDF (facultatif, 25 Mo maximum)</label><input id="course-editor-pdf" type="file" accept="application/pdf,.pdf" onChange={event => setEditor({ ...editor, file: event.target.files?.[0] ?? null })} className="block w-full rounded-xl border border-blush-200 p-3 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-blush-100 file:px-3 file:py-2 file:font-semibold file:text-blush-800" /><p className="mt-2 text-xs text-plum-900/55">Tu peux aussi ajouter le PDF plus tard.</p></div>}{progress && <div role="status" className="rounded-xl border border-blush-200 bg-blush-50 p-3 text-sm"><p className="font-semibold">{progress.title} · {Math.round(progress.current * 100 / progress.total)} %</p><button type="button" onClick={() => activeUpload.current?.abort()} className="mt-2 text-xs font-semibold text-blush-700 underline">Annuler le transfert</button></div>}<div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} className="sb-btn-secondary" onClick={() => setEditor(null)}>Annuler</button><button type="submit" disabled={busy} className="sb-btn-primary">{busy ? "Enregistrement…" : "Enregistrer"}</button></div></form></Dialog>}
    {removal && <Dialog title="Confirmer la suppression" busy={busy} onClose={() => setRemoval(null)}>{error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}<p className="text-sm leading-relaxed text-plum-900/75">Supprimer <strong>{removal.name}</strong> ? {removal.type === "specialty" ? "Tous ses cours et PDF seront également supprimés." : "Son PDF sera également supprimé."} Cette action est définitive.</p><div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} className="sb-btn-secondary" onClick={() => setRemoval(null)}>Annuler</button><button type="button" disabled={busy} className="sb-btn-danger" onClick={() => void remove()}>Confirmer la suppression</button></div></Dialog>}
    {toast && <p role="status" className="fixed bottom-5 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-xl bg-plum-900 px-4 py-3 text-sm font-semibold text-white shadow-lg">{toast}</p>}
  </div>;
}
