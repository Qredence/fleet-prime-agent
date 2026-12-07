import { Link, type ErrorComponentProps } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

function WorkspaceSurface({ children, label }: { children: React.ReactNode; label: string }) {
	return (
		<main
			aria-busy="true"
			aria-label={label}
			className="flex min-h-svh items-center justify-center bg-background p-6"
		>
			{children}
		</main>
	);
}

/** Shown while a workspace route loader resolves or redirects. */
export function WorkspacePending({ label = "Loading workspace…" }: { label?: string }) {
	return (
		<WorkspaceSurface label={label}>
			<p className="text-sm text-muted-foreground">{label}</p>
		</WorkspaceSurface>
	);
}

/** Project ids are opaque; a stale link can name a project that no longer exists. */
export function WorkspaceProjectNotFound() {
	return (
		<main className="flex min-h-svh items-center justify-center bg-background p-6">
			<Card className="w-full max-w-md">
				<CardHeader>
					<CardTitle>Project not found</CardTitle>
					<CardDescription>This project is unavailable or was removed.</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-3">
					<p className="text-sm text-muted-foreground">Return home to open one of your projects.</p>
					<Button render={<Link to="/" />} variant="outline" size="compact" className="w-fit">
						Back to workspace
					</Button>
				</CardContent>
			</Card>
		</main>
	);
}

/** Route-level failure surface with a retry that re-runs the loader. */
export function WorkspaceRouteError({ error, reset }: ErrorComponentProps) {
	const description = error instanceof Error ? error.message : String(error);
	return (
		<main className="flex min-h-svh items-center justify-center bg-background p-6">
			<Card className="w-full max-w-md">
				<CardHeader>
					<CardTitle>Workspace failed to load</CardTitle>
					<CardDescription>{description}</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-3">
					<p className="text-sm text-muted-foreground">Check that the Fleet server is running, then try again.</p>
					{reset ? (
						<Button type="button" variant="outline" size="compact" onClick={reset} className="w-fit">
							Try again
						</Button>
					) : null}
				</CardContent>
			</Card>
		</main>
	);
}
