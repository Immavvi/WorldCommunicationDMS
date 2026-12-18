import { announceSessionExpired, describeWrite, notifyError, notifySuccess } from "./notify";

export const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}

/** Append which field failed to a generic "Request validation failed." message. */
function withValidationDetail(error?: { code?: string; message?: string; details?: unknown }) {
  if (!error?.message || error.code !== "validation_error" || !Array.isArray(error.details)) return error?.message;
  const first = error.details[0] as { loc?: unknown[]; msg?: string } | undefined;
  if (!first?.msg) return error.message;
  const field = (first.loc ?? []).filter((part) => part !== "body").join(" → ");
  return `${error.message} ${field ? `${field}: ` : ""}${first.msg}`;
}

export type Role = { name: "SUPER-ADMIN" | "ADMIN" };

export type User = {
  id: string;
  email: string;
  display_name?: string | null;
  is_active: boolean;
  must_change_password?: boolean;
  last_login_at?: string | null;
  created_at?: string;
  roles: Role[];
};

export type HealthStatus = { status: string; service: string };

type RequestOptions = RequestInit & { token?: string };

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { token, headers, ...requestOptions } = options;
  const requestHeaders = new Headers(headers);
  if (!(requestOptions.body instanceof FormData) && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }
  if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
  const method = (requestOptions.method ?? "GET").toUpperCase();
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, { ...requestOptions, headers: requestHeaders });
  } catch (networkError) {
    notifyError("Cannot reach the server. Check your connection and try again.");
    throw networkError;
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as
      | { error?: { code?: string; message?: string; details?: unknown } }
      | undefined;
    const message = withValidationDetail(body?.error) ?? "The request could not be completed.";
    if (response.status === 401 && !path.startsWith("/auth/login")) {
      announceSessionExpired();
    } else if (method !== "GET") {
      notifyError(message); // a refused save or action must never fail silently
    } else if (response.status >= 500) {
      notifyError("The server had a problem loading this page. Please try again.");
    }
    throw new ApiError(message, response.status, body?.error?.code);
  }
  const data = response.status === 204 ? undefined : await response.json();
  const message = describeWrite(method, path, data);
  if (message) notifySuccess(message);
  return data as T;
}

export function getHealthStatus(): Promise<HealthStatus> {
  return apiRequest<HealthStatus>("/health");
}
