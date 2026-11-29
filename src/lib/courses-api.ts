import "server-only";
import { ensureDatabaseReady } from "@/db/bootstrap";
import { ensureCourseSchema } from "@/db/courses-bootstrap";
import { authorizeResidanat } from "@/lib/residanat-access";
import type { SessionUser } from "@/lib/auth";
import { QcmError } from "@/lib/residanat";

export async function readCourseJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 20_000) throw new QcmError("Formulaire trop volumineux.", 413);
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new QcmError("Formulaire invalide.", 400); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new QcmError("Formulaire invalide.", 400);
  return data as Record<string, unknown>;
}

export async function withCourses(request: Request, handler: (user: SessionUser) => Promise<Response>): Promise<Response> {
  let response: Response;
  try {
    const auth = await authorizeResidanat(request);
    if (auth.response) response = auth.response;
    else {
      await ensureDatabaseReady();
      await ensureCourseSchema();
      response = await handler(auth.user);
    }
  } catch (error) {
    if (error instanceof QcmError) response = Response.json({ error: error.message }, { status: error.status });
    else { console.error("[cours] request failed"); response = Response.json({ error: "Impossible de terminer la demande. Vos données sont conservées ; réessayez." }, { status: 503 }); }
  }
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Vary", "Cookie");
  return response;
}
