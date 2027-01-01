import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backNavigation,
  createInitialNavigation,
  navigateTo,
  parseHash,
  routeToHash,
  type NavigationState,
  type Route,
} from "../lib/navigation";

const lookup = (term = "run"): Route => ({ name: "lookup", term });

function back(state: NavigationState) {
  return backNavigation(state);
}

describe("navigation back behavior", () => {
  it("exits only from the Search home screen", () => {
    const initial = createInitialNavigation({ name: "search" });
    expect(back(initial).exit).toBe(true);
  });

  it("unnests a lookup before leaving the Search tab", () => {
    let state = createInitialNavigation({ name: "search" });
    state = navigateTo(state, lookup());

    const fromLookup = back(state);
    expect(fromLookup.exit).toBe(false);
    expect(fromLookup.route).toEqual({ name: "search" });
    expect(back(fromLookup.state).exit).toBe(true);
  });

  it("returns to the previous tab from a tab root", () => {
    let state = createInitialNavigation({ name: "search" });
    state = navigateTo(state, { name: "saved" });

    const fromSaved = back(state);
    expect(fromSaved.exit).toBe(false);
    expect(fromSaved.route).toEqual({ name: "search" });
    expect(back(fromSaved.state).exit).toBe(true);
  });

  it("returns to the lookup that was open before switching tabs", () => {
    let state = createInitialNavigation({ name: "search" });
    state = navigateTo(state, lookup());
    state = navigateTo(state, { name: "settings" });

    const fromSettings = back(state);
    expect(fromSettings.exit).toBe(false);
    expect(fromSettings.route).toEqual(lookup());
    expect(back(fromSettings.state).exit).toBe(false);
    expect(back(fromSettings.state).route).toEqual({ name: "search" });
  });

  it("restores the nested screen of the tab it returns to", () => {
    let state = createInitialNavigation({ name: "search" });
    state = navigateTo(state, { name: "saved" });
    state = navigateTo(state, lookup("bank"));
    state = navigateTo(state, { name: "settings" });

    const fromSettings = back(state);
    expect(fromSettings.route).toEqual(lookup("bank"));

    const fromSaved = back(fromSettings.state);
    expect(fromSaved.route).toEqual({ name: "saved" });

    const fromSavedRoot = back(fromSaved.state);
    expect(fromSavedRoot.route).toEqual({ name: "search" });
  });

  it("unnests Settings install flow one level at a time", () => {
    let state = createInitialNavigation({ name: "search" });
    state = navigateTo(state, { name: "settings" });
    state = navigateTo(state, { name: "install" });

    const fromInstall = back(state);
    expect(fromInstall.route).toEqual({ name: "settings" });

    const fromSettings = back(fromInstall.state);
    expect(fromSettings.route).toEqual({ name: "search" });
  });

  it("returns About to Search when it was opened there", () => {
    let state = createInitialNavigation({ name: "search" });
    state = navigateTo(state, { name: "about" });

    const fromAbout = back(state);
    expect(fromAbout.route).toEqual({ name: "search" });
  });

  it("returns About to the tab it was opened from", () => {
    let state = createInitialNavigation({ name: "settings" });
    state = navigateTo(state, { name: "about" });

    const fromAbout = back(state);
    expect(fromAbout.route).toEqual({ name: "settings" });
  });

  it("treats a direct Settings flow as nested under Settings", () => {
    const state = createInitialNavigation({ name: "install" });

    const fromInstall = back(state);
    expect(fromInstall.route).toEqual({ name: "settings" });

    const fromSettings = back(fromInstall.state);
    expect(fromSettings.route).toEqual({ name: "search" });
  });

  it("resets tab history when an explicit replacement returns home", () => {
    let state = createInitialNavigation({ name: "settings" });
    state = navigateTo(state, { name: "install" });
    state = navigateTo(state, { name: "search" }, { replace: true });

    expect(back(state).exit).toBe(true);
  });

  it("resets a tab to its root when that tab is tapped", () => {
    let state = createInitialNavigation({ name: "search" });
    state = navigateTo(state, { name: "saved" });
    state = navigateTo(state, lookup("bank"));
    state = navigateTo(state, { name: "search" });

    expect(back(state).exit).toBe(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses legacy offline routes safely to search", () => {
    const location = { hash: "" };
    vi.stubGlobal("window", { location });
    location.hash = "#/en/42";
    expect(parseHash()).toEqual({ name: "search" });
    location.hash = "#/downloads";
    expect(parseHash()).toEqual({ name: "search" });
    location.hash = "#/lookup/serendipity";
    expect(parseHash()).toEqual({ name: "lookup", term: "serendipity" });
    expect(routeToHash({ name: "install" })).toBe("#/install");
  });
});
