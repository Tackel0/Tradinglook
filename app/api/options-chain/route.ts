import { logError } from "@/lib/server/logger";
import { optionsChainRequest } from "@/lib/server/optionsChain";
import { HttpError, isSameOriginRequest } from "@/lib/server/security";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, max-age=30" };
  if (!isSameOriginRequest(request, { allowMissingOrigin: true })) {
    return Response.json({ error: "Same-origin requests only." }, { status: 403, headers });
  }
  const url = new URL(request.url);
  const symbol = (url.searchParams.get("symbol") ?? "").trim();
  const expiry = (url.searchParams.get("expiry") ?? "near").trim();
  if (!symbol || symbol.length > 32) {
    return Response.json({ error: "Symbol erforderlich." }, { status: 400, headers });
  }
  if (expiry !== "near" && expiry !== "nearest" && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
    return Response.json({ error: "Ungültiger Verfallstermin." }, { status: 400, headers });
  }
  const alpacaKey = request.headers.get("x-alpaca-key")?.trim() || undefined;
  const alpacaSecret = request.headers.get("x-alpaca-secret")?.trim() || undefined;
  try {
    const data = await optionsChainRequest(symbol, expiry, request.signal, fetch, Date.now(), {
      alpacaKey,
      alpacaSecret,
    });
    return Response.json(data, { headers });
  } catch (error) {
    if (!(error instanceof HttpError)) logError("api.optionsChain.error", error);
    return Response.json(
      {
        error: error instanceof HttpError ? error.message : "Optionsdaten vorübergehend nicht verfügbar.",
        byokRequired: error instanceof HttpError && error.status === 401,
      },
      { status: error instanceof HttpError ? error.status : 503, headers },
    );
  }
}
