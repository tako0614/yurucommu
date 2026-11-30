import { describe, expect, test } from "bun:test";
import { createStore } from "jotai/vanilla";
import {
  backHeaderOnScreenAtom,
  changeMountedBackHeaderCountAtom,
  changeMountedComposeAsideCountAtom,
  changeMountedConversationCountAtom,
  composeAsideOnScreenAtom,
  conversationOnScreenAtom,
} from "../../atoms/shell.ts";
import { hasOwnBackHeader } from "./routeChrome.ts";

describe("hasOwnBackHeader", () => {
  test("screens with their own back button", () => {
    for (const path of [
      "/post/https%3A%2F%2Fexample.com%2Fap%2Fobjects%2F1",
      "/profile/https%3A%2F%2Fexample.com%2Fap%2Fusers%2Fakari",
      "/groups/kissa-builders",
      "/friends",
      "/friends/list",
      "/friends/",
      "/friends/list/",
      "/groups/kissa-builders/",
    ]) {
      expect(hasOwnBackHeader(path)).toBe(true);
    }
  });

  test("top-level screens keep the avatar bar", () => {
    for (const path of [
      "/",
      "/profile",
      "/users/you",
      "/search",
      "/notifications",
      "/bookmarks",
      "/settings",
      // An open conversation is detected from the panel, not the URL.
      "/dm",
      "/dm/abc",
      // Redirects to the conversation; shows no back button of its own.
      "/groups/kissa-builders/chat",
      // Unknown paths render the not-found page, which has no back button.
      "/friends/unknown",
    ]) {
      expect(hasOwnBackHeader(path)).toBe(false);
    }
  });
});

test("mounted conversations affect only their own app shell", () => {
  const shell = createStore();
  const otherShell = createStore();

  shell.set(changeMountedConversationCountAtom, -1);
  shell.set(changeMountedConversationCountAtom, 1);
  expect(shell.get(conversationOnScreenAtom)).toBe(true);
  expect(otherShell.get(conversationOnScreenAtom)).toBe(false);

  shell.set(changeMountedConversationCountAtom, 1);
  shell.set(changeMountedConversationCountAtom, -1);
  expect(shell.get(conversationOnScreenAtom)).toBe(true);

  shell.set(changeMountedConversationCountAtom, -1);
  expect(shell.get(conversationOnScreenAtom)).toBe(false);
});

test("overlapping back headers suppress only their own app shell avatar", () => {
  const shell = createStore();
  const otherShell = createStore();

  shell.set(changeMountedBackHeaderCountAtom, -1);
  shell.set(changeMountedBackHeaderCountAtom, 1);
  expect(shell.get(backHeaderOnScreenAtom)).toBe(true);
  expect(otherShell.get(backHeaderOnScreenAtom)).toBe(false);
  expect(shell.get(conversationOnScreenAtom)).toBe(false);

  shell.set(changeMountedBackHeaderCountAtom, 1);
  shell.set(changeMountedBackHeaderCountAtom, -1);
  expect(shell.get(backHeaderOnScreenAtom)).toBe(true);

  shell.set(changeMountedBackHeaderCountAtom, -1);
  expect(shell.get(backHeaderOnScreenAtom)).toBe(false);
});

test("overlapping compose aside branches affect only their own app shell", () => {
  const shell = createStore();
  const otherShell = createStore();

  shell.set(changeMountedComposeAsideCountAtom, -1);
  shell.set(changeMountedComposeAsideCountAtom, 1);
  expect(shell.get(composeAsideOnScreenAtom)).toBe(true);
  expect(otherShell.get(composeAsideOnScreenAtom)).toBe(false);

  shell.set(changeMountedComposeAsideCountAtom, 1);
  shell.set(changeMountedComposeAsideCountAtom, -1);
  expect(shell.get(composeAsideOnScreenAtom)).toBe(true);

  shell.set(changeMountedComposeAsideCountAtom, -1);
  expect(shell.get(composeAsideOnScreenAtom)).toBe(false);
});
