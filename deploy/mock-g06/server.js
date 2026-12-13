const https = require("node:https");
const fs = require("node:fs");
const crypto = require("node:crypto");

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = publicKey.export({ format: "jwk" });

// Base de datos simulada de tesis activas en Seminario (G06) para el ciclo 2026-02
const TESIS_POR_DOCENTE = {
  DOC001: 2, // 4 horas descontadas
  DOC002: 1, // 2 horas descontadas
  DOC003: 3, // 6 horas descontadas (deja solo 8h disponibles de las 14h RN-08)
};

function firmarJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "campus-identidad-mock" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${header}.${body}`), privateKey).toString("base64url");
  return `${header}.${body}.${sig}`;
}

function verificarJwt(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const parts = authHeader.slice(7).split(".");
  if (parts.length !== 3) return null;
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], "base64url"));
  if (!ok) return null;
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (claims.exp <= Math.floor(Date.now() / 1000)) return null;
  return claims;
}

const options = { cert: fs.readFileSync("/certs/mock-g06.crt"), key: fs.readFileSync("/certs/mock-g06.key") };

https.createServer(options, (req, res) => {
  const url = new URL(req.url, `https://${req.headers.host}`);
  res.setHeader("Content-Type", "application/json");

  // 1. Endpoint OIDC Token M2M (simula Campus 10.77.1.10:8444/oidc/token)
  if (req.method === "POST" && url.pathname === "/oidc/token") {
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Basic ")) {
      res.writeHead(401);
      return res.end(JSON.stringify({ error: "invalid_client" }));
    }
    const now = Math.floor(Date.now() / 1000);
    const token = firmarJwt({
      iss: "https://mock-g06:8443",
      aud: "proceso-grado-api",
      client_id: "grupo-08-proceso-grado",
      scope: "proceso-grado:read",
      iat: now,
      exp: now + 300,
      jti: crypto.randomUUID(),
    });
    res.writeHead(200);
    return res.end(JSON.stringify({ access_token: token, token_type: "Bearer", expires_in: 300 }));
  }

  // 2. Endpoint permitido: GET /api/v1/docentes/:id/tesis
  const matchTesis = url.pathname.match(/^\/api\/v1\/docentes\/([^/]+)\/tesis$/);
  if (req.method === "GET" && matchTesis) {
    const claims = verificarJwt(req.headers.authorization);
    if (!claims || claims.scope !== "proceso-grado:read") {
      res.writeHead(401);
      return res.end(JSON.stringify({ error_code: "ERR_TOKEN_INVALIDO", mensaje: "Token M2M inválido" }));
    }
    const docenteId = decodeURIComponent(matchTesis[1]);
    const cicloId = url.searchParams.get("ciclo_id") || "2026-02";
    const activas = TESIS_POR_DOCENTE[docenteId] ?? 1; // Por defecto 1 tesis activa (2h) para cualquier docente evaluado
    const tesis = Array.from({ length: activas }, (_, i) => ({
      codigo: `TG-${cicloId}-${docenteId}-0${i + 1}`,
      titulo: `Trabajo de Graduación #${i + 1} (${docenteId})`,
      estado: "EN_DESARROLLO",
      horas_semanales: 2,
    }));
    res.writeHead(200);
    return res.end(JSON.stringify({ docente_id: docenteId, ciclo_id: cicloId, tesis_activas: activas, tesis }));
  }

  // 3. Endpoint denegado por mínimo privilegio: GET /api/v1/procesos-grado/estudiantes/:carnet
  if (req.method === "GET" && url.pathname.startsWith("/api/v1/procesos-grado/estudiantes/")) {
    res.writeHead(403);
    return res.end(JSON.stringify({ error_code: "ERR_FORBIDDEN_SCOPE", mensaje: "Cliente M2M sin permiso para expedientes estudiantiles" }));
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: "Not Found" }));
}).listen(8443, "0.0.0.0", () => {
  console.log("Mock OIDC + API Proceso de Grado G06 escuchando en https://0.0.0.0:8443");
});