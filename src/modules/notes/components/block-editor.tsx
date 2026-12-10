"use client"

import "@blocknote/shadcn/style.css"
import "./block-editor.css"
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react"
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
import { confirmNoteImage, prepareNoteImage } from "../server-actions"

export type BlockEditorHandle = {
  /** Puts the caret at the start of the first block (Enter in the title). */
  focusStart: () => void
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
  }))

  const { resolvedTheme } = useResolvedTheme()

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
        <FormattingToolbarController formattingToolbar={NoteToolbar} />
      </BlockNoteView>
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
  const prepared = await prepareNoteImage({ name: file.name || "Picture", size: file.size, type: file.type })
  if (!prepared.ok) throw new Error(prepared.error)
  const put = await fetch(prepared.value.url, { method: "PUT", headers: { "Content-Type": prepared.value.mime }, body: file })
  if (!put.ok) throw new Error(`Storage refused the picture (${put.status}).`)
  const confirmed = await confirmNoteImage({ key: prepared.value.key, name: file.name || "Picture", folderId: prepared.value.folderId })
  if (!confirmed.ok) throw new Error(confirmed.error)
  return confirmed.value.url
}
