import { setYurucommuApiTransportResolver } from "@takosjp/yurucommu-api";
import { getApiTransport } from "./plugin-registry.ts";

export * from "./plugin-contract.ts";
export * from "./plugin-registry.ts";
export { isDefaultSelfHostedAuthStrategy } from "./self-hosted-auth.ts";

// The root and plugin subpath share this module. Wire the API resolver once on
// import so later explicit API overrides survive plugin registry changes.
setYurucommuApiTransportResolver(getApiTransport);
