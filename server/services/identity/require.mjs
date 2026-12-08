// Registering a national ID is required, and the server is what requires it: until a person has registered, their
// account can only read who they are and register. Nothing else answers, so they cannot work in Ops, load its data or
// show as online, whatever their browser is running.

export const IDENTITY_OPEN_PATHS = new Set(["/api/me", "/api/me/identity"]);

/** `lookup(email)` resolves to the person's registration, or null. Registration is permanent, so a yes is remembered. */
export function createIdentityRequirement({ lookup }) {
  const registered = new Set();
  return async (request, response, next) => {
    if (IDENTITY_OPEN_PATHS.has(request.path)) return next();
    const email = String(request.appAccount?.email || "").trim().toLowerCase();
    if (registered.has(email)) return next();
    try {
      if (!(await lookup(email))) return response.status(403).json({ error: "Register an identity document to continue.", code: "identity_required" });
    } catch (error) {
      console.error("Identity check failed:", error instanceof Error ? error.message : "Unknown error");
      return response.status(503).json({ error: "Your registration could not be checked. Please try again." });
    }
    registered.add(email);
    return next();
  };
}
