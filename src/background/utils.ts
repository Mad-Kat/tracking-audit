import { SKIP_TYPES } from "./constants";

export const shouldSkipType = (type: string): boolean => SKIP_TYPES.has(type);

// Approximate eTLD+1 from hostname (last two labels).
export const registrableDomain = (hostname: string): string => {
  const parts = hostname.split(".");
  return parts.length <= 2 ? hostname : parts.slice(-2).join(".");
};

export const isSameSite = (a: string, b: string): boolean =>
  !!a && !!b && registrableDomain(a) === registrableDomain(b);

export const parseQueryParams = (url: string): Record<string, string | string[]> => {
  try {
    const params: Record<string, string | string[]> = {};
    for (const [k, v] of new URL(url).searchParams) {
      const existing = params[k];
      if (existing === undefined) params[k] = v;
      else if (Array.isArray(existing)) existing.push(v);
      else params[k] = [existing, v];
    }
    return params;
  } catch {
    return {};
  }
};

const uint8ToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
};

interface BodyInfo {
  body: string | null;
  bodyDecoded: unknown;
  bodyB64: string | null;
  bodySize: number;
  bodyType?: string;
  isCompressed?: boolean;
}

export const decodeRequestBody = (
  requestBody:
    | chrome.webRequest.UploadData[]
    | undefined
    | { formData?: Record<string, string[]>; raw?: { bytes?: ArrayBuffer }[] },
): BodyInfo => {
  if (!requestBody) return { body: null, bodyDecoded: null, bodyB64: null, bodySize: 0 };

  if ("formData" in requestBody && requestBody.formData) {
    return {
      body: null,
      bodyDecoded: requestBody.formData,
      bodyB64: null,
      bodySize: JSON.stringify(requestBody.formData).length,
      bodyType: "formData",
    };
  }

  const raw = "raw" in requestBody ? requestBody.raw : undefined;
  if (!raw?.length) return { body: null, bodyDecoded: null, bodyB64: null, bodySize: 0 };

  const parts = raw.flatMap((p) => (p.bytes ? [new Uint8Array(p.bytes)] : []));
  if (!parts.length) return { body: null, bodyDecoded: null, bodyB64: null, bodySize: 0 };

  const totalSize = parts.reduce((n, p) => n + p.length, 0);
  const merged = new Uint8Array(totalSize);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }

  const b64 = uint8ToBase64(merged);
  const isCompressed = merged.length >= 2 && merged[0] === 0x1f && merged[1] === 0x8b;

  if (isCompressed) {
    return {
      body: null,
      bodyDecoded: null,
      bodyB64: b64,
      bodySize: totalSize,
      bodyType: "gzip",
      isCompressed: true,
    };
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(merged);
    try {
      const bodyDecoded = JSON.parse(text);
      return { body: text, bodyDecoded, bodyB64: b64, bodySize: totalSize, bodyType: "json" };
    } catch {
      return { body: text, bodyDecoded: null, bodyB64: b64, bodySize: totalSize, bodyType: "text" };
    }
  } catch {
    return { body: null, bodyDecoded: null, bodyB64: b64, bodySize: totalSize, bodyType: "binary" };
  }
};

// URL-encoded form bodies are only decoded when the Content-Type header
// confirms it — no guessing from body shape.
export const parseFormUrlencoded = (text: string): Record<string, string> => {
  const params: Record<string, string> = {};
  for (const pair of text.split("&")) {
    if (!pair) continue;
    const [k, ...v] = pair.split("=");
    try {
      params[decodeURIComponent(k ?? "")] = decodeURIComponent(v.join("="));
    } catch {
      params[k ?? ""] = v.join("=");
    }
  }
  return params;
};

export const parseSetCookieHeader = (raw: string) => {
  const [nv, ...rest] = raw.split(";");
  if (!nv) return null;
  const eq = nv.indexOf("=");
  const name = eq === -1 ? nv.trim() : nv.slice(0, eq).trim();
  const value = eq === -1 ? "" : nv.slice(eq + 1).trim();
  const attrs: Record<string, unknown> = {};
  for (const p of rest) {
    const [k, ...v] = p.trim().split("=");
    if (k) attrs[k.toLowerCase()] = v.length ? v.join("=") : true;
  }
  return {
    name,
    value_length: value.length,
    domain: attrs["domain"] ?? null,
    path: attrs["path"] ?? "/",
    expires: attrs["expires"] ?? attrs["max-age"] ?? "(session)",
    max_age: attrs["max-age"] ?? null,
    secure: !!attrs["secure"],
    httponly: !!attrs["httponly"],
    samesite: attrs["samesite"] ?? "(unset)",
    partitioned: !!attrs["partitioned"],
  };
};
