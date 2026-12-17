import { parse } from "@babel/parser";

export const relativeUiImportPattern = /(?:\bfrom\s+|\bimport\s+(?=["'])|\bimport\s*\(\s*)["'](?:\.\.\/)+ui(?:\/|["'])/;

export const nativeControlPattern = /<(?:button|input|select|textarea|dialog|m\.button)\b/;

const STATIC_CSS_PROPERTIES = new Set([
	"gridArea",
	"gridTemplateAreas",
	"backgroundColor",
	"background",
	"color",
	"fontSize",
	"fontWeight",
	"lineHeight",
	"letterSpacing",
	"transform",
	"transformOrigin",
	"contentVisibility",
	"pointerEvents",
	"position",
	"display",
	"gap",
	"rowGap",
	"columnGap",
	"overflow",
	"overflowX",
	"overflowY",
	"opacity",
	"zIndex",
	"cursor",
	"width",
	"height",
	"minWidth",
	"maxWidth",
	"minHeight",
	"maxHeight",
	"left",
	"right",
	"top",
	"bottom",
	"inset",
]);

const STATIC_CSS_PREFIX_PATTERN = /^(?:margin|padding|border)/;

/** A syntax node. TypeScript 7 no longer exports `createSourceFile`, so this walk uses Babel. */
type SyntaxNode = {
	type: string;
	start?: number | null;
	end?: number | null;
	loc?: { start: { line: number } } | null;
	[key: string]: unknown;
};

type ExpressionNode = SyntaxNode & {
	expression?: SyntaxNode;
	argument?: SyntaxNode;
	operator?: string;
	value?: string | number | boolean;
	expressions?: readonly SyntaxNode[];
	name?: string;
	extra?: { raw?: string };
};

type ObjectPropertyNode = SyntaxNode & {
	shorthand?: boolean;
	computed?: boolean;
	key?: SyntaxNode;
	value?: SyntaxNode;
};

type ObjectExpressionNode = SyntaxNode & {
	properties: readonly SyntaxNode[];
};

type VariableDeclaratorNode = SyntaxNode & {
	id: SyntaxNode & { name?: string };
	init: SyntaxNode | null;
};

type VariableDeclarationNode = SyntaxNode & {
	kind: string;
	declarations: readonly VariableDeclaratorNode[];
};

type FunctionNode = SyntaxNode & {
	params?: readonly SyntaxNode[];
};

type StatementContainer = SyntaxNode & {
	body?: readonly SyntaxNode[];
};

const parents = new WeakMap<SyntaxNode, SyntaxNode>();

function isSyntaxNode(value: unknown): value is SyntaxNode {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value.type === "string" &&
		"start" in value
	);
}

function linkParents(node: SyntaxNode): void {
	for (const key of Object.keys(node)) {
		if (
			key === "loc" ||
			key === "start" ||
			key === "end" ||
			key === "range" ||
			key === "extra" ||
			key === "leadingComments" ||
			key === "trailingComments" ||
			key === "innerComments"
		) {
			continue;
		}
		const value = node[key as keyof SyntaxNode];
		if (Array.isArray(value)) {
			for (const item of value) {
				if (!isSyntaxNode(item)) continue;
				parents.set(item, node);
				linkParents(item);
			}
			continue;
		}
		if (!isSyntaxNode(value)) continue;
		parents.set(value, node);
		linkParents(value);
	}
}

export function parseComponentSource(filename: string, source: string): SyntaxNode {
	const file = parse(source, {
		sourceType: "module",
		plugins: filename.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
		errorRecovery: true,
		sourceFilename: filename,
	}) as unknown as SyntaxNode;
	linkParents(file);
	return file;
}

function unwrapExpression(node: SyntaxNode): SyntaxNode {
	let current = node;
	while (
		current.type === "ParenthesizedExpression" ||
		current.type === "TSAsExpression" ||
		current.type === "TSTypeAssertion" ||
		current.type === "TSSatisfiesExpression" ||
		current.type === "TSNonNullExpression"
	) {
		const expression = (current as ExpressionNode).expression;
		if (!expression) break;
		current = expression;
	}
	return current;
}

function isStaticLiteral(node: SyntaxNode): boolean {
	const expr = unwrapExpression(node) as ExpressionNode;
	if (
		expr.type === "StringLiteral" ||
		expr.type === "NumericLiteral" ||
		expr.type === "BooleanLiteral" ||
		(expr.type === "TemplateLiteral" && expr.expressions?.length === 0)
	) {
		return true;
	}
	return (
		expr.type === "UnaryExpression" &&
		(expr.operator === "-" || expr.operator === "+") &&
		expr.argument?.type === "NumericLiteral"
	);
}

function bindingName(param: SyntaxNode): string | undefined {
	if (param.type === "Identifier") return (param as ExpressionNode).name;
	if (param.type === "RestElement" || param.type === "AssignmentPattern" || param.type === "TSParameterProperty") {
		const inner = (param as ExpressionNode).argument ?? (param as { left?: SyntaxNode; parameter?: SyntaxNode }).left;
		const parameter = (param as { parameter?: SyntaxNode }).parameter;
		const nameNode = param.type === "TSParameterProperty" ? parameter : inner;
		if (nameNode?.type === "Identifier") return (nameNode as ExpressionNode).name;
		if (nameNode?.type === "AssignmentPattern") return bindingName(nameNode);
	}
	return undefined;
}

function isFunctionNode(node: SyntaxNode): node is FunctionNode {
	return (
		node.type === "FunctionDeclaration" ||
		node.type === "FunctionExpression" ||
		node.type === "ArrowFunctionExpression" ||
		node.type === "ObjectMethod" ||
		node.type === "ClassMethod" ||
		node.type === "ClassPrivateMethod" ||
		node.type === "TSDeclareFunction" ||
		node.type === "TSDeclareMethod"
	);
}

