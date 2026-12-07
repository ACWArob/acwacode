import { describe, expect, it } from "vite-plus/test";

import { speechContextTerms } from "./speechContext.logic";

describe("speechContextTerms", () => {
  it("keeps names, identifiers, and subject words, most frequent first", () => {
    const terms = speechContextTerms({
      title: "Linear algebra review",
      messages: [
        { text: "Find the eigenvalues of the matrix. Use Gaussian elimination first." },
        {
          text: "The eigenvalues are 2 and 3. Something important: check with NumPy, not `np.linalg.eig`.",
        },
        { text: "See https://example.com/Docs and src/Matrix.ts\n```py\nimport Torch\n```" },
        { text: "Eigenvalues again, plus the H1-2 robot and an FFT." },
        { text: "check my work on page 1" },
        { text: "The provider could not start.\n\n| Step | Result |\n| Read | done |" },
      ],
    });
    expect(terms[0]).toBe("Linear algebra review");
    expect(terms[1]).toBe("eigenvalues");
    expect(terms).toEqual(
      expect.arrayContaining(["Gaussian", "elimination", "NumPy", "H1-2", "FFT"]),
    );
    for (const plain of [
      "Find",
      "Something",
      "important",
      "Torch",
      "Docs",
      "Matrix",
      "The",
      "Read",
    ])
      expect(terms).not.toContain(plain);
  });

  it("caps the list and reads only the latest messages", () => {
    const messages = Array.from({ length: 40 }, (_, index) => ({ text: `Term${index} here.` }));
    const terms = speechContextTerms({ messages });
    expect(terms).toHaveLength(8);
    expect(terms[0]).toBe("Term32");
    const many = speechContextTerms({
      messages: [{ text: Array.from({ length: 60 }, (_, index) => `Name${index}`).join(" ") }],
    });
    expect(many).toHaveLength(24);
  });
});
