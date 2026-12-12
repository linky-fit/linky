import type { FetchedMuteList } from "@linky-fit/linkstr";
import { linkstrCommands } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import { reportAppLog } from "../../inspector/appLog";
import { adoptMuteList, toMuteListChanges } from "../../lib/blockList";
import { keepRead, platformAtom } from "../platform";
const MAX_PUBLISH_ROUNDS = 3;
const logMuteMerge = (
  tag: string,
  summary: string,
  remote: FetchedMuteList | null,
  merge: ReturnType<typeof adoptMuteList>,
) =>
  reportAppLog({
    tag,
    summary,
    links: remote === null ? {} : { wrap: [remote.eventId] },
    payload: {
      listCreatedAt: remote?.createdAt ?? null,
      added: merge.added,
      removed: merge.removed,
      blocked: merge.blockList.length,
      publish: merge.publish,
    },
  });
export const syncMuteListAtom = keepRead((get) => {
  const { fetchOwnMuteList, publishMuteList } = linkstrCommands(get.registry);
  const { kv } = get(platformAtom);
  const mergeOnce = async (
    mayPublish: boolean,
  ): Promise<"unknown" | "merged" | "published"> => {
    const fetched = await fetchOwnMuteList();
    if (Exit.isFailure(fetched)) return "unknown";
    const remote = fetched.value;
    const merge = adoptMuteList(kv, remote);
    logMuteMerge(
      "blockList.muteListMerged",
      `Mute list merged: ${merge.added.length} blocked, ${merge.removed.length} unblocked${merge.publish ? ", republishing" : ""}`,
      remote,
      merge,
    );
    if (!merge.publish || !mayPublish) return "merged";
    const published = await publishMuteList(merge.blockList, {
      changes: toMuteListChanges(merge.changes),
      ...(remote === null ? {} : { replaces: remote.createdAt }),
    });
    return Exit.isSuccess(published) ? "published" : "merged";
  };
  const sync = async (): Promise<boolean> => {
    const first = await mergeOnce(true);
    let outcome = first;
    for (let r = 1; outcome === "published" && r <= MAX_PUBLISH_ROUNDS; r += 1)
      outcome = await mergeOnce(r < MAX_PUBLISH_ROUNDS);
    return first !== "unknown";
  };
  let queue: Promise<boolean> = Promise.resolve(false);
  return (): Promise<boolean> => {
    queue = queue.then(sync);
    return queue;
  };
});
export const mergeWatchedMuteListAtom = keepRead((get) => {
  const syncMuteList = get(syncMuteListAtom);
  const { kv } = get(platformAtom);
  return (remote: FetchedMuteList): void => {
    const merge = adoptMuteList(kv, remote);
    logMuteMerge(
      "blockList.muteListReceived",
      `Newer mute list received: ${merge.added.length} blocked, ${merge.removed.length} unblocked${merge.publish ? ", syncing" : ""}`,
      remote,
      merge,
    );
    if (merge.publish) void syncMuteList();
  };
});
