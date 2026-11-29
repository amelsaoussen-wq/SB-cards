import { withResidanat } from "@/lib/residanat-api";
import { QcmError } from "@/lib/residanat";
import { findPersonalImport, savePersonalImport } from "@/lib/residanat-user-import";
import { MAX_PERSONAL_IMPORT_BODY, validatePersonalImport } from "@/lib/residanat-user-import-model";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return withResidanat(request, async user => {
    const fingerprint = new URL(request.url).searchParams.get("fingerprint") ?? "";
    if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new QcmError("Empreinte du document invalide.", 400);
    return Response.json({ import: await findPersonalImport(user.id, fingerprint) });
  });
}

export async function POST(request: Request) {
  return withResidanat(request, async user => {
    const length = Number(request.headers.get("content-length") ?? 0);
    if (Number.isFinite(length) && length > MAX_PERSONAL_IMPORT_BODY * 3) throw new QcmError("Le lot est trop volumineux.", 413);
    const text = await request.text();
    if (text.length > MAX_PERSONAL_IMPORT_BODY) throw new QcmError("Le lot est trop volumineux. Divisez-le en plusieurs documents.", 413);
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new QcmError("Le formulaire d’import n’est pas valide.", 400); }
    const result = validatePersonalImport(raw);
    if ("error" in result) throw new QcmError(result.error, 400);
    const saved = await savePersonalImport(user.id, result.data);
    return Response.json(saved, { status: saved.status === "created" ? 201 : 200 });
  });
}
