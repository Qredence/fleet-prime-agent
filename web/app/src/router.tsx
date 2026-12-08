import "@tanstack/react-start";

import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { initOpenUIObservability } from "@/lib/openui-observability";
import { getQueryClient } from "@/lib/query-client";
import { routeTree } from "./routeTree.gen";

// Route modules are imported above, but no OpenUI response has rendered yet.
initOpenUIObservability();

export function getRouter() {
	const router = createTanStackRouter({
		routeTree,
		context: { queryClient: getQueryClient() },

		scrollRestoration: true,
		defaultPreload: "intent",
		defaultPreloadStaleTime: 0,
	});

	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
