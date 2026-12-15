---
title: Tags and Trash
section: Housekeeping
order: 17
summary: One shared tag list, and how deleting and restoring works.
---

## Tags

Tags are kept in one shared list for the whole app. Manage it in **Settings, Tags**: choose **Open tag manager** (or **Manage tags** in the command palette). Add a tag by typing a name and pressing Enter, rename a tag, change its colour, merge two tags into one, or delete one. A name that already exists, in any capitals, is refused. Renaming a tag to a name that exists offers to merge the two. A deleted tag goes to a tag trash first, so you can undo it.

Tag a source, text or other item from its details, and filter any library screen by tag. Every tag of an item shows in both the list and the card view, wrapping under the title; a row with many tags grows to hold them all.

### Example 1: tag the utopias

The question: which of the sample's books do I think of as utopias? In the tag manager I added three tags: *utopia*, *undersea* and *machines*. A fourth try, "Utopia" with a capital, was refused with "A tag called 'utopia' already exists", and the table showed the tags with a count for Sources, Collections, Databases, Texts and Projects, all zero for now.

Then on **Sources** I ticked *Herland*, *Looking Backward, 2000 to 1887* and *Equality*. The details say "3 source texts selected" and, under **Tags on all selected**, **Add tag**. It opens a small box ("Type a tag, press Enter") that lists the tags you have, or makes a new one.

![Three sources selected and the Add tag box listing machines, undersea and utopia.](images/tags-add-popup.webp)

I chose *utopia*. Back in the tag manager the *utopia* row now reads 3 under Sources.

![The tag manager: machines, undersea and utopia, with utopia used by 3 sources.](images/tags-manager-counts.webp)

I typed "utopia" into the Sources search. The three tagged books came first, each with a pink *utopia* chip under its title, and four more books followed: *Mizora*, *Moving the Mountain*, *Sultana's Dream* and *The Blazing World*. They have no tag. The search also looks at their details, and their `subgenre` is "Utopia". So search finds what a book says it is, and a tag finds what you decided it is: use tags for your own sorting.

![Sources searched for utopia: Herland, Looking Backward and Equality with the utopia tag, then four untagged books matched through their subgenre. The header reads 7 of 64 source texts.](images/tags-sources-tagged.webp)

## Trash

Nothing is deleted straight away. Deleting a source, text, group, project or zine moves it to the **Trash** in the sidebar, with an Undo notice. There is no confirmation to click through: it is the Trash that protects you.

### Example 2: delete a text and get it back

I deleted my own poem from **Texts**. The notice said "Moved 'Night shift at the signal box' to Trash" with **Undo**, and the Texts count dropped from 41 to 40.

![The Texts screen right after deleting: a notice reads Moved Night shift at the signal box to Trash, with Undo.](images/tags-trash-delete-toast.webp)

If you miss the notice, the poem is in **Trash**, which says "1 item. Restore anything, or delete it forever." Select it and the details say "Restoring puts it back where it was. Deleting forever removes it for good. Original files on disk are never touched." with **Restore** and **Delete forever**.

![The Trash with the deleted text selected: Deleted just now, with Restore and Delete forever.](images/tags-trash-selected.webp)

In the Trash you can:

- **Restore** an item.
- **Delete it forever**.
- **Empty trash**.

### Example 3: what Empty trash keeps

If something else still depends on an item, such as a group used by a variant, it is skipped when you empty the trash, and Speculate says so. I tried it: I deleted all four of the sample's groups from **Groups** (no warning; they just went to the Trash) and then chose **Empty trash**. The Trash held five items, four groups and the text, and the dialog said "Empty the trash (5 items)? Everything in the trash is deleted forever. Items that other items still depend on, such as a group a variant was made from, are kept, and the result names them. This cannot be undone."

![The Empty trash dialog: five items, and the note that items other things still depend on are kept.](images/tags-empty-trash-confirm.webp)

Afterwards the notice said "Deleted 1 item forever" and, under it, "4 items kept because other items depend on them", naming each kept item with the variants that use it: *First contact: a stranger from another world* (used by "Variant 1 of Eldorado", "Variant 1 of London" and 3 more), *Stars and the night sky* (used by "Variant 2 of Eldorado" and "Lonely as a star" of *I Wandered Lonely As a Cloud*), *The last person alive* (used by "After the end of the world" of *A Dream Within a Dream* and "Variant 1 of Ozymandias") "and 1 more", *Utopias: a society with no want*. Only the text went. All four groups stayed in the Trash, because the sample's reworked poems were made from every one of them. Restore them and the poems are as they were.

![The Trash after Empty trash: all four groups remain, and the notice says 1 item was deleted forever and 4 kept, naming the variants that use each one.](images/tags-empty-trash-result.webp)

The notice names the variant that holds each kept group, so you know where to look: open that text in [Texts](/wiki/texts), or restore the group.
