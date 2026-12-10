import { Check } from "@/components/icons"
import { renderInline, renderMarkdown } from "@/lib/markdown"
import { cn } from "@/lib/utils"
import { segments } from "../lib/checklist"

/**
 * The note as text, shown for the moment the block editor takes to load (it's
 * a separate, browser-only bundle), drawn like the editor so nothing jumps
 * when it takes over. Read-only: the editor is where boxes tick.
 */
export function NotePreview({ body }: { body: string }) {
  const parts = segments(body)
  return (
    <div className="text-base leading-7" aria-busy="true">
      {parts.length === 0 && <p className="text-muted-foreground/60">Write anything, or type / for headings, lists and more</p>}
      {parts.map((part, i) =>
        part.kind === "text" ? (
          <div key={i}>{renderMarkdown(part.text, { breaks: true })}</div>
        ) : (
          <ul key={i} className="my-3 grid gap-0.5" aria-label="Checklist">
            {part.tasks.map((task) => (
              <li key={task.line} className="flex min-h-7 items-start gap-3">
                <span
                  aria-hidden
                  className={cn(
                    "mt-1 flex size-5 shrink-0 items-center justify-center rounded-md border-2",
                    task.done ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field",
                  )}
                >
                  {task.done && <Check className="size-3" />}
                </span>
                <span className={cn("min-w-0 flex-1", task.done && "text-muted-foreground line-through decoration-1")}>
                  {renderInline(task.text, `t${task.line}`)}
                </span>
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}
