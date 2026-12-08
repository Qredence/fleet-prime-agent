import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const assetsDirectory = resolve(import.meta.dirname, "..", "dist", "client", "assets");
const baselineRouteEntryGzipBytes = 1_058_534;
const acceptedEagerGraphGzipBytes = 409_145;
const maximumEagerGraphGzipBytes = 450 * 1024;
const maximumGrowthFactor = 1.05;
const maximumClientEntryGzipBytes = 160 * 1024;
const sourceDateEpoch = Number(process.env.SOURCE_DATE_EPOCH);
const snapshotTimestamp = Number.isFinite(sourceDateEpoch)
	? new Date(sourceDateEpoch * 1000).toISOString()
	: new Date().toISOString();

if (!existsSync(assetsDirectory)) {
	throw new Error("Bundle contract requires a fresh @qredence/web production build.");
}

const routeEntries = readdirSync(assetsDirectory).filter((file) => /^routes-.*\.js$/.test(file));
if (routeEntries.length !== 1) {
	throw new Error(`Expected one client route entry, found ${routeEntries.length}.`);
}

const eagerFiles = new Set();
const staticImportPattern = /(?:from\s*|import\s*)["']\.\/([^"']+)["']/g;

// The route entry is loaded *by* the client entry, so walking the route entry's
// static imports can reach the client entry's own copy of shared runtime code
// (React DOM, the router core) and count the parent as a child. The client entry
// is measured on its own budget instead, so the eager graph stays comparable
// across builds that repartition shared chunks.
const clientEntry = readdirSync(assetsDirectory)
	.filter((file) => file !== routeEntries[0] && file.endsWith(".js"))
	.find((file) => {
		const source = readFileSync(join(assetsDirectory, file), "utf8");
		const escaped = routeEntries[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return new RegExp(`import\\(\\s*[\`"']\\./${escaped}[\`"']\\s*\\)`).test(source);
	});
if (!clientEntry) {
	throw new Error(`Unable to locate the client entry that loads ${routeEntries[0]}.`);
}

function visit(file) {
	if (file === clientEntry) return;
	if (eagerFiles.has(file)) return;
	eagerFiles.add(file);
	const source = readFileSync(join(assetsDirectory, file), "utf8");
	for (const match of source.matchAll(staticImportPattern)) visit(match[1]);
}
visit(routeEntries[0]);

let eagerGzipBytes = 0;
for (const file of eagerFiles) {
	eagerGzipBytes += gzipSync(readFileSync(join(assetsDirectory, file))).length;
}
const routeEntryGzipBytes = gzipSync(readFileSync(join(assetsDirectory, routeEntries[0]))).length;
const clientEntryGzipBytes = gzipSync(readFileSync(join(assetsDirectory, clientEntry))).length;
const reduction = 1 - routeEntryGzipBytes / baselineRouteEntryGzipBytes;
const violations = [];

if (reduction < 0.3)
	violations.push(`route entry reduction is ${(reduction * 100).toFixed(1)}%; expected at least 30%`);
if (eagerGzipBytes > maximumEagerGraphGzipBytes) {
	violations.push(`eager graph is ${eagerGzipBytes} bytes gzip; limit is ${maximumEagerGraphGzipBytes}`);
}
if (eagerGzipBytes > acceptedEagerGraphGzipBytes * maximumGrowthFactor) {
	violations.push(`eager graph grew more than 5% from ${acceptedEagerGraphGzipBytes} bytes gzip`);
}
if (clientEntryGzipBytes > maximumClientEntryGzipBytes) {
	violations.push(`client entry is ${clientEntryGzipBytes} bytes gzip; limit is ${maximumClientEntryGzipBytes}`);
}

const forbiddenEagerChunks = [
	/openui-renderer/i,
	/settings-dialog/i,
	/markdown-code/i,
	/artifacts-panel/i,
	/resources-panel/i,
	/session-insights-panel/i,
	/workspace-panel/i,
];
for (const file of eagerFiles) {
	if (forbiddenEagerChunks.some((pattern) => pattern.test(basename(file)))) {
		violations.push(`${file} must not be in the welcome route eager graph`);
	}
	const source = readFileSync(join(assetsDirectory, file), "utf8");
	if (/\brecharts\b|createHighlighter|from\s*["']shiki["']|streamdown|lottie-react|\bcmdk\b/.test(source)) {
		violations.push(`${file} eagerly contains Recharts, Shiki, Streamdown, Lottie, or cmdk implementation code`);
	}
}

if (violations.length > 0) {
	console.error("Bundle contract failed:");
	for (const violation of violations) console.error(`  - ${violation}`);
	process.exitCode = 1;
} else {
	console.log(
		`Bundle contract passed (${eagerFiles.size} eager files, ${eagerGzipBytes} bytes gzip, ${clientEntry} ${clientEntryGzipBytes} bytes gzip, ${(reduction * 100).toFixed(1)}% route-entry reduction).`,
	);
}

// Machine-readable snapshot for CI artifact storage (bundle-over-time
// tracking with no new service). Written on pass AND fail.
writeFileSync(
	resolve(assetsDirectory, "..", "bundle-budget.json"),
	JSON.stringify(
		{
			timestamp: snapshotTimestamp,
			routeEntry: routeEntries[0],
			routeEntryGzipBytes,
			routeEntryReduction: reduction,
			clientEntry,
			clientEntryGzipBytes,
			eagerFiles: eagerFiles.size,
			eagerGzipBytes,
			passed: violations.length === 0,
			violations,
		},
		null,
		2,
	) + "\n",
);
