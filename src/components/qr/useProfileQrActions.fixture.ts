import { afterEach, expect, mock, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { Actor } from "../../types/index.ts";

const localActor = {
  ap_id: "https://local.test/ap/users/alice",
  preferred_username: "alice",
  username: "alice",
  name: "Alice",
} as Actor;
const remoteActor = {
  ap_id: "https://remote.test/ap/users/bob",
  preferred_username: "bob",
  username: "bob@remote.test",
  name: "Bob",
} as Actor;

const fetchActor = mock(async (_id: string): Promise<Actor> => localActor);
const searchRemote = mock(async (_address: string): Promise<Actor[]> => [
  remoteActor,
]);
const follow = mock(async (_apId: string) => ({ status: "pending" }));

mock.module("../../lib/api.ts", () => ({ fetchActor, searchRemote, follow }));
const { useProfileQrActions } = await import("./useProfileQrActions.ts");

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalNavigator = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator",
);
const originalConsoleError = console.error;

function setWindow(host = "local.test", origin = "https://local.test") {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { host, origin } },
  });
}

function setNavigator(value: object) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value,
  });
}

function harness() {
  setWindow();
  return createRoot((dispose) => {
    const [actor, setActor] = createSignal(localActor);
    const actions = useProfileQrActions({ actor, t: (key) => key });
    return { dispose, actor, setActor, actions };
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  fetchActor.mockClear();
  fetchActor.mockImplementation(async () => localActor);
  searchRemote.mockClear();
  searchRemote.mockImplementation(async () => [remoteActor]);
  follow.mockClear();
  follow.mockImplementation(async () => ({ status: "pending" }));
  console.error = originalConsoleError;
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
  if (originalNavigator) {
    Object.defineProperty(globalThis, "navigator", originalNavigator);
  } else {
    Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("QR URL and local lookup retain the captured host and AP ID route", async () => {
  const h = harness();
  expect(h.actions.qrUrl()).toBe(
    "https://local.test/profile/https%3A%2F%2Flocal.test%2Fap%2Fusers%2Falice#alice",
  );
  h.setActor(remoteActor);
  expect(h.actions.qrUrl()).toBe(
    "https://local.test/profile/https%3A%2F%2Fremote.test%2Fap%2Fusers%2Fbob#bob",
  );
  setWindow("other.test", "https://other.test");
  await h.actions.resolveDecodedText(
    "https://local.test/profile/https%3A%2F%2Flocal.test%2Fap%2Fusers%2Falice#different",
  );
  expect(fetchActor).toHaveBeenCalledWith(localActor.ap_id);
  expect(searchRemote).not.toHaveBeenCalled();
  expect(h.actions.scanResult()).toBe(localActor);
  expect(h.actions.lookingUp()).toBe(false);
  h.dispose();
});

test("remote hash chooses WebFinger and first result, with distinct empty state", async () => {
  const h = harness();
  await h.actions.resolveDecodedText(
    "https://remote.test/profile/opaque#bob%40handle",
  );
  expect(searchRemote).toHaveBeenCalledWith("@bob@handle@remote.test");
  expect(h.actions.scanResult()).toBe(remoteActor);
  h.actions.resetScanState();
  searchRemote.mockImplementationOnce(async () => []);
  await h.actions.resolveDecodedText("https://remote.test/profile/opaque#bob");
  expect(h.actions.scanResult()).toBeNull();
  expect(h.actions.scanError()).toBe("qr.userNotFound");
  h.dispose();
});

test("invalid route, missing remote hash and malformed URI retain invalid-code error", async () => {
  const h = harness();
  console.error = () => undefined;
  await h.actions.resolveDecodedText("https://local.test/other/path#alice");
  expect(h.actions.scanError()).toBe("qr.invalidCode");
  expect(h.actions.lookingUp()).toBe(false);
  h.actions.resetScanState();
  await h.actions.resolveDecodedText("https://remote.test/profile/opaque");
  expect(h.actions.scanError()).toBe("qr.invalidCode");
  h.actions.resetScanState();
  await h.actions.resolveDecodedText("not a URL");
  expect(h.actions.scanError()).toBe("qr.invalidCode");
  expect(fetchActor).not.toHaveBeenCalled();
  expect(searchRemote).not.toHaveBeenCalled();
  h.dispose();
});

test("lookup failure and an old result after reset retain existing settlement", async () => {
  const h = harness();
  console.error = () => undefined;
  fetchActor.mockImplementationOnce(async () => {
    throw new Error("offline");
  });
  await h.actions.resolveDecodedText("https://local.test/profile/alice");
  expect(h.actions.scanError()).toBe("qr.lookupFailed");
  h.actions.resetScanState();
  const pending = deferred<Actor>();
  fetchActor.mockImplementationOnce(async () => pending.promise);
  const request = h.actions.resolveDecodedText(
    "https://local.test/profile/alice",
  );
  expect(h.actions.lookingUp()).toBe(true);
  h.actions.resetScanState();
  pending.resolve(localActor);
  await request;
  expect(h.actions.scanResult()).toBe(localActor);
  expect(h.actions.lookingUp()).toBe(false);
  h.dispose();
});

test("remote lookup and follow errors keep their distinct messages and retry", async () => {
  const h = harness();
  console.error = () => undefined;
  searchRemote.mockImplementationOnce(async () => {
    throw new Error("offline");
  });
  await h.actions.resolveDecodedText("https://remote.test/profile/opaque#bob");
  expect(h.actions.scanError()).toBe("qr.lookupFailed");
  h.actions.resetScanState();
  await h.actions.resolveDecodedText("https://remote.test/profile/opaque#bob");
  follow.mockImplementationOnce(async () => {
    throw new Error("refused");
  });
  await h.actions.handleFollow();
  expect(h.actions.scanError()).toBe("qr.followFailed");
  expect(h.actions.following()).toBe(false);
  await h.actions.handleFollow();
  expect(h.actions.followPending()).toBe(true);
  h.dispose();
});

test("follow keeps duplicate lock, pending status, and retry after reset", async () => {
  const h = harness();
  await h.actions.resolveDecodedText("https://remote.test/profile/opaque#bob");
  const pending = deferred<{ status: string }>();
  follow.mockImplementationOnce(async () => pending.promise);
  const first = h.actions.handleFollow();
  const duplicate = h.actions.handleFollow();
  expect(follow).toHaveBeenCalledTimes(1);
  expect(follow).toHaveBeenCalledWith(remoteActor.ap_id);
  expect(h.actions.following()).toBe(true);
  pending.resolve({ status: "pending" });
  await Promise.all([first, duplicate]);
  expect(h.actions.followPending()).toBe(true);
  expect(h.actions.followSuccess()).toBe(false);
  h.actions.resetScanState();
  await h.actions.resolveDecodedText("https://remote.test/profile/opaque#bob");
  follow.mockImplementationOnce(async () => ({ status: "following" }));
  await h.actions.handleFollow();
  expect(h.actions.followSuccess()).toBe(true);
  h.dispose();
});

test("native share and clipboard fallback keep URL, copy notice and failure", async () => {
  const h = harness();
  const share = mock(async (_details: ShareData) => undefined);
  setNavigator({ share });
  await h.actions.handleShare();
  expect(share).toHaveBeenCalledWith({
    title: "Alice's profile",
    url: h.actions.qrUrl(),
  });
  const writeText = mock(async (_value: string) => undefined);
  setNavigator({ clipboard: { writeText } });
  await h.actions.handleShare();
  await Promise.resolve();
  expect(writeText).toHaveBeenCalledWith(h.actions.qrUrl());
  expect(h.actions.copyStatus()).toBe("settings.linkCopied");
  writeText.mockImplementationOnce(async () => {
    throw new Error("denied");
  });
  await h.actions.handleShare();
  await Promise.resolve();
  expect(h.actions.copyStatus()).toBe("common.error");
  setNavigator({});
  await h.actions.handleShare();
  await Promise.resolve();
  expect(h.actions.copyStatus()).toBe("common.error");
  h.dispose();
});
