// The code patterns against verification mails in many shapes and the nine
// languages (#113). A sample that fails here is a code an agent would miss.
import { describe, expect, it } from "vitest";
import { VERIFICATION_SAMPLES } from "../../../test/fixtures/verification-mails";
import { findCode, hideValues, HIDDEN } from "./extract-codes";
import { htmlToText } from "./mail-content";

describe("findCode on verification mail samples", () => {
  for (const sample of VERIFICATION_SAMPLES) {
    it(`finds the code: ${sample.name}`, () => {
      const text =
        sample.html === true ? htmlToText(sample.body).text : sample.body;
      const all = `${sample.subject}\n${text}`;
      const found = findCode(all);
      expect(found?.value).toBe(sample.code);
      // The code as written is hidden from what agents read.
      expect(hideValues(all, [found?.written ?? ""])).toContain(HIDDEN);
    });
  }
});
