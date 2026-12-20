/**
 * A snippet's text with syntax colours: SyntaxText as it is (in a <pre>), CodeArea in an editable text field. The
 * colours come from syntax.ts; `language` null means none.
 */
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { TextArea, cx, type TextAreaProps } from '@/components/ui';
import { highlightSyntax, type SyntaxLanguage } from './syntax';
import './snippets.css';

export const SyntaxText = memo(function SyntaxText({ text, language }: { text: string; language: SyntaxLanguage | null | undefined }) {
  const tokens = useMemo(() => (language ? highlightSyntax(text, language) : null), [text, language]);
  if (!tokens) return <>{text}</>;
  return (
    <>
      {tokens.map((t, i) =>
        t.kind === 'text' ? (
          t.text
        ) : (
          <span key={i} className={`syn syn--${t.kind}`}>
            {t.text}
          </span>
        )
      )}
    </>
  );
});

/**
 * A text field with syntax colours: its own letters are transparent, and the same text lies over it in colour, moved
 * along as it scrolls. Both must lay out their letters the same way (.code-area in snippets.css; long lines scroll,
 * they don't wrap).
 */
export function CodeArea({ language, className, ...rest }: TextAreaProps & { language: SyntaxLanguage | null }) {
  const layer = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const align = () => {
    const input = box.current?.querySelector('textarea');
    if (!input || !layer.current?.parentElement) return;
    layer.current.style.transform = `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`;
    // Not over the scrollbars (2: the borders).
    layer.current.parentElement.style.clipPath = `inset(0 ${input.offsetWidth - input.clientWidth - 2}px ${input.offsetHeight - input.clientHeight - 2}px 0)`;
  };
  useLayoutEffect(align, [rest.value, language]);
  return (
    <div ref={box} className={cx('code-area', language && 'code-area--colored')}>
      <TextArea
        {...rest}
        className={cx('code-area__input', className)}
        onScroll={align}
      />
      {/* Always there, so that turning the colours on keeps the scroll position. */}
      <pre className="code-area__layer" aria-hidden="true">
        <span ref={layer}>{language && <SyntaxText text={rest.value} language={language} />}</span>
      </pre>
    </div>
  );
}
