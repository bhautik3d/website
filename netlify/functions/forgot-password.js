const { json, withHandler } = require("../lib/http");
const { handleForgot } = require("../lib/reset");

exports.handler = withHandler(async (event) => {
  if (event.httpMethod !== "POST") return json(405, { ok: false, error: "Method not allowed" });
  const result = await handleForgot(event);
  return json(200, result);
});
