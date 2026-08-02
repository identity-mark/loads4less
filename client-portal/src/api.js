// Thin fetch wrapper for the client-portal-scoped routes on the same API
// (infra/terraform/api_gateway.tf, client_portal_routes) — mirrors the
// office app's src/api.js. Ownership of "which client is this" is resolved
// server-side from the caller's ciam token, never sent from here.

const BASE_URL = import.meta.env.VITE_API_BASE_URL;

async function request(path, { method = "GET", body, idToken } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(idToken ? { authorization: idToken } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const raw = await res.text().catch(() => res.statusText);
    const message = (() => {
      try {
        return JSON.parse(raw).error || raw;
      } catch {
        return raw;
      }
    })();
    throw new Error(message);
  }
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  getInvite: (token) => request(`/public/portal/invite/${token}`),
  claim: (idToken, token) => request(`/portal/claim`, { method: "POST", body: { token }, idToken }),
  me: (idToken) => request(`/portal/me`, { idToken }),
  job: (idToken, jobId) => request(`/portal/jobs/${jobId}`, { idToken }),
  removeItem: (idToken, jobId, itemId) =>
    request(`/portal/jobs/${jobId}/inventory/${itemId}`, { method: "DELETE", idToken }),
  accept: (idToken, jobId) => request(`/portal/jobs/${jobId}/accept`, { method: "POST", idToken }),
};
