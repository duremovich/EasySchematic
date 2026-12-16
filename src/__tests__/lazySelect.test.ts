import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LazySelect from "../components/LazySelect";

describe("LazySelect", () => {
  it("builds only the current option until it is reached", () => {
    let built = 0;
    const html = renderToStaticMarkup(createElement(LazySelect, {
      value: "bnc",
      selectedLabel: "BNC",
      options: () => { built++; return createElement("option", { value: "other" }, "Other"); },
      onChange: () => {},
    }));
    expect(built).toBe(0);
    expect(html).toBe('<select><option value="bnc" selected="">BNC</option></select>');
  });
});
