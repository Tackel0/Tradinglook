// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChallengeView } from "@/components/ChallengeView";
import { useChallengeStore } from "@/stores/useChallengeStore";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

beforeEach(() => {
  vi.useFakeTimers();
  useChallengeStore.setState({ hydrated: true, refresh: async () => null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useChallengeStore.setState(useChallengeStore.getInitialState(), true);
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

it("offers a selectable link after clipboard denial and clears it on a successful retry", async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  render(<ChallengeView />);
  const button = screen.getByText("Link teilen");
  await act(async () => { fireEvent.click(button); });
  const url = `${window.location.origin}/challenge`;
  expect(screen.getByDisplayValue(url).hasAttribute("readonly")).toBe(true);
  await act(async () => { fireEvent.click(button); });
  expect(writeText).toHaveBeenLastCalledWith(url);
  expect(screen.queryByDisplayValue(url)).toBeNull();
  expect(screen.getByText("Link kopiert")).toBeTruthy();
});

it("restarts the full confirmation period after a repeated copy", async () => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
  render(<ChallengeView />);
  const button = screen.getByText("Link teilen");
  await act(async () => { fireEvent.click(button); });
  act(() => vi.advanceTimersByTime(1500));
  await act(async () => { fireEvent.click(button); });
  act(() => vi.advanceTimersByTime(2199));
  expect(screen.getByText("Link kopiert")).toBeTruthy();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByText("Link teilen")).toBeTruthy();
});
