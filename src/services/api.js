export async function apiGet(path) {
  const response = await fetch(path, { credentials: "include" });
  return parseResponse(response);
}

export async function apiPost(path, body = {}) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return parseResponse(response);
}

async function parseResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed: HTTP ${response.status}`);
    error.data = data;
    throw error;
  }
  return data;
}
