import { OrgError } from "../org/plan.mjs";
import { identityFor, registerIdentity } from "./store.mjs";

/** /api/me/identity: a person's own ID registration. Nobody can read or write anyone else's through this. */
export function registerIdentityRoutes(app, { db, requireAuth, requireAccount, secret, isReadOnly = () => false }) {
  const base = [requireAuth, requireAccount];
  const handle = (work) => async (request, response) => {
    try { await work(request, response); }
    catch (error) {
      if (error instanceof OrgError) return response.status(error.status).json({ error: error.message, code: error.code });
      // the message only: the request holds an ID number and must never reach the logs
      console.error("Identity request failed:", error instanceof Error ? error.message : "Unknown error");
      return response.status(500).json({ error: "Your ID could not be saved. Please try again." });
    }
  };

  app.get("/api/me/identity", ...base, handle(async (request, response) => {
    const identity = await identityFor(db, request.appAccount.email);
    response.json({ submitted: Boolean(identity), ...identity, readOnly: isReadOnly(request) });
  }));

  app.post("/api/me/identity", ...base, handle(async (request, response) => {
    const { documentType, countryCode, issuingCountry, idNumber, documentNumber } = request.body || {};
    const identity = await registerIdentity(db, { email: request.appAccount.email, documentType, countryCode, issuingCountry, idNumber, documentNumber, secret });
    response.status(201).json({ submitted: true, ...identity });
  }));
}
