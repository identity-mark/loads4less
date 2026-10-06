// Thin fetch wrapper for the office API (infra/terraform/api_gateway.tf).
// Every call attaches the caller's Cognito ID token — the API Gateway JWT
// authorizer rejects anything else before the Lambda even runs, so there's
// no separate "is this route protected" bookkeeping needed here.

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
  listClients: (idToken) => request("/clients", { idToken }),
  createClient: (idToken, body) => request("/clients", { method: "POST", body, idToken }),
  getClient: (idToken, clientId) => request(`/clients/${clientId}`, { idToken }),
  deleteClient: (idToken, clientId) => request(`/clients/${clientId}`, { method: "DELETE", idToken }),
  createJob: (idToken, clientId, body) =>
    request(`/clients/${clientId}/jobs`, { method: "POST", body, idToken }),
  listInteractions: (idToken, clientId) => request(`/clients/${clientId}/interactions`, { idToken }),
  addInteraction: (idToken, clientId, body) =>
    request(`/clients/${clientId}/interactions`, { method: "POST", body, idToken }),
  sendClientEmail: (idToken, clientId, body) =>
    request(`/clients/${clientId}/email/send`, { method: "POST", body, idToken }),
  getJob: (idToken, jobId) => request(`/jobs/${jobId}`, { idToken }),
  updateJob: (idToken, jobId, body) => request(`/jobs/${jobId}`, { method: "PATCH", body, idToken }),
  addJobEvent: (idToken, jobId, body) =>
    request(`/jobs/${jobId}/events`, { method: "POST", body, idToken }),
  addInventoryItem: (idToken, jobId, body) =>
    request(`/jobs/${jobId}/inventory`, { method: "POST", body, idToken }),
  updateInventoryItem: (idToken, jobId, itemId, body) =>
    request(`/jobs/${jobId}/inventory/${itemId}`, { method: "PATCH", body, idToken }),
  deleteInventoryItem: (idToken, jobId, itemId) =>
    request(`/jobs/${jobId}/inventory/${itemId}`, { method: "DELETE", idToken }),
  addQuoteHistory: (idToken, jobId, body) =>
    request(`/jobs/${jobId}/quote-history`, { method: "POST", body, idToken }),
  analyzeSurveyPhoto: (idToken, jobId, body) =>
    request(`/jobs/${jobId}/survey-photos/analyze`, { method: "POST", body, idToken }),
  addJobPhotos: (idToken, jobId, body) =>
    request(`/jobs/${jobId}/photos`, { method: "POST", body, idToken }),
  createPortalInvite: (idToken, jobId) =>
    request(`/jobs/${jobId}/portal-invite`, { method: "POST", idToken }),
  sendPortalInviteNotify: (idToken, jobId, body) =>
    request(`/jobs/${jobId}/portal-invite/notify`, { method: "POST", body, idToken }),

  listUsers: (idToken) => request("/users", { idToken }),
  createUser: (idToken, body) => request("/users", { method: "POST", body, idToken }),
  updateUser: (idToken, username, body) =>
    request(`/users/${encodeURIComponent(username)}`, { method: "PATCH", body, idToken }),
  deleteUser: (idToken, username) =>
    request(`/users/${encodeURIComponent(username)}`, { method: "DELETE", idToken }),

  listLeads: (idToken) => request("/leads", { idToken }),
  updateLead: (idToken, leadId, body) =>
    request(`/leads/${encodeURIComponent(leadId)}`, { method: "PATCH", body, idToken }),
  convertLead: (idToken, leadId) =>
    request(`/leads/${encodeURIComponent(leadId)}/convert`, { method: "POST", idToken }),
  deleteLead: (idToken, leadId) =>
    request(`/leads/${encodeURIComponent(leadId)}`, { method: "DELETE", idToken }),
};
