// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** The Windows app's side. The website's is in e2e/about.spec.ts. */
const native = { checkForUpdate: vi.fn(), installUpdate: vi.fn() };
vi.mock("../src/platform.ts", () => ({ native, can: () => true, appVersion: "0.1.0" }));

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { UpdateCheck } = await import("../src/update-button.tsx");
  document.body.innerHTML = "<div></div>";
  act(() => createRoot(document.querySelector("div")!).render(<UpdateCheck />));
});
afterEach(() => vi.unstubAllGlobals());

const button = () => document.querySelector("button")!;
const press = () => act(async () => button().click());
const status = () => document.querySelector("[role=status]")!.textContent;

test("the Windows app finds a newer release and installs it", async () => {
  native.checkForUpdate.mockResolvedValue("0.2.0");
  await press();
  expect(status()).toBe("Version 0.2.0 is ready.");
  expect(native.installUpdate).not.toHaveBeenCalled();

  native.installUpdate.mockReturnValue(new Promise(() => {}));
  expect(button().textContent).toBe("Install 0.2.0 and restart");
  await press();
  expect(native.installUpdate).toHaveBeenCalledOnce();
  expect(button().disabled).toBe(true);
});

test("it says when nothing is newer, and when checking fails", async () => {
  native.checkForUpdate.mockResolvedValue(null);
  await press();
  expect(status()).toBe("You have the newest version.");
  native.checkForUpdate.mockRejectedValue("GitHub could not be reached");
  await press();
  expect(status()).toContain("Could not check");
});

test("a failed installation is explained and can be tried again", async () => {
  native.checkForUpdate.mockResolvedValue("0.2.0");
  native.installUpdate.mockRejectedValue("the downloaded installer is damaged");
  await press();
  await press();
  expect(status()).toBe("The update did not work: the downloaded installer is damaged.");
  await press();
  expect(native.installUpdate).toHaveBeenCalledTimes(2);
});
