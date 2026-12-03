import { expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { Notification } from "../types/index.ts";
import { setYurucommuApiTransportResolver } from "../lib/api.ts";
import { getApiTransport } from "../lib/plugin.ts";
import { useNotificationList } from "./useNotificationList.ts";

function notification(
  id: string,
  createdAt: string,
  read = false,
): Notification {
  return {
    id,
    type: "mention",
    actor: {
      ap_id: `https://example.test/users/${id}`,
      username: id,
      preferred_username: id,
      name: null,
      icon_url: null,
    },
    object_ap_id: null,
    read,
    created_at: createdAt,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const archiveAllPath = "/api/notifications/archive/all";

function holdArchiveAll() {
  const originalFetch = globalThis.fetch;
  const response = deferred<Response>();
  globalThis.fetch = ((input, init) => {
    expect(new URL(String(input), "https://example.test").pathname).toBe(
      archiveAllPath,
    );
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("{}");
    return response.promise;
  }) as typeof fetch;
  return {
    succeed: () => response.resolve(Response.json({ archived_count: 1 })),
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

const page = (...rows: Notification[]) => ({
  notifications: rows,
  hasMore: false,
  nextCursor: null,
});

function harness(
  readNotifications: (options: Record<string, unknown>) => Promise<unknown>,
  markRead: (ids: string[]) => Promise<void> = async () => {},
) {
  const [filter, setFilter] = createSignal<
    "all" | "follow" | "like" | "announce" | "mention" | "reply"
  >("all");
  const [archived, setArchived] = createSignal(false);
  const [actor, setActor] = createSignal<{ ap_id: string } | null>({
    ap_id: "https://example.test/users/alice",
  });
  const [authEpoch, setAuthEpoch] = createSignal(1);
  const [hostedUser, setHostedUser] = createSignal<{ id: string } | null>(null);
  const [logoutBusy] = createSignal(false);
  const [instance] = createSignal("example.test");
  let dispose!: () => void;
  const owner = createRoot((release) => {
    dispose = release;
    return useNotificationList({
      filter,
      archived,
      refreshUnread: () => {},
      onError: () => {},
      t: (key) => key,
      auth: { actor, authEpoch, hostedUser, logoutBusy, instance },
      readNotifications: readNotifications as never,
      markRead: markRead as never,
    });
  });
  return {
    owner,
    setFilter,
    setArchived,
    setActor,
    setAuthEpoch,
    dispose,
  };
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

test("initial read keeps the list when mark-read fails; archived reads skip ACK", async () => {
  const requests: Record<string, unknown>[] = [];
  const firstAck = deferred<void>();
  const a = notification("inbox", "2026-11-30T10:00:00Z");
  const b = notification("archived", "2026-11-30T09:00:00Z");
  let ackCalls = 0;
  const h = harness(
    async (options) => {
      requests.push(options);
      return requests.length === 1 ? page(a) : page(b);
    },
    async () => {
      ackCalls++;
      if (ackCalls === 1) await firstAck.promise;
    },
  );
  try {
    await settle();
    expect(h.owner.notifications()).toEqual([a]);
    expect(requests[0]).toEqual({ type: undefined, archived: false });
    expect(h.owner.loading()).toBe(true);
    firstAck.reject(new Error("offline"));
    await settle();
    expect(h.owner.notifications()).toEqual([a]);
    expect(h.owner.loadError()).toBeNull();
    expect(h.owner.loading()).toBe(false);

    h.setArchived(true);
    await settle();
    expect(requests[1]).toEqual({ type: undefined, archived: true });
    expect(h.owner.notifications()).toEqual([b]);
    expect(ackCalls).toBe(1);

    h.setFilter("follow");
    await settle();
    expect(requests[2]).toEqual({ type: "follow", archived: true });
  } finally {
    h.dispose();
  }
});

test("older pages use the opaque cursor, dedupe, and ACK only newly fetched unread rows", async () => {
  const requests: Record<string, unknown>[] = [];
  const acked: string[][] = [];
  const newest = notification("newest", "2026-11-30T10:00:00Z", true);
  const overlap = notification("newest", "2026-11-30T10:00:00Z", true);
  const older = notification("older", "2026-11-30T09:00:00Z");
  const h = harness(
    async (options) => {
      requests.push(options);
      if (requests.length === 1) {
        return {
          notifications: [newest],
          hasMore: true,
          nextCursor: "opaque:cursor",
        };
      }
      return {
        notifications: [overlap, older],
        hasMore: false,
        nextCursor: null,
      };
    },
    async (ids) => {
      acked.push(ids);
    },
  );
  try {
    await settle();
    await h.owner.loadOlder();
    expect(requests[1]).toEqual({
      type: undefined,
      before: "opaque:cursor",
      archived: false,
    });
    expect(h.owner.notifications().map((row) => row.id)).toEqual([
      "newest",
      "older",
    ]);
    expect(acked).toEqual([["older"]]);
    expect(h.owner.notifications()[1]?.read).toBe(true);
    expect(h.owner.hasMoreOlder()).toBe(false);
    expect(h.owner.nextCursor()).toBeNull();
  } finally {
    h.dispose();
  }
});

test("in-place refresh keeps strictly older loaded pages and reads only the new page", async () => {
  const requests: Record<string, unknown>[] = [];
  const acked: string[][] = [];
  const newest = notification("newest", "2026-11-30T10:00:00Z", true);
  const older = notification("older", "2026-11-30T09:00:00Z", false);
  const refreshed = notification("newer", "2026-11-30T11:00:00Z");
  const h = harness(
    async (options) => {
      requests.push(options);
      if (requests.length === 1) {
        return { notifications: [newest], hasMore: true, nextCursor: "next" };
      }
      if (requests.length === 2) {
        return { notifications: [older], hasMore: false, nextCursor: null };
      }
      return page(refreshed);
    },
    async (ids) => {
      acked.push(ids);
    },
  );
  try {
    await settle();
    await h.owner.loadOlder();
    await h.owner.refreshInPlace();
    expect(requests).toHaveLength(3);
    expect(h.owner.notifications().map((row) => row.id)).toEqual([
      "newer",
      "newest",
      "older",
    ]);
    expect(acked).toEqual([["older"], ["newer"]]);
    expect(h.owner.notifications()[1]?.read).toBe(true);
  } finally {
    h.dispose();
  }
});

test("auth epoch changes fence an older initial response and its ACK", async () => {
  const oldRead = deferred<unknown>();
  const requests: Record<string, unknown>[] = [];
  const acked: string[][] = [];
  const fresh = notification("fresh", "2026-11-30T11:00:00Z", true);
  const old = notification("old", "2026-11-30T10:00:00Z");
  const h = harness(
    async (options) => {
      requests.push(options);
      return requests.length === 1 ? oldRead.promise : page(fresh);
    },
    async (ids) => {
      acked.push(ids);
    },
  );
  try {
    await settle();
    h.setAuthEpoch(2);
    await settle();
    oldRead.resolve(page(old));
    await settle();
    expect(requests).toHaveLength(2);
    expect(h.owner.notifications()).toEqual([fresh]);
    expect(acked).toEqual([]);
  } finally {
    h.dispose();
  }
});

test("an archive invalidation retires a pending in-place refresh", async () => {
  const refresh = deferred<unknown>();
  let requests = 0;
  const existing = notification("existing", "2026-11-30T10:00:00Z", true);
  const stale = notification("stale-refresh", "2026-11-30T11:00:00Z", true);
  const h = harness(async () => {
    requests++;
    return requests === 1 ? page(existing) : refresh.promise;
  });
  const response = holdArchiveAll();
  try {
    await settle();
    const pendingRefresh = h.owner.refreshInPlace();
    const archive = h.owner.handleArchiveAll();
    expect(h.owner.notificationMutationPending()).toBe(true);
    refresh.resolve(page(stale));
    await pendingRefresh;
    expect(h.owner.notifications()).toEqual([existing]);
    response.succeed();
    await archive;
    expect(h.owner.notifications()).toEqual([]);
    expect(h.owner.notificationMutationPending()).toBe(false);
  } finally {
    h.dispose();
    response.restore();
  }
});

test("notification scope compares both ordered URLs and propagates resolver failures", async () => {
  const listPath = "/api/notifications";
  const readPath = "/api/notifications/read";
  const calls: string[] = [];
  let listOrigin = "https://example.test";
  let readOrigin = listOrigin;
  let failReadResolution = false;
  const transport = {
    credentials: "include" as const,
    getAuthHeaders: () => ({}),
    resolveUrl(path: string) {
      calls.push(path);
      if (path === readPath && failReadResolution)
        throw new Error("read destination is unavailable");
      return (path === listPath ? listOrigin : readOrigin) + path;
    },
  };
  let activeTransport = transport;
  setYurucommuApiTransportResolver(() => {
    calls.push("transport");
    return activeTransport;
  });
  const existing = notification("existing", "2026-11-30T10:00:00Z", true);
  const fullCheck = ["transport", listPath, readPath];

  async function checkSettlement(
    moveScope: () => void,
    expectedCalls: string[],
    error?: string,
  ) {
    const h = harness(async () => page(existing));
    const response = holdArchiveAll();
    try {
      await settle();
      calls.length = 0;
      const archive = h.owner.handleArchiveAll();
      // Capture the attempt, then verify both scopes before requesting the write.
      expect(calls).toEqual([
        ...fullCheck,
        ...fullCheck,
        ...fullCheck,
        "transport",
        archiveAllPath,
      ]);
      calls.length = 0;
      moveScope();
      response.succeed();
      if (error) await expect(archive).rejects.toThrow(error);
      else await archive;

      expect(calls).toEqual(expectedCalls);
      expect(h.owner.notifications()).toEqual([existing]);
    } finally {
      h.dispose();
      response.restore();
      activeTransport = transport;
      listOrigin = "https://example.test";
      readOrigin = listOrigin;
      failReadResolution = false;
    }
  }

  try {
    await checkSettlement(() => {
      activeTransport = { ...transport };
    }, ["transport", "transport"]);
    await checkSettlement(() => {
      readOrigin = "https://changed-read.example.test";
    }, [...fullCheck, ...fullCheck]);
    await checkSettlement(() => {
      listOrigin = "https://changed-list.example.test";
      failReadResolution = true;
    }, ["transport", listPath, "transport", listPath]);
    await checkSettlement(
      () => {
        failReadResolution = true;
      },
      [...fullCheck, ...fullCheck, ...fullCheck],
      "read destination is unavailable",
    );

    const h = harness(async () => page(existing));
    try {
      await settle();
      calls.length = 0;
      failReadResolution = true;
      await expect(h.owner.handleArchiveAll()).rejects.toThrow(
        "read destination is unavailable",
      );
      expect(calls).toEqual(fullCheck);
    } finally {
      h.dispose();
    }
  } finally {
    setYurucommuApiTransportResolver(getApiTransport);
  }
});
