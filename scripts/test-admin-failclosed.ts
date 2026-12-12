/**
 * Batería de verificación del fail-closed del panel admin (12-dic 2026).
 *
 * Verifica en 4 entornos que las credenciales de respaldo públicas SOLO
 * existen en desarrollo y que en producción sin variables el login queda
 * inhabilitado (sin romper ipHashOf, que usan las rutas públicas).
 *
 * Ejecutar: bun scripts/test-admin-failclosed.ts
 */
import { execFileSync } from "child_process";

interface Outcome {
  name: string;
  value: string;
}

function runScenario(name: string, env: Record<string, string>, code: string): Outcome["value"] {
  const stdout = execFileSync("bun", ["-e", code], {
    env: { ...process.env, ...env },
    encoding: "utf8",
    cwd: process.cwd(),
  });
  return stdout.trim();
}

const CODE = `
const { pinIsValid, isAdminRequest, adminToken, ipHashOf } = await import("./src/lib/admin-auth.ts");
const fakeReq: any = { cookies: { get: () => undefined }, headers: { get: () => "203.0.113.7" } };
const results = [
  "pinCorrecto=" + pinIsValid(process.env.__TEST_PIN),
  "pinIncorrecto=" + pinIsValid("no-es-el-pin"),
  "pinVacio=" + pinIsValid(""),
  "pinNoString=" + pinIsValid(42),
  "sesionSinCookie=" + isAdminRequest(fakeReq),
];
try {
  const t = adminToken();
  results.push("adminToken=OK");
} catch (e: any) {
  results.push("adminToken=THROW");
}
try {
  const h = ipHashOf(fakeReq);
  results.push("ipHash=" + (typeof h === "string" && h.length === 32 ? "OK" : "MAL"));
} catch (e: any) {
  results.push("ipHash=THROW");
}
console.log(results.join(" "));
`;

const scenarios: { name: string; env: Record<string, string>; testPin: string; expect: Record<string, string> }[] = [
  {
    name: "PRODUCCIÓN SIN credenciales (debe fallar CERRADO)",
    env: { NODE_ENV: "production", ADMIN_PIN: "", ADMIN_SECRET: "", ADMIN_DEMO_PIN: "" },
    testPin: "rutaviva2025",
    expect: {
      pinCorrecto: "false",
      pinIncorrecto: "false",
      pinVacio: "false",
      pinNoString: "false",
      sesionSinCookie: "false",
      adminToken: "THROW",
      ipHash: "OK",
    },
  },
  {
    name: "PRODUCCIÓN CON credenciales (comportamiento normal intacto)",
    env: { NODE_ENV: "production", ADMIN_PIN: "MiPinSeguro2026", ADMIN_SECRET: "un-secreto-largo", ADMIN_DEMO_PIN: "" },
    testPin: "MiPinSeguro2026",
    expect: {
      pinCorrecto: "true",
      pinIncorrecto: "false",
      pinVacio: "false",
      pinNoString: "false",
      sesionSinCookie: "false",
      adminToken: "OK",
      ipHash: "OK",
    },
  },
  {
    name: "PRODUCCIÓN SOLO con PIN demo (también bloqueado: exige PIN real)",
    env: { NODE_ENV: "production", ADMIN_PIN: "", ADMIN_SECRET: "un-secreto-largo", ADMIN_DEMO_PIN: "pin-revisor" },
    testPin: "pin-revisor",
    expect: {
      pinCorrecto: "false",
      pinIncorrecto: "false",
      sesionSinCookie: "false",
      adminToken: "OK",
      ipHash: "OK",
    },
  },
  {
    name: "DESARROLLO sin variables (defaults de desarrollo intactos)",
    env: { NODE_ENV: "development", ADMIN_PIN: "", ADMIN_SECRET: "" },
    testPin: "rutaviva2025",
    expect: {
      pinCorrecto: "true",
      pinIncorrecto: "false",
      sesionSinCookie: "false",
      adminToken: "OK",
      ipHash: "OK",
    },
  },
];

let pass = 0;
let fail = 0;
for (const s of scenarios) {
  const env = { ...s.env, __TEST_PIN: s.testPin };
  const out = runScenario(s.name, env, CODE);
  const got: Record<string, string> = {};
  for (const pair of out.split(" ")) {
    const [k, v] = pair.split("=");
    got[k] = v;
  }
  const problems: string[] = [];
  for (const [k, expected] of Object.entries(s.expect)) {
    if (got[k] !== expected) problems.push(`${k}: esperado=${expected} obtenido=${got[k]}`);
  }
  if (problems.length === 0) {
    pass++;
    console.log(`✓ ${s.name}`);
  } else {
    fail++;
    console.log(`✗ ${s.name}\n    ${problems.join("; ")}`);
  }
}
console.log(`\nResultado: ${pass}/${scenarios.length} escenarios OK${fail > 0 ? ` — ${fail} FALLOS` : ""}`);
process.exit(fail > 0 ? 1 : 0);
