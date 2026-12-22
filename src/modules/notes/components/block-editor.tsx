"use client"

import "@blocknote/shadcn/style.css"
import "./block-editor.css"
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from "react"
import { filterSuggestionItems } from "@blocknote/core"
import {
  BasicTextStyleButton,
  BlockTypeSelect,
  blockTypeSelectItems,
  CreateLinkButton,
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  NestBlockButton,
  SuggestionMenuController,
  UnnestBlockButton,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
} from "@blocknote/react"
import { BlockNoteView } from "@blocknote/shadcn"
import { en } from "@blocknote/core/locales"
import { ArrowDown, ArrowUp } from "@/components/icons"
import { useResolvedTheme } from "@/components/theme/theme-provider"
import { blocksToMarkdown, markdownToBlocks, remember, type NoteBlock } from "../lib/blocks"
import { noteSchema } from "../lib/editor-schema"
import { uploadNoteImage } from "../lib/upload-image"

export type BlockEditorHandle = {
  /** Puts the caret at the start of the first block (Enter in the title). */
  focusStart: () => void
  /** Where the caret is while the text has focus (null without focus), for `restoreCaret` on a new copy of the text. */
  caret: () => number | null
  /** Focuses the text and puts the caret back near where `caret` said it was. */
  restoreCaret: (at: number) => void
}

/** Every block in reading order, nested ones included: a caret position that survives a reload of the text. */
function flatten(blocks: { id: string; children?: unknown[] }[]): { id: string }[] {
  return blocks.flatMap((b) => [b, ...flatten((b.children ?? []) as { id: string; children?: unknown[] }[])])
}

/** Slash menu entries that have no Markdown in a note. */
const LEFT_OUT = new Set(["emoji", "toggle_heading", "toggle_heading_2", "toggle_heading_3"])
const TYPES = new Set(Object.keys(noteSchema.blockSpecs))

/**
 * The note's body as blocks (BlockNote): / for the block menu, Markdown
 * shortcuts as you type ("# ", "- ", "[ ] ", "> ", "```"), drag handles on
 * the left to move blocks. On a phone the formatting bar sits on top of the
 * keyboard (BlockNote pins it to the visual viewport) with move up / down in
 * place of dragging.
 *
 * The body comes in and goes out as Markdown (lib/blocks.ts): blocks that
 * weren't touched are written back exactly as they were. `onChange` only
 * fires when the Markdown actually changed.
 */
export default function BlockEditor({
  initialBody,
  onChange,
  onReady,
  ref,
}: {
  initialBody: string
  onChange: (body: string) => void
  /** The editor is on screen (the text shown while it loaded can go). */
  onReady?: () => void
  ref?: Ref<BlockEditorHandle>
}) {
  const [parsed] = useState(() => markdownToBlocks(initialBody))
  const editor = useCreateBlockNote({
    schema: noteSchema,
    initialContent: parsed.blocks.length ? (parsed.blocks as never) : undefined,
    dictionary: {
      ...en,
      placeholders: { ...en.placeholders, emptyDocument: "Write anything, or type / for headings, lists and more", default: "Type / for blocks" },
    },
    tabBehavior: "prefer-indent",
    // The field the title's Enter, the labels and the e2e tests look for.
    domAttributes: { editor: { id: "note-body", "aria-label": "Body" } },
    uploadFile,
  })
  const [memory] = useState(() => remember(parsed, editor.document as NoteBlock[], initialBody))
  const last = useRef(initialBody)
  const report = useRef(onChange)
  useEffect(() => {
    report.current = onChange
  })

  useEffect(
    () =>
      editor.onChange(() => {
        const body = blocksToMarkdown(editor.document as NoteBlock[], memory)
        if (body === last.current) return
        last.current = body
        report.current(body)
      }),
    [editor, memory],
  )

  const ready = useRef(onReady)
  useEffect(() => ready.current?.(), [])

  useImperativeHandle(ref, () => ({
    focusStart() {
      const first = editor.document[0]
      if (first) editor.setTextCursorPosition(first, "start")
      editor.focus()
    },
    caret() {
      if (!editor.isFocused()) return null
      const at = editor.getTextCursorPosition().block.id
      return Math.max(0, flatten(editor.document).findIndex((b) => b.id === at))
    },
    restoreCaret(at) {
      const blocks = flatten(editor.document)
      const block = blocks[Math.min(at, blocks.length - 1)]
      if (block) editor.setTextCursorPosition(block.id, "end")
      editor.focus()
    },
  }))

  const { resolvedTheme } = useResolvedTheme()
  const touch = useTouchScreen()

  return (
    <div
      // A tap on a box ticks it without focusing the text, so a phone's keyboard stays down.
      onMouseDownCapture={(e) => {
        const target = e.target as HTMLElement
        if (target instanceof HTMLInputElement && target.type === "checkbox" && !editor.isFocused()) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      <BlockNoteView
        editor={editor}
        theme={resolvedTheme}
        slashMenu={false}
        formattingToolbar={false}
        className="note-blocks"
      >
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) =>
            filterSuggestionItems(
              getDefaultReactSlashMenuItems(editor).filter((item) => !LEFT_OUT.has((item as { key?: string }).key ?? "")),
              query,
            )
          }
        />
        {touch ? <KeyboardToolbar /> : <FormattingToolbarController formattingToolbar={NoteToolbar} />}
      </BlockNoteView>
    </div>
  )
}

