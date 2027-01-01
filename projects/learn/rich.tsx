import type { UrlTransform } from "@earendil-works/elanor-markdown/core";
import { Markdown, type MarkdownComponents, markdownComponents } from "@earendil-works/elanor-markdown/react";
import { memo } from "react";
import css from "./rich.module.css";

// Keep Elanor’s HTML defaults and host code/math engines. A lesson must not fetch
// remote pictures or create extra answer controls from Markdown task lists.
const noImages: UrlTransform = (_, kind, safe) => (kind === "image" ? null : safe);
const prose: Partial<MarkdownComponents> = {
	listItem: ({ task, children }) => (
		<markdownComponents.listItem task={null}>
			{task && (task.checked ? "[x] " : "[ ] ")}
			{children}
		</markdownComponents.listItem>
	),
};

export const Rich = memo(function Rich({ text, field }: { text?: string; field?: string }) {
	return text ? (
		<div className={css.rich} data-learn-rich={field ?? ""}>
			<Markdown text={text} breaks components={prose} urlTransform={noImages} />
		</div>
	) : null;
});

// A radio label must stay inline, without nested links or controls. The letter
// prefix keeps the single-line option in a paragraph even if it starts with '#'.
const label: Partial<MarkdownComponents> = {
	root: ({ children, onCopy }) => (
		<span className={css.label} onCopy={onCopy}>
			{children}
		</span>
	),
	paragraph: ({ children }) => children,
};
const noLinks = () => null;
export const RichOption = memo(function RichOption({ index, text }: { index: number; text: string }) {
	const value = `${String.fromCharCode(65 + index)} · ${text}`;
	return /[\r\n]/.test(value) ? (
		<span>{value}</span>
	) : (
		<Markdown text={value} components={label} urlTransform={noLinks} />
	);
});
