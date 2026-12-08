import { PermanentError, RetryableError } from "./retry";

export interface JsonResponse {
  status: number;
  body: unknown;
}

export async function postJson(
  url: string,
  body: unknown,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<JsonResponse> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    throw new RetryableError(`POST ${url} failed: ${reason}`);
  }

  const text = await res.text().catch(() => "");
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = text;
  }

  if (res.ok) return { status: res.status, body: parsed };

  const detail = typeof parsed === "object" && parsed !== null ? JSON.stringify(parsed) : String(parsed);
  const message = `POST ${url} -> ${res.status} ${detail}`;
  if (res.status >= 500 || res.status === 408 || res.status === 429) {
    throw new RetryableError(message, res.status);
  }
  throw new PermanentError(message, res.status);
}
