const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

const TOKEN_KEY = "bunkmaster_token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

/**
 * Custom error class so callers can distinguish API errors (with a message
 * from the server) from network failures.
 */
export class ApiError extends Error {
  constructor(message, status, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

/**
 * Core request helper. Automatically attaches the JWT (if present) and
 * parses JSON responses. Throws ApiError on non-2xx responses.
 *
 * @param {string} path - path relative to API_URL, e.g. "/auth/login"
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {object} [options.body] - will be JSON.stringify'd
 * @param {boolean} [options.auth] - whether to attach Authorization header (default true)
 */
export async function apiRequest(path, { method = "GET", body, auth = true } = {}) {
  const isForm = body instanceof FormData;
  const headers = isForm || body === undefined ? {} : { "Content-Type": "application/json" };

  if (auth) {
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new ApiError(
      "Can't reach the server. Check your connection and try again.",
      0,
      err
    );
  }

  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok) {
    if (response.status === 401 && auth) window.dispatchEvent(new Event("bunkmaster:signed-out"));
    const message = data?.error || `Request failed with status ${response.status}`;
    throw new ApiError(message, response.status, data?.details);
  }

  return data;
}

/** Upload a form with progress, which fetch can't report. onProgress gets 0-100. */
export function uploadForm(path, form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}${path}`);
    xhr.setRequestHeader("Authorization", `Bearer ${getToken()}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.timeout = 5 * 60 * 1000;
    xhr.ontimeout = () => reject(new ApiError("This took over 5 minutes. Try a smaller file or a faster connection.", 0));
    xhr.onerror = () => reject(new ApiError("The connection dropped during the upload. Check your internet and try again.", 0));
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
      if (xhr.status === 401) window.dispatchEvent(new Event("bunkmaster:signed-out"));
      return reject(new ApiError(data?.error || `The server refused the file (error ${xhr.status}). Try again in a minute.`, xhr.status));
    };
    xhr.send(form);
  });
}

/** Download a protected file and hand it to the browser */
export async function downloadFile(path, fileName) {
  const response = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!response.ok) throw new ApiError("That file couldn't be downloaded. Try again.", response.status);
  const url = URL.createObjectURL(await response.blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export const api = {
  get: (path) => apiRequest(path, { method: "GET" }),
  post: (path, body) => apiRequest(path, { method: "POST", body }),
  patch: (path, body) => apiRequest(path, { method: "PATCH", body }),
  put: (path, body) => apiRequest(path, { method: "PUT", body }),
  delete: (path) => apiRequest(path, { method: "DELETE" }),
};
