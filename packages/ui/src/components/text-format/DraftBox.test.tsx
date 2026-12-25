import { expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { draftTransform } from "./draft-transform";
import { DraftBox } from "./DraftBox";

it.each(["Dean List 7 times recipient", "Dean", ""])(
  "keeps the size of the source line while displaying %j",
  (draft) => {
    const markup = renderToStaticMarkup(
      <DraftBox width={283} height={24}>
        <span contentEditable suppressContentEditableWarning>
          {draft}
        </span>
      </DraftBox>,
    );
    expect(markup).toContain("min-width:283px");
    expect(markup).toContain("min-height:24px");
  },
);

it("rotates about the opened box's centre when only rotation is set", () => {
  expect(draftTransform(100, 20, 1, 90)).toEqual({
    transform: "translate(50px, 10px) rotate(90deg) translate(-50px, -10px)",
    origin: "0 0",
  });
  expect(draftTransform(100, 20, 1, 0)).toBeUndefined();
});

it("scales down and rotates about the inflated centre when inflated", () => {
  expect(draftTransform(100, 20, 2, 90)).toEqual({
    transform: "scale(0.5) translate(100px, 20px) rotate(90deg) translate(-100px, -20px)",
    origin: "0 0",
  });
  expect(draftTransform(100, 20, 2, 0)).toEqual({ transform: "scale(0.5)", origin: "0 0" });
});
