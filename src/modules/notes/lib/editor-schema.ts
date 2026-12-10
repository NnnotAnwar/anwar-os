import {
  BlockNoteSchema,
  createBulletListItemBlockSpec,
  createCheckListItemBlockSpec,
  createCodeBlockSpec,
  createDividerBlockSpec,
  createHeadingBlockSpec,
  createImageBlockSpec,
  createNumberedListItemBlockSpec,
  createParagraphBlockSpec,
  createQuoteBlockSpec,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from "@blocknote/core"

/**
 * The note editor's blocks: only what a note's Markdown can hold (see
 * lib/blocks.ts), so nothing typed in the editor is lost when it saves.
 * No colors, underline, tables, toggles or embeds.
 */
export const noteSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: createParagraphBlockSpec(),
    heading: createHeadingBlockSpec({ levels: [1, 2, 3] }),
    bulletListItem: createBulletListItemBlockSpec(),
    numberedListItem: createNumberedListItemBlockSpec(),
    checkListItem: createCheckListItemBlockSpec(),
    quote: createQuoteBlockSpec(),
    codeBlock: createCodeBlockSpec(),
    divider: createDividerBlockSpec(),
    image: createImageBlockSpec(),
  },
  inlineContentSpecs: defaultInlineContentSpecs,
  styleSpecs: { bold: defaultStyleSpecs.bold, italic: defaultStyleSpecs.italic, code: defaultStyleSpecs.code },
})

export type NoteSchema = typeof noteSchema