function styleVariableDeclaration(statement: SyntaxNode): VariableDeclarationNode | undefined {
	if (statement.type === "VariableDeclaration") return statement as VariableDeclarationNode;
	if (statement.type !== "ExportNamedDeclaration") return undefined;
	const declaration = (statement as { declaration?: SyntaxNode }).declaration;
	return declaration?.type === "VariableDeclaration" ? (declaration as VariableDeclarationNode) : undefined;
}

function collectStyleObjectLiterals(expr: SyntaxNode, out: ObjectExpressionNode[]) {
	const unwrapped = unwrapExpression(expr);
	if (unwrapped.type === "ObjectExpression") {
		out.push(unwrapped as ObjectExpressionNode);
		return;
	}
	// Resolve local const aliases without following imports, calls or mutable state.
	if (unwrapped.type === "Identifier") {
		const name = (unwrapped as ExpressionNode).name;
		const useStart = unwrapped.start ?? 0;
		let scope: SyntaxNode | undefined = parents.get(unwrapped);
		while (scope) {
			if (scope.type === "BlockStatement" || scope.type === "Program") {
				for (const statement of (scope as StatementContainer).body ?? []) {
					const declaration = styleVariableDeclaration(statement);
					if (!declaration) continue;
					for (const declarator of declaration.declarations) {
						if (declarator.id.type !== "Identifier" || declarator.id.name !== name) continue;
						if (declaration.kind === "const" && declarator.init && (declarator.start ?? 0) < useStart) {
							collectStyleObjectLiterals(declarator.init, out);
						}
						return;
					}
				}
			}
			if (
				isFunctionNode(scope) &&
				scope.params?.some((param) => {
					const paramName = bindingName(param);
					return paramName === undefined || paramName === name;
				})
			) {
				return;
			}
			scope = parents.get(scope);
		}
	}
	if (unwrapped.type === "ConditionalExpression") {
		const conditional = unwrapped as SyntaxNode & { consequent: SyntaxNode; alternate: SyntaxNode };
		collectStyleObjectLiterals(conditional.consequent, out);
		collectStyleObjectLiterals(conditional.alternate, out);
	}
}

export interface StaticInlineStyleViolation {
	line: number;
	properties: string[];
}

function propertyName(prop: ObjectPropertyNode, source: string): string {
	const key = prop.key;
	if (!key) return "style";
	if (key.type === "Identifier") return (key as ExpressionNode).name ?? "style";
	if (key.type === "StringLiteral") return String((key as ExpressionNode).value ?? "");
	if (key.type === "NumericLiteral") {
		return (key as ExpressionNode).extra?.raw ?? String((key as ExpressionNode).value ?? "");
	}
	if (key.start === null || key.end === null) return "style";
	return source.slice(key.start, key.end);
}

/**
 * Flags static/themeable `style={{ ... }}` inline object literals while
 * permitting runtime-computed expressions and dynamic CSS custom properties.
 */
export function findStaticInlineStyleViolations(sourceFile: SyntaxNode, source: string): StaticInlineStyleViolation[] {
	const violations: StaticInlineStyleViolation[] = [];

	function visit(node: SyntaxNode) {
		if (node.type === "JSXAttribute") {
			const attribute = node as SyntaxNode & {
				name?: SyntaxNode & { name?: string };
				value?: SyntaxNode & { expression?: SyntaxNode };
			};
			const attributeName = attribute.name?.type === "JSXIdentifier" ? attribute.name.name : undefined;
			const expression = attribute.value?.type === "JSXExpressionContainer" ? attribute.value.expression : undefined;
			if (attributeName === "style" && expression && expression.type !== "JSXEmptyExpression") {
				const objects: ObjectExpressionNode[] = [];
				collectStyleObjectLiterals(expression, objects);

				for (const obj of objects) {
					if (obj.properties.length === 0) continue;
					const bannedProps: string[] = [];
					let hasDynamic = false;

					for (const prop of obj.properties) {
						if (
							prop.type === "SpreadElement" ||
							(prop.type === "ObjectProperty" && (prop as ObjectPropertyNode).shorthand)
						) {
							hasDynamic = true;
							continue;
						}
						if (prop.type !== "ObjectProperty") continue;
						const property = prop as ObjectPropertyNode;
						if (property.computed) {
							hasDynamic = true;
							continue;
						}
						const name = propertyName(property, source);
						if (!property.value || !isStaticLiteral(property.value)) {
							hasDynamic = true;
							continue;
						}
						if (
							name.startsWith("--") ||
							STATIC_CSS_PROPERTIES.has(name) ||
							STATIC_CSS_PREFIX_PATTERN.test(name)
						) {
							bannedProps.push(name);
						}
					}

					if (bannedProps.length > 0 || !hasDynamic) {
						violations.push({
							line: obj.loc?.start.line ?? 1,
							properties:
								bannedProps.length > 0
									? bannedProps
									: obj.properties.map((prop) =>
											prop.type === "ObjectProperty"
												? propertyName(prop as ObjectPropertyNode, source)
												: "style",
										),
						});
					}
				}
			}
		}

		for (const key of Object.keys(node)) {
			if (
				key === "loc" ||
				key === "start" ||
				key === "end" ||
				key === "range" ||
				key === "extra" ||
				key === "leadingComments" ||
				key === "trailingComments" ||
				key === "innerComments"
			) {
				continue;
			}
			const value = node[key as keyof SyntaxNode];
			if (Array.isArray(value)) {
				for (const item of value) {
					if (isSyntaxNode(item)) visit(item);
				}
				continue;
			}
			if (isSyntaxNode(value)) visit(value);
		}
	}

	visit(sourceFile);
	return violations;
}
