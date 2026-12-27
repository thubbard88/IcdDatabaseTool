import katex from 'katex';
import { parseRichText } from '../../core/richText';

/** Typesets one LaTeX expression. A mistake is shown in place, in the error colour, with KaTeX's message as the tooltip. */
function Math({ tex, display }: { tex: string; display: boolean }) {
  // KaTeX escapes its input, and `trust: false` keeps \href and \includegraphics inert.
  const html = katex.renderToString(tex, { displayMode: display, throwOnError: false, errorColor: 'var(--error)', trust: false, strict: 'ignore', output: 'htmlAndMathml' });
  const Tag = display ? 'div' : 'span';
  return <Tag className={display ? 'rich-equation' : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Renders text with $inline$ and $$display$$ LaTeX. */
export function RichText({ source }: { source: string }) {
  return (
    <div className="rich">
      {parseRichText(source).map((block, i) =>
        block.kind === 'equation' ? (
          <Math key={i} tex={block.tex} display />
        ) : (
          <p key={i}>
            {block.parts.map((part, k) => (part.kind === 'math' ? <Math key={k} tex={part.tex} display={false} /> : <span key={k}>{part.text}</span>))}
          </p>
        ),
      )}
    </div>
  );
}