const touchQuery = "(pointer: coarse)"

function useTouchScreen() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(touchQuery)
      query.addEventListener("change", onChange)
      return () => query.removeEventListener("change", onChange)
    },
    () => window.matchMedia(touchQuery).matches,
    () => false,
  )
}

/** A menu or popover the bar opened (block type, link): the bar stays while it's in use. They
 * open inside the editor's own container (`.bn-container`), focusing their wrapper first. */
const OPENED_FROM_BAR = ".bn-container, [role=menu], [role=listbox], [role=dialog]"

/**
 * On a touch screen the formatting bar sits just above the keyboard while the
 * note's text has focus, like Notes and Notion. Floating over the selection it
 * jumped about as the caret moved and the keyboard slid in.
 */
function KeyboardToolbar() {
  const editor = useBlockNoteEditor()
  const bar = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [bottom, setBottom] = useState(0)

  // Open while the text (or the bar, or a menu it opened) has focus.
  useEffect(() => {
    let frame = 0
    const check = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const active = document.activeElement
        const inBar = !!active && !!bar.current?.contains(active)
        setOpen((was) => editor.isFocused() || inBar || (was && !!active?.closest(OPENED_FROM_BAR)))
      })
    }
    document.addEventListener("focusin", check)
    document.addEventListener("focusout", check)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("focusin", check)
      document.removeEventListener("focusout", check)
    }
  }, [editor])

  // The keyboard covers the bottom of the layout viewport: sit on top of it.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!open || !viewport) return
    const place = () => setBottom(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)))
    place()
    viewport.addEventListener("resize", place)
    viewport.addEventListener("scroll", place)
    return () => {
      viewport.removeEventListener("resize", place)
      viewport.removeEventListener("scroll", place)
    }
  }, [open])

  // The browser keeps the caret above the keyboard, not above the bar: nudge it up when it hides behind.
  useEffect(() => {
    if (!open) return
    const clear = () => {
      const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null
      const caret = range?.getClientRects()[0] ?? range?.getBoundingClientRect()
      const top = bar.current?.getBoundingClientRect().top
      if (!caret || !caret.height || top === undefined) return
      if (caret.bottom > top - 8) window.scrollBy({ top: caret.bottom - top + 24 })
    }
    return editor.onSelectionChange(() => requestAnimationFrame(clear))
  }, [open, editor])

  if (!open) return null
  return (
    <div
      ref={bar}
      className="note-dock fixed inset-x-0 z-50 border-t border-hairline bg-background/95 backdrop-blur"
      style={{ bottom, paddingBottom: bottom === 0 ? "env(safe-area-inset-bottom)" : undefined }}
      // A tap on the bar keeps the focus (and the keyboard) in the text.
      onMouseDown={(e) => e.preventDefault()}
    >
      <NoteToolbar />
    </div>
  )
}

/** Bold, italic, code and links only: what the note's Markdown can hold (no colors, no underline). */
function NoteToolbar() {
  const editor = useBlockNoteEditor()
  return (
    <FormattingToolbar>
      <BlockTypeSelect items={blockTypeSelectItems(editor).filter((item) => TYPES.has(item.type) && !item.props?.isToggleable)} />
      <BasicTextStyleButton basicTextStyle="bold" />
      <BasicTextStyleButton basicTextStyle="italic" />
      <BasicTextStyleButton basicTextStyle="code" />
      <CreateLinkButton />
      <NestBlockButton />
      <UnnestBlockButton />
      <MoveButton direction="up" />
      <MoveButton direction="down" />
    </FormattingToolbar>
  )
}

/** Moves the selected blocks: what the drag handle does, for a phone with no hover. */
function MoveButton({ direction }: { direction: "up" | "down" }) {
  const editor = useBlockNoteEditor()
  const Components = useComponentsContext()!
  const label = direction === "up" ? "Move up" : "Move down"
  return (
    <Components.FormattingToolbar.Button
      className="bn-button note-move-button"
      label={label}
      mainTooltip={label}
      icon={direction === "up" ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
      onClick={() => {
        if (direction === "up") editor.moveBlocksUp()
        else editor.moveBlocksDown()
        editor.focus()
      }}
    />
  )
}

/** A picture from the editor: into Files → Notes (private), shown from the session-checked raw route. */
async function uploadFile(file: File): Promise<string> {
  return (await uploadNoteImage(file)).url
}
