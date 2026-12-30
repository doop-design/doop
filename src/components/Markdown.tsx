import { Fragment, useMemo, type MouseEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { parseMarkdown, type Block, type Inline } from '@/lib/markdown'
import { navigate } from '@/lib/navigate'
import { resolveFrameLink } from '@/lib/elementLink'
import { useStore } from '@/lib/store'
import { elementIdSelector, isElementId } from '../../shared/elementId'
import { CodeBlock } from './ui/code-block'

/* An agent's markdown answer, drawn in the surrounding text's size and color. */
export function Markdown({ source, className }: { source: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source])
  return (
    <div className={cn('flex min-w-0 flex-col gap-2 break-words', className)}>
      {blocks.map((block, i) => (
        <MarkdownBlock key={i} block={block} />
      ))}
    </div>
  )
}

function MarkdownBlock({ block }: { block: Block }) {
  switch (block.kind) {
    case 'heading':
      return (
        <p role="heading" aria-level={block.level} className="font-medium text-ink">
          {renderInline(block.children)}
        </p>
      )
    case 'list': {
      const List = block.ordered ? 'ol' : 'ul'
      return (
        <List
          start={block.ordered && block.start !== 1 ? block.start : undefined}
          className={cn('flex flex-col gap-1 pl-4', block.ordered ? 'list-decimal' : 'list-disc')}
        >
          {block.items.map((item, i) => (
            <li key={i} className="pl-0.5 marker:text-ink-faint">
              {renderInline(item)}
            </li>
          ))}
        </List>
      )
    }
    case 'hr':
      return <hr className="my-1 border-line-soft" />
    case 'blockquote':
      return (
        <blockquote className="flex flex-col gap-1.5 border-l-2 border-line pl-3 text-ink-soft">
          {block.blocks.map((child, i) => (
            <MarkdownBlock key={i} block={child} />
          ))}
        </blockquote>
      )
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-caption">
            <thead>
              <tr className="border-b border-line bg-sub/60 text-ink">
                {block.headers.map((cell, ci) => (
                  <th key={ci} style={{ textAlign: block.alignments[ci] ?? 'left' }} className="px-2 py-1 font-medium">
                    {renderInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, ri) => (
                <tr key={ri} className="border-b border-line-soft last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} style={{ textAlign: block.alignments[ci] ?? 'left' }} className="px-2 py-1 align-top">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'code':
      return <CodeBlock text={block.text} />
    case 'paragraph':
      return (
        <p>
          {block.lines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {renderInline(line)}
            </Fragment>
          ))}
        </p>
      )
  }
}

function renderInline(spans: Inline[]): ReactNode {
  return spans.map(renderSpan)
}

function renderSpan(span: Inline, i: number): ReactNode {
  switch (span.kind) {
    case 'text':
      return <Fragment key={i}>{span.text}</Fragment>
    case 'code':
      return (
        <code key={i} className="rounded-tag bg-sub px-1 font-mono text-ink">
          {span.text}
        </code>
      )
    case 'strong':
      return (
        <strong key={i} className="font-medium text-ink">
          {renderInline(span.children)}
        </strong>
      )
    case 'em':
      return <em key={i}>{renderInline(span.children)}</em>
    case 'del':
      return (
        <del key={i} className="text-ink-faint line-through">
          {renderInline(span.children)}
        </del>
      )
    case 'link':
      return <MarkdownLink key={i} href={span.href} childrenNodes={renderInline(span.children)} />
  }
}

function MarkdownLink({ href, childrenNodes }: { href: string; childrenNodes: ReactNode }) {
  const isInternal = href.startsWith('/')
  const isMailto = /^mailto:/i.test(href)
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0 || isMailto) return
    const canvas = useStore.getState().canvas
    const target = canvas ? resolveFrameLink(canvas, href) : null
    if (target?.kind === 'page') {
      e.preventDefault()
      useStore.getState().setActivePage(target.pageId)
      return
    }
    if (target?.kind === 'frame') {
      e.preventDefault()
      const s = useStore.getState()
      s.requestFlyTo(target.frame.id)
      s.select(target.frame.id)
      if (isElementId(target.element))
        s.pickElement({ frameId: target.frame.id, selector: elementIdSelector(target.element) })
      return
    }
    if (isInternal) {
      e.preventDefault()
      navigate(href)
    }
  }
  return (
    <a
      href={href}
      target={isInternal || isMailto ? undefined : '_blank'}
      rel={isInternal || isMailto ? undefined : 'noreferrer'}
      onClick={onClick}
      className="text-brand underline-offset-2 hover:underline"
    >
      {childrenNodes}
    </a>
  )
}
