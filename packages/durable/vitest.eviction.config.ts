import { mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

export default mergeConfig(base, {
	test: { env: { PI_DURABLE_DOCUMENT_RETENTION_MS: "0" } },
});
