const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Content-Type": "application/json",
};

class ApiError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function json(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: { ...CORS, ...extraHeaders },
    body: JSON.stringify(body),
  };
}

function parseBody(event) {
  if (!event.body) return {};
  try {
    const parsed = JSON.parse(event.body);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    throw new ApiError(400, "Invalid JSON request body.");
  }
}

function getRoute(event) {
  const p = (event.rawUrl ? new URL(event.rawUrl).pathname : event.path) || "";
  const m = p.match(/\/(?:api|\.netlify\/functions\/api)(\/.*)$/);
  return m ? m[1] : p;
}

function withHandler(fn) {
  return async (event) => {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
    try {
      return await fn(event);
    } catch (err) {
      if (err instanceof ApiError) return json(err.statusCode, { ok: false, error: err.message });
      console.error("API error:", err);
      return json(500, { ok: false, error: "Server error. Please try again." });
    }
  };
}

module.exports = { CORS, ApiError, json, parseBody, getRoute, withHandler };
