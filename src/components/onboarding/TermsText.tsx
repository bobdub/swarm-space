import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** The terms as formatted text. Links open beside the sign-up, so nothing typed is lost. */
export function TermsText({ children }: { children: string }) {
  return (
    <div className="space-y-3 [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-primary/40 [&_blockquote]:pl-3 [&_blockquote]:italic [&_h1]:text-sm [&_h1]:font-semibold [&_h1]:text-foreground [&_h2]:pt-1 [&_h2]:text-[0.8rem] [&_h2]:font-semibold [&_h2]:text-foreground [&_hr]:border-foreground/10 [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:pl-5">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ a: ({ href, children: words }) => <a href={href} target="_blank" rel="noopener noreferrer">{words}</a> }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
