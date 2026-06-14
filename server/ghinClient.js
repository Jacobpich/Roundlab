import crypto from "node:crypto";

const GHIN_BASE_URL = process.env.GHIN_BASE_URL || "https://api2.ghin.com";
const DEFAULT_SOURCE = "GHINcom";
const GHIN_PUBLIC_KEY = `-----BEGIN RSA PUBLIC KEY-----
MIICCgKCAgEA4bj0vrhe3nejC07r9jYt9ieLM1QoqnmgkRcKOJAkCve/PWK/8+SX
uQumFYAnSvuBhicYwyARGJY8NzIHSMVQU3eOn6HpnVY6f2uWaMnH3OwEYHSV6fXt
2e/vy4eY/Lf8qhaQ0Jlnntluycvk4UtNdpf/3zM1hv3G0mt0ckVnzjqpUmSZ7SEn
Tec6lVBnLnQ9NWH2iswaCB5Szr4E6tRu+dN7U2juixaHYC9STLBUTd3VhCbBZrtT
v+w/ZOo+NZ4mGAf7RMAUNiO0dVQyGLU/MyzUAwOXQQUMp7iqTYoEP6laFojapNkP
P6sETHRWwJStr/O5tEPZGrnzqttjK3ImyHKnXXVoPtB3GthxLJ4m+hglGxw5WeaK
WhGX1AR0nVDTBppRqv5+hbfzSIDmlfFkt23nj4fZ5A75uZ/O+Ivs8xMoIoqws1jT
eDQ8xDSgqyb3D6R/DH6P7yodYF/xwhGPBbenFxyBGPPvXjNODwHMNFMcbrvsj2YS
9Rcf/OrkDCLxWnXevMU+sS3wY8cH6q7u4HIKCyOgaE+Fm++CaSuHp5OfjQnoaLJt
YV+1IB3l2XE6T8BEQL19Ov9JCeuvfvpamvV/MUOuIKexIBGqiYpc6kLWTpd25Kmj
YsplwBjsy1Vogbc3S4G8H8Ixd1ap0vxTqYNmTLLGHlL7d64xbKUU1YsCAwEAAQ==
-----END RSA PUBLIC KEY-----`;

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function queryString(params = {}) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
}

function scoreRowCount(payload) {
  if (Array.isArray(payload)) return payload.length;
  return [
    payload?.scores,
    payload?.golfer_scores,
    payload?.data?.scores,
    payload?.data?.golfer_scores,
    payload?.recent_scores?.scores,
    payload?.revision_scores?.scores,
    payload?.["9_hole_score"]?.scores,
    payload?.data?.recent_scores?.scores,
    payload?.data?.revision_scores?.scores,
    payload?.data?.["9_hole_score"]?.scores,
  ]
    .filter(Array.isArray)
    .reduce((sum, rows) => sum + rows.length, 0);
}

function withRoundLabEndpoint(data, endpoint) {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return { ...data, __roundlab_endpoint: endpoint };
  }
  return { scores: Array.isArray(data) ? data : [], __roundlab_endpoint: endpoint };
}

