import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "./App";

afterEach(cleanup);

describe("App", () => {
  it("renders the 1LetterBox application shell", async () => {
    render(<App />);
    expect(
      await screen.findByRole("button", { name: "1LetterBox" }),
    ).toBeDefined();
  });
});
