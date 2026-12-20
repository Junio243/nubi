import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MessageContent } from "../components/MessageContent";

describe("MessageContent", () => {
  it("renders the markdown agents actually write", () => {
    const { container } = render(
      <MessageContent
        content={
          "## Plano da semana\n\n- **primeiro** passo\n- segundo passo com `cargo test`\n\n1. revisar\n2. publicar\n\n> citação importante\n\n```rust\nfn main() {}\n```\n\nVeja a [documentação](https://exemplo.com/docs)."
        }
      />
    );

    expect(container.querySelector("h2")?.textContent).toBe("Plano da semana");
    expect(container.querySelector("ul li strong")?.textContent).toBe("primeiro");
    expect(container.querySelector("ul li code")?.textContent).toBe("cargo test");
    expect([...container.querySelectorAll("ol li")].map((li) => li.textContent)).toEqual([
      "revisar",
      "publicar",
    ]);
    expect(container.querySelector("blockquote")?.textContent).toBe("citação importante");
    expect(container.querySelector("pre code")?.textContent).toBe("fn main() {}");
    expect(container.querySelector("a")).toHaveAttribute("href", "https://exemplo.com/docs");
    expect(container.querySelector("a")).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("never turns model output into markup", () => {
    const { container } = render(
      <MessageContent content={'<img src=x onerror="alert(1)"><script>alert(2)</script> [clique](javascript:alert(3))'} />
    );

    expect(container.querySelector("img, script, iframe")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("<script>alert(2)</script>");
  });

  it("keeps a code block verbatim, even when it is never closed", () => {
    const { container } = render(
      <MessageContent content={"Antes\n\n```md\n# não é título\n- não é lista\n**não é negrito**"} />
    );

    expect(container.querySelector("pre code")?.textContent).toBe(
      "# não é título\n- não é lista\n**não é negrito**"
    );
    expect(container.querySelector("h1, h2, h3, ul, strong")).toBeNull();
    expect(container.textContent?.startsWith("Antes")).toBe(true);
  });

  it("folds soft line breaks and tolerates Windows line endings", () => {
    const { container } = render(<MessageContent content={"primeira linha\r\nsegunda linha\r\n\r\noutro parágrafo"} />);

    const paragraphs = [...container.querySelectorAll("p")].map((p) => p.textContent);
    expect(paragraphs).toEqual(["primeira linha segunda linha", "outro parágrafo"]);
  });

  it("does not spend work on text it already rendered", () => {
    const { container, rerender } = render(<MessageContent content="mesma **coisa**" />);
    const before = container.querySelector("p");
    rerender(<MessageContent content="mesma **coisa**" />);
    // Same props: the component is skipped and the very same DOM node is kept.
    expect(container.querySelector("p")).toBe(before);
    rerender(<MessageContent content="outra **coisa**" />);
    expect(container.querySelector("p")?.textContent).toBe("outra coisa");
  });
});
