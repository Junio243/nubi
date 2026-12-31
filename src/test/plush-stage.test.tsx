import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PlushSceneStage } from "../components/PlushSceneStage";

describe("PlushSceneStage", () => {
  it("maps application moods to the correct studio-rendered WebP assets", () => {
    const cases: Array<[string, string, string]> = [
      ["home", "home", "/plush/home-sanctuary.webp"],
      ["researching", "researching", "/plush/state-researching.webp"],
      ["working", "working", "/plush/state-working.webp"],
      ["coding", "working", "/plush/state-working.webp"],
      ["approval", "approval", "/plush/state-approval.webp"],
      ["done", "celebrating", "/plush/state-celebrating.webp"],
      ["error", "error", "/plush/state-error.webp"],
      ["paused", "resting", "/plush/state-resting.webp"],
    ];

    const { rerender } = render(<PlushSceneStage variant="workspace" mood="home" pt={true} />);
    for (const [mood, expectedState, expectedSrc] of cases) {
      rerender(<PlushSceneStage variant="workspace" mood={mood} pt={true} />);
      const stage = screen.getByTestId("mascot-stage");
      expect(stage).toHaveAttribute("data-companion-state", expectedState);
      const currentImg = stage.querySelector("img.is-current");
      expect(currentImg).toHaveAttribute("src", expectedSrc);
    }
  });

  it("supports accessible click and Enter/Space petting greeting", () => {
    const onPet = vi.fn();
    render(<PlushSceneStage variant="home" mood="home" pt={false} onPet={onPet} />);
    const stage = screen.getByTestId("mascot-stage");
    fireEvent.click(stage);
    expect(stage).toHaveAttribute("data-greeting", "Hi! How can I help today?");
    expect(onPet).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(stage, { key: "Enter" });
    expect(onPet).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(stage, { key: " " });
    expect(onPet).toHaveBeenCalledTimes(3);
  });

  it("respects prefers-reduced-motion", () => {
    const orig = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes("reduced-motion"),
      media: q,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    try {
      render(<PlushSceneStage variant="home" mood="celebrating" pt={true} />);
      expect(screen.getByTestId("mascot-stage")).toHaveClass("is-reduced");
    } finally {
      window.matchMedia = orig;
    }
  });
});
