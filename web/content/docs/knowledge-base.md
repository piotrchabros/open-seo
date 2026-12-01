---
title: "Knowledge base"
description: "Store your company's documents in OpenSEO so AI tools can draw on real facts, and see which kinds of material you still lack."
---

The knowledge base holds the documents that describe your company: case studies, service pages, pricing sheets, product notes. OpenSEO keeps the text and uses it when an AI tool needs facts about you. Today, [Brand Analysis](/docs/brand-analysis) reads it when it explains the gaps between your brand and competitors in AI answers. The more concrete your documents are, the more specific those explanations get.

Open **Knowledge** in the **Build visibility** group of the sidebar. The project needs a website first.

## Set up

The page shows a dismissible checklist:

1. **Complete the company profile.** Select **Open profile** and fill in the form.
2. **Create catalogs.** **Create catalogs** makes one catalog for each topic you track. It tells you how many it made, or that there was nothing new to create.
3. **Close the checklists.** Add documents until every catalog covers all five materials (see below).

## Organize documents in catalogs

The **Folders** tab shows a tree of catalogs with these entries:

- **Project base:** catalogs that belong to this project only.
- **Shared base:** catalogs that belong to your organization and show up in every project. Use it for material that applies to the whole company.
- **Whole base:** everything you can see from this project.
- **Trash:** deleted catalogs and documents.

Each catalog shows how many of the five materials it covers, for example `3/5`. Open a catalog's row menu to add a **New subcatalog**, **Rename** it, **Delete** it, or choose **Move to shared** or **Move to project base**. You can also drag a catalog to a new place in the tree.

## Add documents

Select **Add documents** and pick a tab:

- **File:** upload a PDF, DOCX, TXT, Markdown or HTML file, up to 10 MB.
- **Text:** paste the text and name it.
- **URL:** enter a page address. OpenSEO reads that one page and keeps its paragraph breaks. It does not follow links to other pages.

Each document holds up to 200,000 characters, and longer text is cut off. OpenSEO keeps only the extracted text, never the original file. It does not run OCR, so a scanned PDF with no selectable text fails with "No readable text found".

The document table shows **Name**, **Type**, **Characters**, **Coverage** and **Updated**.

## Material coverage

After a document is added, OpenSEO reads its first 30,000 characters and tags which kinds of material it contains:

- **Hard numbers**
- **Case studies**
- **Service scope & audience**
- **Source URLs**
- **Differentiators**

The **Coverage** column shows the tags for each document, and a catalog's count is how many of the five its documents cover together. Use it as a to-do list: a catalog at `2/5` is missing two kinds of material. While tagging runs, the column reads **Processing…**.

## Company profile

The **Company profile** tab holds **Business overview** and **Positioning**, up to 4,000 characters each. Select **Save description** after editing. Below them is the same profile form used for [Schema](/docs/schema-markup), so what you enter once is used in both places.

## Trash

Deleting a catalog or document moves it to **Trash**. There is no confirmation prompt. Trash is emptied automatically after 30 days. Restoring a catalog brings back everything in it. To restore a document from a deleted catalog, restore the catalog first.

## Credits and limits

Uploading and reading documents uses no credits. Tagging makes one AI call per document and is billed as used, shown as "Knowledge Ingest" in your billing breakdown.

If you run out of credits, the document is marked **Failed** with "Not enough credits to tag this document." and tagging is not retried automatically. A failed tag does not stop the text from being stored. A failed document has a **Retry tagging** action in its row menu in the app; use it once you have credits, and the tagging is charged again.

On hosted OpenSEO, a character limit applies to your whole organization across all projects:

| Plan   | Characters in your knowledge base |
| ------ | --------------------------------- |
| Free   | 600,000                           |
| Pro    | 2,000,000                         |
| Agency | 5,000,000                         |

The **Add documents** dialog shows how much you have used. When you reach the limit, new documents are refused until you delete some. Documents in **Trash** do not count, and restoring one counts it again, so a restore can also be refused. Self-hosted OpenSEO has no character limit.

## Use your assistant

With [OpenSEO MCP](/docs/mcp) connected:

- `list_knowledge` lists documents by base (project, shared, all or trash), by catalog, or by a search term. It returns up to 100 documents and tells you how many it left out.
- `add_knowledge_document` adds a document from pasted text or a URL, or retries tagging of a failed document when you pass its id as `retryDocumentId`. File upload is only available in the app. Tagging uses credits.

- `manage_knowledge_catalogs` creates, renames, moves (between the shared and project base), trashes and restores catalogs.

## Self-hosting

Tagging needs `OPENROUTER_API_KEY`. Without it, documents are stored and usable, and show **Not tagged** in the **Coverage** column, so catalogs never report coverage. See the [self-hosting guides](/docs/self-hosting).
