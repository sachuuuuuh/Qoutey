# Quote data format

Quote Panel reads a single UTF-8 JSON file:

```
~/.config/quote-panel/quotes.json
```

The file is created from the bundled defaults the first time the extension
runs. An existing file is never overwritten automatically. Imports replace it,
but first copy the previous content to `quotes.json.bak` after confirmation.

## Top level

```json
{
  "version": 1,
  "collections": []
}
```

| Field | Required | Type | Notes |
| --- | --- | --- | --- |
| `version` | recommended | integer | Must be `1` when present. A missing version logs a warning and is treated as version 1. |
| `collections` | yes | array | May be empty. Each entry is a collection object. |

Unknown top-level fields are ignored.

## Collection

```json
{
  "id": "personal",
  "name": "Personal Reminders",
  "description": "Small daily promises to myself.",
  "quotes": []
}
```

| Field | Required | Type | Notes |
| --- | --- | --- | --- |
| `id` | yes | string | Unique, non-empty. This is the value stored in settings as the active collection. Leading and trailing whitespace is trimmed. |
| `name` | no | string | Shown in the menu and preferences. Falls back to the `id` when missing or blank. |
| `description` | no | string | Shown under the collection name in the preferences window. |
| `quotes` | yes | array | May be empty. An empty collection displays "No quotes". |

Collection ids must be unique within the file. A duplicate id is an error and
the later duplicate is ignored.

## Quote

```json
{
  "text": "Simplicity is the ultimate sophistication.",
  "author": "Leonardo da Vinci",
  "category": "inspiration"
}
```

| Field | Required | Type | Notes |
| --- | --- | --- | --- |
| `text` | yes | string | Must contain at least one non-whitespace character. Newlines are preserved in the hover card, menu and preferences, and flattened to spaces in the panel label. |
| `author` | no | string | Appended after an em dash when *Show authors* is enabled. |
| `category` | no | string | Free-form label. Not currently displayed; useful for your own organisation. |

Unknown quote fields are ignored.

## Validation rules at a glance

- The root must be a JSON object.
- `version`, when present, must be the integer `1`.
- `collections` must be an array.
- Each collection must be an object with a unique non-empty string `id` and an
  array of `quotes`.
- Each quote must be an object with a non-empty string `text`.
- `author` and `category` must be strings when present.
- A malformed quote is skipped and reported; valid quotes in the same file are
  still shown.
- If the file cannot be parsed as JSON at all, the last valid data stays on
  screen and the error is reported in preferences.
- Files larger than 5 MiB are rejected.
- At most 100 errors are reported individually, to keep the UI responsive.

## Editing tips

- Use a JSON-aware editor; a trailing comma is the most common mistake.
- To include a literal newline in a quote, write `\n` inside the string.
- To include a double quote, escape it as `\"`.
- The panel reloads automatically after you save, so there is no need to
  restart GNOME Shell.
- The active collection is stored by id. Renaming an `id` makes the extension
  fall back to the first collection until you choose another one; renaming
  only `name` is safe.

## Field example with escaping

```json
{
  "version": 1,
  "collections": [
    {
      "id": "focus",
      "name": "Focus",
      "quotes": [
        {
          "text": "One thing at a time.\nThen the next thing.",
          "author": "Anonymous",
          "category": "focus"
        }
      ]
    }
  ]
}
```

## Reading the validation report

Open **Preferences → Quotes**. The status row summarises the file:

- **All good** — the file parsed and every entry is usable.
- **Needs attention** — at least one error. Expand **Validation details** to see
  the JSON path (for example `collections[0].quotes[2].text`) and the reason.

Warnings do not stop data from loading. They usually point at an optional field
that was ignored.