async function requestJson(path, options = {}) {
  const url = path.startsWith("http") ? path : `${GHIN_BASE_URL}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok) {
    const message = extractErrorMessage(data) || `GHIN request failed with HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

function extractErrorMessage(data) {
  if (!data) return "";
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return data.map(extractErrorMessage).filter(Boolean).join(", ");
  if (typeof data.errors === "string") return data.errors;
  if (Array.isArray(data.errors)) return data.errors.map(extractErrorMessage).filter(Boolean).join(", ");
  if (data.errors && typeof data.errors === "object") {
    return Object.values(data.errors).map(extractErrorMessage).filter(Boolean).join(", ");
  }
  if (typeof data.top_line === "string") {
    return [data.top_line, data.body_line1, data.body_line2].filter(Boolean).join(" - ");
  }
  if (typeof data.error === "string") return data.error;
  if (typeof data.message === "string") return data.message;
  return "";
}

export function createGhinLoginToken(now = new Date()) {
  const payload = JSON.stringify({
    source: DEFAULT_SOURCE,
    datetime: now.toISOString(),
  });
  return crypto
    .publicEncrypt(
      {
        key: GHIN_PUBLIC_KEY,
        padding: crypto.constants.RSA_PKCS1_PADDING,
      },
      Buffer.from(payload),
    )
    .toString("base64");
}

export function extractLoginToken(data = {}) {
  return (
    data.golfer_user_token ||
    data.golferUserToken ||
    data.golfer_user?.golfer_user_token ||
    data.golfer_user?.golferUserToken ||
    data.golfer_user?.token ||
    data.token ||
    data.access_token ||
    data.auth_token ||
    null
  );
}

export function extractPrimaryGolfer(data = {}) {
  return (
    data.golfer_user?.golfers?.[0] ||
    data.golfers?.[0] ||
    data.golfer ||
    data.golfer_user?.golfer ||
    data.user?.golfer ||
    data.golfer_user ||
    {}
  );
}

export async function loginToGhin({ emailOrGhin, password, remember = false }) {
  const payload = {
    user: {
      password,
      email_or_ghin: emailOrGhin,
      remember_me: Boolean(remember),
    },
    token: createGhinLoginToken(),
    source: DEFAULT_SOURCE,
  };

  const data = await requestJson("/api/v1/golfer_login.json", {
    method: "POST",
    body: JSON.stringify(payload),
  });

  const token = extractLoginToken(data);
  const golfer = extractPrimaryGolfer(data);

  if (!token) {
    const error = new Error("GHIN login succeeded but did not return a bearer token.");
    error.status = 502;
    error.data = data;
    throw error;
  }

  return { token, golfer, raw: data };
}

export async function fetchGolferScores({ token, ghinNumber, extraParams = {} }) {
  const params = queryString({
    golfer_id: ghinNumber,
    ...extraParams,
    source: DEFAULT_SOURCE,
  });
  const suffix = params ? `?${params}` : "";
  return requestJson(`/api/v1/scores.json${suffix}`, {
    method: "GET",
    headers: authHeaders(token),
  });
}

export async function fetchGolferScoresWithStats({ token, ghinNumber, extraParams = {} }) {
  const golferPath = `/api/v1/golfers/${encodeURIComponent(ghinNumber)}/scores.json`;
  const candidates = [
    {
      path: golferPath,
      params: {
        only_with_stats: true,
        ...extraParams,
        source: DEFAULT_SOURCE,
      },
    },
    {
      path: golferPath,
      params: {
        only_with_stats: true,
        offset: 0,
        limit: 200,
        ...extraParams,
        source: DEFAULT_SOURCE,
      },
    },
    {
      path: "/api/v1/scores.json",
      params: {
        golfer_id: ghinNumber,
        only_with_stats: true,
        offset: 0,
        limit: 200,
        ...extraParams,
        source: DEFAULT_SOURCE,
      },
    },
  ];

  let lastEmpty = null;
  let lastError = null;

  for (const candidate of candidates) {
    const params = queryString(candidate.params);
    const endpoint = `${candidate.path}?${params}`;
    try {
      const data = await requestJson(endpoint, {
        method: "GET",
        headers: authHeaders(token),
      });
      const tagged = withRoundLabEndpoint(data, endpoint);
      if (scoreRowCount(tagged) > 0) return tagged;
      lastEmpty = tagged;
    } catch (error) {
      lastError = error;
    }
  }

  if (lastEmpty) return lastEmpty;
  throw lastError || new Error("GHIN stats score request failed.");
}

export async function fetchCourseDetails({ token, courseId }) {
  const params = queryString({ source: DEFAULT_SOURCE });
  return requestJson(`/api/v1/courses/${encodeURIComponent(courseId)}.json?${params}`, {
    method: "GET",
    headers: authHeaders(token),
  });
}

export async function fetchHandicapHistory({ token, ghinNumber }) {
  const now = new Date();
  const begin = new Date(now);
  begin.setFullYear(now.getFullYear() - 1);
  const params = queryString({
    revCount: 0,
    date_begin: begin.toISOString().slice(0, 10),
    date_end: now.toISOString().slice(0, 10),
    source: DEFAULT_SOURCE,
  });

  return requestJson(`/api/v1/golfers/${encodeURIComponent(ghinNumber)}/handicap_history.json?${params}`, {
    method: "GET",
    headers: authHeaders(token),
  });
}

export async function fetchGolferStatistics({ token, ghinNumber, filter = "last20" }) {
  const params = queryString({
    filter,
    source: DEFAULT_SOURCE,
  });

  return requestJson(`/api/v1/golfers/${encodeURIComponent(ghinNumber)}/statistics.json?${params}`, {
    method: "GET",
    headers: authHeaders(token),
  });
}

export function inferGhinNumber(golfer = {}) {
  return (
    golfer.ghin ||
    golfer.ghin_number ||
    golfer.ghinNumber ||
    golfer.id ||
    golfer.golfer_id ||
    golfer.golferId ||
    null
  );
}
