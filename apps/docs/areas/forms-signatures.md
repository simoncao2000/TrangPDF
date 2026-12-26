# Forms and signatures

> **TL;DR:** Form fields are real HTML inputs laid over the page. PDFium keeps the values. A signature is an annotation, not a certificate.

**After this page** you can find out why a field shows or stores the wrong value. New words are in the [Glossary](../glossary#marks-and-forms).

## Why this matters to you

- Filling in a form and signing it is what many people open this app for.
- HTML inputs and PDF fields look different by default. Small changes in CSS can move the text off its line.
- People trust signatures. You must know what this app's signature is, and what it is not.

## The mental model

> **TL;DR:** The PDF describes the fields, the UI shows inputs in the same places, and a finished edit goes back as a command.

```mermaid
flowchart TB
  pdf["Fields in the PDF"] -->|getFormFields| records["FormField records"]
  records -->|one input each| layer["FormLayer"]
  layer -->|the user leaves the input| command["setFieldValue"]
  command -->|setFormField| pdf
  records -->|grouped by name| panel["Fields panel"]
  class layer focus
```

Three words matter here:

- A **field** has a name and a value, such as `email`.
- A **widget** is a box on a page that shows a field. A group of radio buttons is one field with many widgets.
- An **export value** is the word a checkbox stores when it is on. In many forms it is `Yes`, but it can be anything. Never write `true`: read `exportValue` from the record.

## Filling in a field

> **TL;DR:** The input keeps the text while you type. One command is made when you leave the field.

```ts packages/core/src/forms/form-commands.ts
export function setFieldValue(content: DocumentContent, pageId: string, widget: FormField, value: string): Command {
  const before = widget.value;
  return pageEditCommand(content, pageId, `Fill ${widget.name}`, {
    apply: (engine, at) => engine("setFormField", { ...at, id: widget.id, value }),
    undo: (engine, at) => engine("setFormField", { ...at, id: widget.id, value: before }),
  });
}
```

In the engine, [`setValue`](../../../packages/core/src/engine/pdfium-forms.ts#setValue) finds the widget and writes the value:

- **Text** is written the way a person would: focus the field, select all, replace, leave. PDFium then builds the picture of the field again. The code reads the value back and fails if it is not the same. A field that allows 5 letters refuses 6.
- **Choices** are picked by their place in the list.
- **Checkboxes and radio buttons** are set directly. PDFium turns the others in the group off.

[`FormLayer`](../../../packages/ui/src/components/forms/FormLayer.tsx#FormLayer) also keeps the newest values for a moment. Without that, two fast changes would compare against an old value while the page is still being read again.

## Signatures

> **TL;DR:** A signature is a picture or a drawing placed on the page. It proves nothing by itself.

> [!IMPORTANT]
> This app does **not** make digital signatures with certificates. It places a visible mark, like signing on paper. Never describe it as a verified or certified signature.

| Way to sign | Saved on the device as          | Placed on the page as                                                   |
| ----------- | ------------------------------- | ----------------------------------------------------------------------- |
| Draw        | Strokes in a box that is 1 wide | An `ink` annotation, still sharp when zoomed                            |
| Type a name | The name, a style and a colour  | An `image` annotation: the name drawn with a handwriting font, as a PNG |

Both get `signature: true`, stored in the file under a private key. This is how the app can say "signature" in its labels and undo names after the file is opened again.

- Saved signatures live in the browser's local storage, through [`useSignatures`](../../../packages/ui/src/state/signature-store.ts#useSignatures). They are never sent anywhere.
- The dialog is [`SignaturePadDialog`](../../../packages/ui/src/components/signatures/SignaturePadDialog.tsx#SignaturePadDialog). A saved signature is shown by [`SignatureTile`](../../../packages/ui/src/components/signatures/SignatureTile.tsx), which you click or drag onto the page.
- A new signature fits in a box about the size of one signed by hand. See [signature-geometry.ts](../../../packages/ui/src/components/signatures/signature-geometry.ts).

## Walkthrough: tick a radio button

> **TL;DR:** One click, one value for the whole group, one undo step.

1. The page shows. `FormLayer` reads the page's widgets and draws one input for each.
2. The user clicks the second radio button of the group `size`.
3. The input calls `commit` with that widget's export value, for example `M`.
4. `FormLayer` dispatches `setFieldValue`. Its undo remembers the old value, for example `S`.
5. The engine writes the value. PDFium turns `S` off and `M` on.
6. The page's revision goes up. The widgets are read again, and the Fields panel counts one more answer.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why does the engine read a text value back after writing it?

   ::: details Answer

   The field may refuse the text, for example because it is too long. Then the call fails, instead of showing something that is not in the file ([`writeText`](../../../packages/core/src/engine/pdfium-forms.ts#writeText)).

   :::

2. Someone asks whether a signature from this app proves who signed. What do you say?

   ::: details Answer

   No. It is a visible mark without a certificate. It does not prove who made it.

   :::

To practise, do [exercise 11](../exercises#exercise-11).

## Where to look next

- **Primary source:** [PDF specification, 12.7 Interactive Forms](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=438). For what this app does **not** do, [PDF specification, 12.8 Digital Signatures](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=474).
- [Annotations and comments](./annotations) for how a placed signature is moved and deleted.
- [Saving and files](./saving) for what "flatten" does to fields.
- Tests: [forms.test.ts](../../../packages/core/src/engine/forms.test.ts), [core.spec.ts](../../../e2e/core.spec.ts) and [signature-placement.spec.ts](../../../e2e/signature-placement.spec.ts).

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### What a field record holds

> **TL;DR:** One [`FormField`](../../../packages/core/src/forms/form-field.ts#FormField) per widget, with the field's rules and enough about its font to match it on screen.

| Kind                | Input on screen                                                                     | Value                               |
| ------------------- | ----------------------------------------------------------------------------------- | ----------------------------------- |
| `text`              | A text input, or a text area if it has many lines                                   | The text                            |
| `checkbox`, `radio` | [`FormToggle`](../../../packages/ui/src/components/forms/FormToggle.tsx#FormToggle) | The widget's export value, or `Off` |
| `choice`            | [`FormChoice`](../../../packages/ui/src/components/forms/FormChoice.tsx#FormChoice) | The label of the option             |
| `signature`         | Listed, but not filled in by typing                                                 | None                                |
| `button`            | Left out of the Fields panel                                                        | None                                |

### Matching the PDF's font

> **TL;DR:** PDFium draws the value until you click the field. Then the input shows it, in the same place and size, so nothing jumps.

A text input is transparent while nobody uses it. What you see is the page picture, exactly as in the saved file. On focus, the input gets a background and shows its own text. So the two must match:

- [`formFontFace`](../../../packages/ui/src/components/forms/form-text-layout.ts#formFontFace) picks a browser font that looks like the PDF's.
- [`formFontSize`](../../../packages/ui/src/components/forms/form-text-layout.ts#formFontSize) works out the size. In a PDF, size 0 means "fit the box".
- [`formBaselineOffset`](../../../packages/ui/src/components/forms/form-text-layout.ts#formBaselineOffset) moves the text so that it stands on the same line as PDFium's.

### The Fields panel

> **TL;DR:** It lists every field in the document, shows how far you are, and jumps to the next required one.

[`useDocumentFields`](../../../packages/ui/src/components/forms/use-document-fields.ts#useDocumentFields) reads all pages with the same scanner as the Comments panel. [`summarizeFields`](../../../packages/core/src/forms/form-field.ts#summarizeFields) groups widgets by name. [`nextRequiredField`](../../../packages/ui/src/components/forms/field-progress.ts#nextRequiredField) finds where to go next.

Before an export, the app warns about required fields that are still empty.
