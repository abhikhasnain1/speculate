---
title: Groups
section: Explore
order: 12
summary: Saved paragraph groups from Observe: how to make one, how to read it, and where it is used.
---

A group, or paragraph group, is a saved set of passages from Observe. Open **Groups** from the sidebar or press [[Mod+8]].

## What a group holds

A group is exactly the top results of one query, minus anything you excluded. It is **immutable**: once saved, its passages never change. To get different passages, run a new query and save another group. The group remembers the query, the database and the model it came from, so you can always come back to the search that made it.

Groups come from three places in [Observe](/wiki/observe): the **Save group…** button on the results bar, the save icon on a Compare card, and a click on a region of the Overview (the region's 100 most central passages).

### Example 1: save a search, and leave two passages out

Search `grief at sea`, choose **Save group…**, name it "Grief at sea" and untick the third and the ninth of the ten passages. The group holds 8 passages. It stays frozen: if you later run the same search again, the group does not change.

![The Groups screen with the group "Grief at sea" selected: its description, its query "grief at sea", the database and the first passages, with Open in Observe and Open in Compose.](images/groups-grief-at-sea.webp)

### Example 2: the groups in the sample project

The sample project ships four groups of 40 passages each: _Utopias: a society with no want_, _The last person alive_, _Stars and the night sky_ and _First contact: a stranger from another world_. Select the first and its description says which books it draws on ("Looking Backward, Moving the Mountain and Mizora imagine fair, cared-for societies"). Its details give the query ("a perfect society where nobody is poor, work is shared fairly, and everyone is cared for"), and below them the first passages, each with **Show more**.

![The group "Utopias: a society with no want" selected: its description, query, model and the first passages from Looking Backward and Moving the Mountain.](images/groups-utopias.webp)

## What the list shows

For each group: its database, the query, how many passages it holds, the first passages, and the variants that use it. The chip at the top ("In project ▸ What's in a Sci-Fi Poem") limits the list to the groups in the current project. You can sort by date saved, search the list ([[Mod+F]]), rename a group or add a description (the pencil next to the name and the description), and add it to or remove it from a project.

## Groups, themes and labels

A group is a fixed set of passages. A saved theme or a saved label is something different: a way of scoring every passage or word against an idea. Both belong to a database, and all three travel in a [project file](/wiki/project-files).

## Using a group

- **Open in Observe** returns to the query and its results.
- **Open in Compose** uses the group as the word supply for a text. See [Compose](/wiki/compose).
- In Observe, **Use a saved group as examples** loads a group into the Like list of a Like these, not those search, which is one way to start a [label](/wiki/theme-words-and-labels).
- **Delete** moves it to the Trash, with an Undo. A group that a variant still depends on is skipped when you empty the Trash. See [Tags and Trash](/wiki/tags-and-trash).

### Example 1: open a group in Observe

Choose _Utopias: a society with no want_ and **Open in Observe**. Observe shows the group read-only, under a banner (it says the group is read-only and offers **Re-run as new query** if you want to change it). On the Overview the 40 passages sit together in one place, the region "women · social · people", and the passages panel gives the group's **Distinctive words**: society, poverty, equality, charity, wealth, class, labor, education.

![The group "Utopias" opened in Observe: a banner says it is read-only, the 40 passages cluster at the lower left of the Overview, and the panel lists society, poverty, equality, charity and wealth.](images/groups-open-in-observe.webp)

### Example 2: a group as the examples for a label

In Observe, choose **Like these, not those** and, under **Use a saved group as examples**, pick _Stars and the night sky_. A Like list holds up to 20, so the first 20 of its 40 passages are loaded. Run it and the best matches are the night-sky passages of _The House on the Borderland_ (0.90 and above): the passages most like the whole group. If you like the result, **Save as label** turns the examples into a label that ranks every passage.

![A Like these search started from the group "Stars and the night sky": the results come from The House on the Borderland and score 0.90 or more.](images/observe-like-group.webp)
