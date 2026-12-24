(function exportFolderSyncFlow(root, factory) {
  const flow = factory();
  if (typeof module === "object" && module.exports) module.exports = flow;
  root.CovalentFolderSyncFlow = flow;
})(typeof globalThis === "object" ? globalThis : this, function createFolderSyncFlow() {
  "use strict";

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const NIL_UUID = "00000000-0000-0000-0000-000000000000";
  const STORAGE_PREFIX = "covalent.folder-offer.v1.";
  const SETTINGS_STORAGE_PREFIX = "covalent.folder-settings.v1.";
  const RUN_STORAGE_PREFIX = "covalent.folder-run.v1.";
  const MAX_COLLECTION = 1024;
  const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
  const MAX_STORAGE_BYTES = 4096;
  const LIFECYCLES = new Set(["stopped", "running", "stillStopping", "needsAttention", "initialScanning"]);
  const AVAILABILITY = new Set(["available", "notPackaged", "needsAttention"]);
  const FRESHNESS = new Set(["neverObserved", "fresh", "stale"]);
  const CONNECTION_STATES = new Set(["unknown", "connected", "disconnected", "paused"]);
  const PHASES = new Set(["offered", "awaitingCommit", "ready", "paused", "removed"]);
  const HEALTH_STATES = new Set([
    "starting", "idle", "scanning", "scan-waiting", "sync-waiting", "sync-preparing",
    "syncing", "cleaning", "clean-waiting", "error",
  ]);
  const ISSUES = new Set([
    "installation", "folderAccess", "journal", "workerLaunch", "workerHealth",
    "workerStop", "peerRevocation", "initialScan",
  ]);
  const RUN_PHASES = new Set(["preparing", "running", "succeeded", "incomplete", "interrupted", "cancelled"]);
  const RUN_RESULTS = new Set(["pending", "succeeded", "failed", "timedOut", "interrupted", "cancelled"]);

  function guidance(message) {
    const error = new Error("folder sync guidance");
    error.covalentGuidance = message;
    return error;
  }

  function object(value, message) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw guidance(message);
    return value;
  }

  function string(value, maximum, message, allowEmpty = false) {
    if (typeof value !== "string" || value.length > maximum || (!allowEmpty && value.trim().length === 0)) {
      throw guidance(message);
    }
    return value;
  }

  function uuid(value, message = "This server returned an invalid folder identifier.") {
    if (typeof value !== "string" || !UUID.test(value)) throw guidance(message);
    return value.toLowerCase();
  }

  function unsigned(value, message) {
    if (!Number.isSafeInteger(value) || value < 0) throw guidance(message);
    return value;
  }

  function boundedArray(value, message) {
    if (!Array.isArray(value) || value.length > MAX_COLLECTION) throw guidance(message);
    return value;
  }

  function exactKeys(value, keys, message) {
    if (Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
      throw guidance(message);
    }
  }

  async function readJson(response) {
    const limit = response.ok ? MAX_RESPONSE_BYTES : 8192;
    const invalid = () => guidance("This server returned a folder response this console cannot safely read.");
    const declared = response.headers.get("content-length");
    if (declared !== null && (!/^[0-9]+$/.test(declared) || Number(declared) > limit)) {
      await response.body?.cancel();
      throw invalid();
    }
    if (!response.body) throw invalid();
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) throw invalid();
        chunks.push(value);
      }
      const joined = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(joined));
    } catch (_) {
      await reader.cancel().catch(() => {});
      throw invalid();
    } finally {
      reader.releaseLock();
    }
  }

  function selectedRoot(value) {
    const path = string(value, 1024, "Choose a valid absolute folder path on this server.");
    if (!path.startsWith("/") || path.includes("\0")) {
      throw guidance("Choose a valid absolute folder path on this server.");
    }
    return path;
  }

  function peerAddress(value, message = "Enter a numeric IP address and port, such as 192.0.2.10:8787 or [2001:db8::10]:8787.") {
    const text = string(value, 128, message);
    if (text !== text.trim()) throw guidance(message);
    let port;
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/.exec(text);
    if (ipv4) {
      if (ipv4.slice(1, 5).some((part) => Number(part) > 255)) throw guidance(message);
      port = Number(ipv4[5]);
    } else {
      const ipv6 = /^\[([0-9a-f:.]+)\]:(\d{1,5})$/i.exec(text);
      if (!ipv6 || !ipv6[1].includes(":")) throw guidance(message);
      port = Number(ipv6[2]);
    }
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw guidance(message);
    return text;
  }

  function linkPolicy(value) {
    const policy = object(value, "Choose the deletion options for this one-way link. An older saved invitation must be discarded and created again.");
    if (Object.keys(policy).length !== 2
      || typeof policy.propagateSourceDeletions !== "boolean"
      || typeof policy.restoreLocalDeletions !== "boolean") {
      throw guidance("The deletion options are invalid. No request was sent.");
    }
    return Object.freeze({
      propagateSourceDeletions: policy.propagateSourceDeletions,
      restoreLocalDeletions: policy.restoreLocalDeletions,
    });
  }

  function cadence(value) {
    if (value === undefined) return Object.freeze({ mode: "continuous" });
    const selected = object(value, "Choose when this link runs.");
    if (selected.mode === "scheduled") {
      exactKeys(selected, ["mode", "intervalMinutes"], "Choose a valid scheduled interval.");
      if (!Number.isSafeInteger(selected.intervalMinutes)
        || selected.intervalMinutes < 15 || selected.intervalMinutes > 525600) {
        throw guidance("Choose a scheduled interval from 15 minutes to one year.");
      }
      return Object.freeze({ mode: "scheduled", intervalMinutes: selected.intervalMinutes });
    }
    if ((selected.mode === "manual" || selected.mode === "continuous")
      && Object.keys(selected).length === 1) return Object.freeze({ mode: selected.mode });
    throw guidance("Choose Manual, Scheduled, or Continuous.");
  }

  function androidConditions(value) {
    if (value === undefined) return Object.freeze({ wifiOnly: false, chargingOnly: false });
    const conditions = object(value, "Choose valid Android transfer conditions.");
    exactKeys(conditions, ["wifiOnly", "chargingOnly"], "Choose valid Android transfer conditions.");
    if (typeof conditions.wifiOnly !== "boolean" || typeof conditions.chargingOnly !== "boolean") {
      throw guidance("Choose valid Android transfer conditions.");
    }
    return Object.freeze({ wifiOnly: conditions.wifiOnly, chargingOnly: conditions.chargingOnly });
  }

  function folderLinkSettings(value) {
    const settings = object(value, "This server returned invalid link settings.");
    const keys = Object.keys(settings);
    if (!(keys.length === 2 && ["deletionPolicy", "paused"].every((key) => Object.hasOwn(settings, key)))
      && !(keys.length === 4 && ["deletionPolicy", "paused", "cadence", "androidConditions"]
        .every((key) => Object.hasOwn(settings, key)))) {
      throw guidance("This server returned invalid link settings.");
    }
    if (typeof settings.paused !== "boolean") throw guidance("This server returned invalid link settings.");
    return Object.freeze({
      deletionPolicy: linkPolicy(settings.deletionPolicy),
      paused: settings.paused,
      cadence: cadence(settings.cadence),
      androidConditions: androidConditions(settings.androidConditions),
    });
  }

  function linkSettingsRequest(value, folderId) {
    const request = object(value, "This server returned an invalid link-settings request.");
    exactKeys(request, ["folderId", "sourceId", "requesterId", "changeId", "expectedRevision", "settings"],
      "This server returned an invalid link-settings request.");
    const decoded = Object.freeze({
      folderId: uuid(request.folderId),
      sourceId: uuid(request.sourceId, "This server returned an invalid link-settings source."),
      requesterId: uuid(request.requesterId, "This server returned an invalid link-settings requester."),
      changeId: uuid(request.changeId, "This server returned an invalid link-settings change."),
      expectedRevision: unsigned(request.expectedRevision, "This server returned an invalid link-settings revision."),
      settings: folderLinkSettings(request.settings),
    });
    if (decoded.folderId !== folderId) throw guidance("This server returned a link-settings request for another folder.");
    return decoded;
  }

  function linkSettingsState(value, folderId, policy) {
    const state = object(value, "This server returned invalid link settings.");
    const hasAcceptedAt = Object.hasOwn(state, "acceptedAtUnixMs");
    exactKeys(state, ["revision", "settings", "changeId", "changedBy", "confirmed", "pendingChange", "conflictedChange",
      ...(hasAcceptedAt ? ["acceptedAtUnixMs"] : [])],
      "This server returned invalid link settings.");
    const revision = unsigned(state.revision, "This server returned an invalid link-settings revision.");
    const acceptedAtUnixMs = hasAcceptedAt
      ? unsigned(state.acceptedAtUnixMs, "This server returned an invalid link-settings acceptance time.") : 0;
    const changeId = state.changeId === NIL_UUID ? NIL_UUID
      : uuid(state.changeId, "This server returned an invalid link-settings change.");
    const settings = folderLinkSettings(state.settings);
    const pendingChange = state.pendingChange === null ? null : linkSettingsRequest(state.pendingChange, folderId);
    const conflictedChange = state.conflictedChange === null ? null : linkSettingsRequest(state.conflictedChange, folderId);
    if (typeof state.confirmed !== "boolean"
      || (revision === 0) !== (changeId === NIL_UUID)
      || !state.confirmed && revision !== 0
      || pendingChange?.expectedRevision > revision
      || conflictedChange?.expectedRevision > revision
      || JSON.stringify(settings.deletionPolicy) !== JSON.stringify(policy)) {
      throw guidance("This server returned inconsistent link settings.");
    }
    return Object.freeze({
      revision,
      settings,
      changeId,
      changedBy: uuid(state.changedBy, "This server returned an invalid link-settings editor."),
      acceptedAtUnixMs,
      confirmed: state.confirmed,
      pendingChange,
      conflictedChange,
    });
  }

  function policyExplanation(policy) {
    if (policy === null) return "Legacy two-way folder: changes can flow in both directions.";
    return (policy.propagateSourceDeletions
      ? "Deleting at the source also deletes destination copies. "
      : "Deleting at the source leaves destination copies untouched. ")
      + (policy.restoreLocalDeletions
        ? "Files deleted at a destination are copied there again from the source."
        : "Files deleted at a destination stay deleted there, even after source edits.");
  }

  // The browser's own confirmation is the last thing read before files can be
  // removed, so it names what Covalent will delete, where, and what it never
  // touches. `purpose` is "create" for a new link and "change" for an existing one.
  function deletionConfirmation(policy, label, purpose) {
    const value = linkPolicy(policy);
    const name = typeof label === "string" && label.trim().length > 0 ? `“${label.trim()}”` : "this link";
    const question = purpose === "create"
      ? `Create ${name} with these deletion options?`
      : `Change the deletion options for ${name}?`;
    const sourceDeletions = value.propagateSourceDeletions
      ? "When a file is deleted from the source folder, Covalent also deletes its copy from every recipient’s destination folder. Those copies are removed from disk."
      : "When a file is deleted from the source folder, its destination copies are kept.";
    const destinationDeletions = value.restoreLocalDeletions
      ? "When a file is deleted from a destination folder, Covalent copies it there again from the source."
      : "When a file is deleted from a destination folder, it stays deleted there.";
    return [
      question,
      `• ${sourceDeletions}\n• ${destinationDeletions}`,
      "Files in the source folder are never deleted by these options. They apply to every recipient of this link.",
    ].join("\n\n");
  }

  function settingsExplanation(settings) {
    const value = folderLinkSettings(settings);
    const timing = value.cadence.mode === "manual" ? "Files are copied only when someone chooses Run Now."
      : value.cadence.mode === "continuous" ? "Changes are copied continuously."
        : `A run starts every ${value.cadence.intervalMinutes} minutes.`;
    const android = value.androidConditions.wifiOnly || value.androidConditions.chargingOnly
      ? ` Android devices wait for ${[
        value.androidConditions.wifiOnly ? "Wi-Fi" : null,
        value.androidConditions.chargingOnly ? "charging" : null,
      ].filter(Boolean).join(" and ")}.` : "";
    return `${policyExplanation(value.deletionPolicy)} ${timing}${android} ${value.paused ? "The whole link will be paused." : "The whole link will run."}`;
  }

  function offerBody(value) {
    const body = object(value, "This invitation is invalid.");
    const decoded = {
      peerId: uuid(body.peerId, "Choose a currently paired device."),
      folderId: uuid(body.folderId),
      label: string(body.label, 256, "Enter a link name up to 256 characters.").trim(),
      ...(Object.hasOwn(body, "selectedRoot") ? { selectedRoot: selectedRoot(body.selectedRoot) } : {}),
      linkPolicy: linkPolicy(body.linkPolicy),
    };
    if (Object.hasOwn(body, "cadence") || Object.hasOwn(body, "androidConditions")) {
      decoded.cadence = cadence(body.cadence);
      decoded.androidConditions = androidConditions(body.androidConditions);
    }
    return Object.freeze(decoded);
  }

  function linkRun(value) {
    if (value === null || value === undefined) return null;
    const run = object(value, "This server returned invalid link run status.");
    exactKeys(run, ["generation", "stateRevision", "settingsRevision", "phase", "startedAtUnixMs",
      "deadlineUnixMs", "endedAtUnixMs", "nextDueAtUnixMs", "pendingRequest", "rejectedRequest", "destinations"],
    "This server returned invalid link run status.");
    const optionalTime = (time) => {
      if (time === null) return null;
      const decoded = unsigned(time, "This server returned an invalid link run time.");
      if (decoded === 0) throw guidance("This server returned an invalid link run time.");
      return decoded;
    };
    if (!(run.phase === null || RUN_PHASES.has(run.phase))) {
      throw guidance("This server returned invalid link run status.");
    }
    const pendingRequest = run.pendingRequest === null ? null : (() => {
      const request = object(run.pendingRequest, "This server returned an invalid pending run request.");
      exactKeys(request, ["requestId", "requesterId"], "This server returned an invalid pending run request.");
      const requestId = uuid(request.requestId);
      if (requestId === NIL_UUID) throw guidance("This server returned an invalid pending run request.");
      return Object.freeze({ requestId, requesterId: uuid(request.requesterId) });
    })();
    const rejectedRequest = run.rejectedRequest === null ? null : (() => {
      const request = object(run.rejectedRequest, "This server returned an invalid rejected run request.");
      exactKeys(request, ["requesterId", "requestId", "reason"], "This server returned an invalid rejected run request.");
      if (!["generationChanged", "settingsChanged"].includes(request.reason)) {
        throw guidance("This server returned an invalid rejected run request.");
      }
      const requestId = uuid(request.requestId);
      if (requestId === NIL_UUID) throw guidance("This server returned an invalid rejected run request.");
      return Object.freeze({ requesterId: uuid(request.requesterId), requestId, reason: request.reason });
    })();
    const destinations = boundedArray(run.destinations, "This server returned too many run destinations.").map((entry) => {
      const destination = object(entry, "This server returned invalid destination run status.");
      exactKeys(destination, ["peerId", "result", "endedAtUnixMs"], "This server returned invalid destination run status.");
      if (!RUN_RESULTS.has(destination.result)) throw guidance("This server returned invalid destination run status.");
      return Object.freeze({
        peerId: uuid(destination.peerId), result: destination.result, endedAtUnixMs: optionalTime(destination.endedAtUnixMs),
      });
    });
    return Object.freeze({
      generation: unsigned(run.generation, "This server returned an invalid link run generation."),
      stateRevision: unsigned(run.stateRevision, "This server returned an invalid link run state."),
      settingsRevision: unsigned(run.settingsRevision, "This server returned an invalid link run settings state."),
      phase: run.phase,
      startedAtUnixMs: optionalTime(run.startedAtUnixMs),
      deadlineUnixMs: optionalTime(run.deadlineUnixMs),
      endedAtUnixMs: optionalTime(run.endedAtUnixMs),
      nextDueAtUnixMs: optionalTime(run.nextDueAtUnixMs),
      pendingRequest,
      rejectedRequest,
      destinations: Object.freeze(destinations),
    });
  }

  function endpointRoster(value) {
    if (value === undefined || value === null) return null;
    const message = "This server returned an invalid recipient list.";
    const roster = object(value, message);
    const endpoint = (value) => {
      const item = object(value, message);
      return Object.freeze({ deviceId: uuid(item.deviceId, message), displayName: string(item.displayName, 120, message) });
    };
    const source = endpoint(roster.source);
    const destinations = boundedArray(roster.destinations, message).map(endpoint);
    if (destinations.length === 0 || destinations.length > 128 || roster.revision === 0) throw guidance(message);
    const ids = new Set([source.deviceId]);
    for (const destination of destinations) {
      if (ids.has(destination.deviceId)) throw guidance(message);
      ids.add(destination.deviceId);
    }
    return Object.freeze({
      revision: unsigned(roster.revision, message),
      label: string(roster.label, 256, message),
      source,
      destinations: Object.freeze(destinations),
    });
  }

  function requireStatus(value) {
    const status = object(value, "This server returned an invalid folder status.");
    const connectionFreshness = Object.prototype.hasOwnProperty.call(status, "connectionFreshness")
      ? status.connectionFreshness : "neverObserved";
    if (status.schemaVersion !== 1 || !AVAILABILITY.has(status.availability)
      || !LIFECYCLES.has(status.lifecycle) || !FRESHNESS.has(status.healthFreshness)
      || !FRESHNESS.has(connectionFreshness)
      || !(status.issue === null || ISSUES.has(status.issue))) {
      throw guidance("This server returned a folder status this console cannot safely read.");
    }
    const peers = boundedArray(status.peers, "This server returned too many paired devices.").map((value) => {
      const peer = object(value, "This server returned an invalid paired device.");
      return Object.freeze({
        peerId: uuid(peer.peerId, "This server returned an invalid paired device."),
        displayName: string(peer.displayName, 120, "This server returned an invalid paired-device name."),
        // Address was added to schema v1 after the first clients shipped.
        address: Object.hasOwn(peer, "address")
          ? peerAddress(peer.address, "This server returned an invalid paired-device address.")
          : null,
      });
    });
    const shares = boundedArray(status.shares, "This server returned too many links.").map((value) => {
      const share = object(value, "This server returned an invalid link.");
      const peerConnection = Object.prototype.hasOwnProperty.call(share, "peerConnection")
        ? share.peerConnection : "unknown";
      const superseded = Object.hasOwn(share, "supersededOfferIds") ? share.supersededOfferIds : [];
      const remoteRemovalPending = Object.hasOwn(share, "remoteRemovalPending") ? share.remoteRemovalPending : false;
      const pairingUpgradeRequired = Object.hasOwn(share, "pairingUpgradeRequired") ? share.pairingUpgradeRequired : false;
      if (!Array.isArray(superseded) || superseded.length > 128) {
        throw guidance("This server returned invalid replacement invitations.");
      }
      if (!Object.hasOwn(share, "linkPolicy") || !Object.hasOwn(share, "linkSettings")
        || !PHASES.has(share.phase) || !CONNECTION_STATES.has(peerConnection)
        || typeof share.incoming !== "boolean"
        || typeof share.expired !== "boolean"
        || typeof pairingUpgradeRequired !== "boolean"
        || typeof remoteRemovalPending !== "boolean" || remoteRemovalPending && share.phase !== "removed"
        || !(share.expiresAtUnixMs === null || share.expiresAtUnixMs === undefined
          || Number.isSafeInteger(share.expiresAtUnixMs) && share.expiresAtUnixMs >= 0)) {
        throw guidance("This server returned an invalid link state.");
      }
      const policy = share.linkPolicy === null ? null : linkPolicy(share.linkPolicy);
      const settings = share.linkSettings === null ? null
        : linkSettingsState(share.linkSettings, uuid(share.folderId), policy);
      const run = linkRun(share.linkRun);
      if ((policy === null) !== (settings === null)) {
        throw guidance("This server returned inconsistent one-way link settings.");
      }
      return Object.freeze({
        offerId: uuid(share.offerId),
        folderId: uuid(share.folderId),
        label: string(share.label, 256, "This server returned an invalid link name."),
        peerId: uuid(share.peerId, "This server returned an invalid paired device."),
        incoming: share.incoming,
        linkPolicy: policy,
        linkSettings: settings,
        linkRun: run,
        endpointRoster: endpointRoster(share.endpointRoster),
        phase: share.phase,
        expiresAtUnixMs: share.expiresAtUnixMs ?? null,
        // The server owns expiry. Browser clock arithmetic must never override it.
        expired: share.expired,
        peerConnection,
        remoteRemovalPending,
        pairingUpgradeRequired,
        supersededOfferIds: Object.freeze(superseded.map((id) => uuid(id))),
      });
    });
    const retainedOfferIds = new Set(shares.map((share) => share.offerId));
    if (retainedOfferIds.size !== shares.length) throw guidance("This server returned duplicate invitations.");
    for (const share of shares) {
      for (const oldId of share.supersededOfferIds) {
        if (oldId === "00000000-0000-0000-0000-000000000000" || retainedOfferIds.has(oldId)) {
          throw guidance("This server returned ambiguous replacement invitations.");
        }
        retainedOfferIds.add(oldId);
      }
    }
    const links = new Map();
    for (const share of shares.filter((item) => item.linkSettings !== null && item.phase !== "removed")) {
      const encoded = JSON.stringify([share.label, share.linkPolicy, share.linkSettings, share.linkRun, share.endpointRoster]);
      if (links.has(share.folderId) && links.get(share.folderId) !== encoded) {
        throw guidance("This server returned different settings for members of one link.");
      }
      links.set(share.folderId, encoded);
    }
    const folders = boundedArray(status.folders, "This server returned too many folder health records.").map((value) => {
      const folder = object(value, "This server returned invalid folder health.");
      if (!HEALTH_STATES.has(folder.state) || typeof folder.statusError !== "boolean"
        || typeof folder.watchError !== "boolean") {
        throw guidance("This server returned invalid folder health.");
      }
      return Object.freeze({
        folderId: uuid(folder.folderId),
        state: folder.state,
        remainingFiles: unsigned(folder.remainingFiles, "This server returned invalid folder health."),
        remainingBytes: unsigned(folder.remainingBytes, "This server returned invalid folder health."),
        scanPullErrorCount: unsigned(folder.scanPullErrorCount, "This server returned invalid folder health."),
        reportedErrorRows: unsigned(folder.reportedErrorRows, "This server returned invalid folder health."),
        statusError: folder.statusError,
        watchError: folder.watchError,
      });
    });
    return Object.freeze({
      schemaVersion: 1,
      availability: status.availability,
      lifecycle: status.lifecycle,
      issue: status.issue,
      healthFreshness: status.healthFreshness,
      connectionFreshness,
      peers: Object.freeze(peers),
      shares: Object.freeze(shares),
      folders: Object.freeze(folders),
    });
  }

  function validateLocalLinkSettings(status, localDeviceId) {
    for (const share of status.shares) {
      const state = share.linkSettings;
      const sourceId = share.incoming ? share.peerId : localDeviceId;
      if (share.endpointRoster !== null && share.endpointRoster.source.deviceId !== sourceId) {
        throw guidance("This server returned a recipient list for another source.");
      }
      if (state === null) continue;
      if (!share.incoming && !state.confirmed) {
        throw guidance("This server returned unconfirmed source link settings.");
      }
      for (const request of [state.pendingChange, state.conflictedChange].filter(Boolean)) {
        if (!share.incoming || request.sourceId !== sourceId || request.requesterId !== localDeviceId) {
          throw guidance("This server returned a link-settings request for another member.");
        }
      }
    }
    return status;
  }

  function requestFromState(request) {
    return Object.freeze({
      folderId: request.folderId,
      changeId: request.changeId,
      expectedRevision: request.expectedRevision,
      settings: request.settings,
    });
  }

  function sameSettings(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  function mutationResponse(value) {
    const response = object(value, "This server returned an invalid folder change result.");
    if (response.schemaVersion !== 1 || !LIFECYCLES.has(response.lifecycle)
      || !(response.issue === null || ISSUES.has(response.issue))
      || !(response.offerId === null || response.offerId === undefined || UUID.test(response.offerId))) {
      throw guidance("This server returned a folder change result this console cannot safely read.");
    }
    return Object.freeze({
      schemaVersion: 1,
      offerId: response.offerId == null ? null : response.offerId.toLowerCase(),
      lifecycle: response.lifecycle,
      issue: response.issue,
    });
  }

  function idleBatchView(share) {
    const settings = share.linkSettings;
    const run = share.linkRun;
    if (share.phase !== "ready" || !settings?.confirmed || settings.settings.paused
      || (settings.settings.cadence?.mode ?? "continuous") === "continuous" || run == null
      || run.phase === "preparing") return null;
    if (run.phase === "running" || (run.phase === "incomplete" && run.pendingRequest === null)) {
      // An incoming link reports only the local result. Its worker can finish first.
      const destination = share.incoming
        ? (run.destinations.length === 1 ? run.destinations[0] : null)
        : run.destinations.find((item) => item.peerId === share.peerId);
      if (run.phase === "running" && (!destination || destination.result === "pending")) return null;
      return destination?.result === "succeeded"
        ? Object.freeze({ kind: "ready", text: "Completed" })
        : Object.freeze({ kind: "attention", text: "Transfer incomplete. Check transfer details." });
    }
    if (run.pendingRequest !== null) return Object.freeze({ kind: "waiting", text: "Run requested. Waiting for the source." });
    if (run.phase === "succeeded") return Object.freeze({ kind: "ready", text: "Last sync complete" });
    if (["interrupted", "cancelled"].includes(run.phase)) {
      return Object.freeze({ kind: "attention", text: "The last run did not finish. Check each recipient below." });
    }
    return settings.settings.cadence.mode === "manual"
      ? Object.freeze({ kind: "ready", text: "Ready for Run Now" })
      : Object.freeze({ kind: "waiting", text: "Waiting for schedule" });
  }

  function shareRecipients(status, members, localDeviceId, ownName) {
    const share = members.find((member) => member.phase !== "removed") ?? members[0];
    const name = (member) => member.incoming ? (ownName || "This server")
      : status.peers.find((peer) => peer.peerId === member.peerId)?.displayName ?? "Paired device unavailable";
    const rows = (share.endpointRoster?.destinations ?? []).map((destination) => {
      const member = members.find((item) => share.incoming
        ? item.incoming && destination.deviceId === localDeviceId
        : !item.incoming && item.peerId === destination.deviceId) ?? null;
      return { key: destination.deviceId, displayName: destination.displayName, member };
    });
    // Keep local invitations and pending removals visible even before roster propagation.
    for (const member of members) {
      if (!rows.some((row) => row.member === member)) {
        rows.push({ key: member.offerId, displayName: name(member), member });
      }
    }
    return rows;
  }

  function groupShares(shares) {
    const groups = new Map();
    for (const share of shares) {
      if (!groups.has(share.folderId)) groups.set(share.folderId, []);
      groups.get(share.folderId).push(share);
    }
    return Array.from(groups.values());
  }

  function statusSummary(status) {
    if (status.availability !== "available") {
      if (status.issue === "folderAccess") {
        return Object.freeze({ kind: "offline", text: "Folder sync is offline because this server cannot access a saved folder." });
      }
      return Object.freeze({ kind: "offline", text: "Folder sync is offline on this server." });
    }
    if (status.lifecycle === "initialScanning") {
      return Object.freeze({ kind: "checking", text: "Checking local folder contents before sync starts." });
    }
    if (status.issue === "journal") {
      return Object.freeze({ kind: "attention", text: "Covalent can’t verify the saved sync state. Check that the original folder is mounted and accessible, then retry." });
    }
    if (status.lifecycle === "needsAttention" || status.issue !== null) {
      const text = status.issue === "initialScan"
        ? "The first check of the folder did not finish. Try folder sync again before copying starts."
        : "Folder sync needs attention before it can continue.";
      return Object.freeze({ kind: "attention", text });
    }
    if (status.lifecycle !== "running") {
      const links = status.shares.filter((share) => share.phase !== "removed");
      if (status.lifecycle === "stopped" && links.length > 0 && links.every(idleBatchView)) {
        return Object.freeze({ kind: "ready", text: "No transfer is running. Each link shows its next action below." });
      }
      return Object.freeze({ kind: "offline", text: "Folder sync is stopped on this server." });
    }
    if (status.healthFreshness !== "fresh") {
      return Object.freeze({ kind: "unknown", text: "Folder sync is running. The folders have not been checked yet." });
    }
    return Object.freeze({ kind: "ready", text: "Folder sync is running and the folders were checked recently." });
  }

  function shareView(status, share) {
    if (share.phase === "removed") return Object.freeze({
      kind: "removed", text: share.remoteRemovalPending
        ? "Stopped here. Waiting for the other device to confirm removal. Files stay on both devices."
        : "Removed from this link. Files stay on both devices.",
    });
    if (share.pairingUpgradeRequired) return Object.freeze({ kind: "attention", text: "Pairing needs an update before this connection can transfer. Files stay on both devices." });
    if (share.expired) return Object.freeze({ kind: "expired", text: "Invitation expired" });
    if (share.phase === "paused") return Object.freeze({ kind: "paused", text: "Paused" });
    if (status.lifecycle === "initialScanning") return Object.freeze({ kind: "checking", text: "Checking folder" });
    if (status.lifecycle === "needsAttention" || status.issue !== null) {
      return Object.freeze({ kind: "attention", text: "Needs attention" });
    }
    if (share.phase === "offered" || share.phase === "awaitingCommit") {
      return Object.freeze({ kind: "waiting", text: share.incoming ? "Waiting for you to accept" : "Waiting for other device" });
    }
    if (status.availability !== "available") return Object.freeze({ kind: "offline", text: "Folder sync offline" });
    const peer = status.peers.find((item) => item.peerId === share.peerId);
    const peerName = peer?.displayName ?? "other device";
    const health = status.folders.find((item) => item.folderId === share.folderId);
    if (status.healthFreshness === "fresh" && health
      && (health.statusError || health.watchError || health.scanPullErrorCount > 0
      || health.reportedErrorRows > 0 || health.state === "error")) {
      return Object.freeze({ kind: "attention", text: "Needs attention" });
    }
    const batchView = idleBatchView(share);
    if (batchView !== null) return batchView;
    if (status.lifecycle !== "running") return Object.freeze({ kind: "offline", text: "Folder sync offline" });
    if (status.healthFreshness === "fresh" && health
      && (health.state === "starting" || health.state === "scanning" || health.state === "scan-waiting")) {
      return Object.freeze({ kind: "checking", text: "Checking folder" });
    }
    if (status.healthFreshness === "fresh" && health
      && (health.state === "syncing" || health.state === "sync-waiting" || health.state === "sync-preparing"
      || share.linkPolicy == null && (health.remainingFiles > 0 || health.remainingBytes > 0))) {
      return Object.freeze({ kind: "syncing", text: "Syncing" });
    }
    if (share.linkRun?.phase === "preparing") return Object.freeze({ kind: "checking", text: "Checking folder" });
    if (share.linkRun?.phase === "running") {
      if (!share.incoming && share.linkRun.destinations.some((item) => item.peerId === share.peerId && item.result === "pending")) {
        return Object.freeze({ kind: "waiting", text: "Awaiting completion" });
      }
      return Object.freeze({ kind: "syncing", text: "Syncing" });
    }
    if (status.connectionFreshness === "fresh" && share.peerConnection === "paused") {
      return Object.freeze({ kind: "paused", text: "Paused" });
    }
    if (status.connectionFreshness === "fresh" && share.peerConnection === "disconnected") {
      return Object.freeze({ kind: "waiting", text: `Waiting for ${peerName}` });
    }
    if (status.connectionFreshness === "fresh" && share.peerConnection === "connected") {
      return Object.freeze({ kind: "ready", text: `Connected to ${peerName}` });
    }
    return Object.freeze({ kind: "unknown", text: "Connection status unknown" });
  }

  // Why a run failed on this device, from GET /api/v1/sync/run-failures. The
  // route is optional (older servers answer 404) and only ever explains this
  // device's own attempts, so anything it cannot read is dropped rather than
  // reported: the page then shows "Failed" alone, as it always has. The
  // server's own sentence is not kept. The console words each cause itself, in
  // the same terms as the rest of the page.
  const RUN_FAILURE_ROLES = new Set(["destination", "source"]);

  function runFailures(value) {
    const failures = new Map();
    if (value === null || typeof value !== "object" || Array.isArray(value)
      || value.schemaVersion !== 1 || !Array.isArray(value.failures)) return failures;
    for (const entry of value.failures.slice(0, MAX_COLLECTION)) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)
        || typeof entry.folderId !== "string" || !UUID.test(entry.folderId)
        || !Number.isSafeInteger(entry.generation) || entry.generation < 1
        || !RUN_FAILURE_ROLES.has(entry.role)
        || typeof entry.code !== "string" || entry.code.length > 64) continue;
      const folder = entry.folderId.toLowerCase();
      failures.set(folder, Object.freeze({ folderId: folder, generation: entry.generation, role: entry.role, code: entry.code }));
    }
    return failures;
  }

  // [what happened and what to do, whether running the link again is the fix]
  const RUN_FAILURE_CAUSES = Object.freeze({
    noSpace: ["This server ran out of storage space for the copy. Free up space on it.", true],
    permissionDenied: ["Covalent couldn't read or write some files or folders. Check the folder permissions on both devices. On Docker or Unraid, the container's user needs write access to the mounted folder.", true],
    readOnly: ["The destination folder on this server is read-only. Make it writable (on Docker, check that it isn't mounted read-only) or choose another folder.", true],
    integrityMismatch: ["A copied file didn't match the source. If this happens again, check this server's disk.", true],
    notFound: ["A file or folder went missing during the copy. Check that the source and destination folders still exist.", true],
    network: ["The connection between the devices dropped or couldn't be made. Check that both devices are online and can reach each other.", true],
    timeout: ["The other device took too long to respond. Check the connection between the devices.", true],
    sourceChanged: ["Files at the source changed while they were being copied. Nothing needs fixing: the next run copies the new versions.", false],
    folderUnavailable: ["This server couldn't open the link's folder. Reconnect its drive or mount, or choose the folder again.", true],
    recoveryRequired: ["An earlier copy on this server was interrupted and has to be resolved before Covalent copies more. This server's log has the details.", false],
    workerUnavailable: ["Covalent's transfer engine on this server couldn't start, or it stopped. Restart Covalent on this server.", true],
    unknown: ["The copy failed and Covalent couldn't tell why. This server's log has the details.", true],
  });

  // A code this console does not know yet reads as `unknown`. Continuous links
  // have no Run Now, so they get the cause and its fix without a retry step.
  function runFailureCopy(code, cadenceMode) {
    const [cause, retry] = Object.hasOwn(RUN_FAILURE_CAUSES, code) ? RUN_FAILURE_CAUSES[code] : RUN_FAILURE_CAUSES.unknown;
    if (!retry || cadenceMode === "continuous") return cause;
    return `${cause} ${cadenceMode === "scheduled" ? "Then choose Run Now, or wait for the next scheduled run." : "Then choose Run Now."}`;
  }

  function storageKey(deviceId) {
    return `${STORAGE_PREFIX}${uuid(deviceId, "The server identity is invalid.")}`;
  }

  function settingsStorageKey(deviceId) {
    return `${SETTINGS_STORAGE_PREFIX}${uuid(deviceId, "The server identity is invalid.")}`;
  }

  function runStorageKey(deviceId) {
    return `${RUN_STORAGE_PREFIX}${uuid(deviceId, "The server identity is invalid.")}`;
  }

  function lazySessionStorage(scope) {
    if (scope === null || (typeof scope !== "object" && typeof scope !== "function")) {
      throw new TypeError("session storage scope is required");
    }
    // Reading Window.sessionStorage can itself throw when browser storage is
    // disabled. Defer that getter until a folder receipt operation so the
    // rest of the console can still initialize and make unrelated requests.
    return Object.freeze({
      getItem(key) { return scope.sessionStorage.getItem(key); },
      setItem(key, value) { scope.sessionStorage.setItem(key, value); },
      removeItem(key) { scope.sessionStorage.removeItem(key); },
    });
  }

  function pendingRecord(deviceId, body) {
    return Object.freeze({ schemaVersion: 1, deviceId: uuid(deviceId), body: offerBody(body) });
  }

  function savePending(storage, deviceId, body) {
    const key = storageKey(deviceId);
    const encoded = JSON.stringify(pendingRecord(deviceId, body));
    if (encoded.length > MAX_STORAGE_BYTES) throw guidance("This invitation is too large to save safely.");
    try {
      storage.setItem(key, encoded);
      if (storage.getItem(key) !== encoded) throw new Error("storage did not retain exact value");
    } catch (_) {
      throw guidance("This browser could not save the invitation, so no request was sent.");
    }
    return JSON.parse(encoded).body;
  }

  function loadPending(storage, deviceId) {
    let encoded;
    try { encoded = storage.getItem(storageKey(deviceId)); }
    catch (_) { throw guidance("This browser could not read its saved invitation. No request was sent."); }
    if (encoded === null) return null;
    if (encoded.length > MAX_STORAGE_BYTES) throw guidance("The saved invitation is invalid. No request was sent.");
    let decoded;
    try { decoded = JSON.parse(encoded); }
    catch (_) { throw guidance("The saved invitation is invalid. No request was sent."); }
    const record = object(decoded, "The saved invitation is invalid. No request was sent.");
    if (Object.keys(record).length !== 3 || !["schemaVersion", "deviceId", "body"].every((key) => Object.hasOwn(record, key))
      || record.schemaVersion !== 1 || uuid(record.deviceId) !== uuid(deviceId)) {
      throw guidance("The saved invitation belongs to a different server. No request was sent.");
    }
    return offerBody(record.body);
  }

  function clearPending(storage, deviceId) {
    const key = storageKey(deviceId);
    try {
      storage.removeItem(key);
      if (storage.getItem(key) !== null) throw new Error("storage did not clear value");
    } catch (_) {
      throw guidance("This server accepted the invitation, but the browser could not clear its saved copy. Send the same saved invitation again before creating another one.");
    }
  }

  function settingsBody(value) {
    const body = object(value, "This settings change is invalid.");
    exactKeys(body, ["folderId", "changeId", "expectedRevision", "settings"],
      "This settings change is invalid.");
    return Object.freeze({
      folderId: uuid(body.folderId),
      changeId: uuid(body.changeId, "This settings change has an invalid identifier."),
      expectedRevision: unsigned(body.expectedRevision, "This settings change is based on invalid settings."),
      settings: folderLinkSettings(body.settings),
    });
  }

  function savePendingSettings(storage, deviceId, body) {
    const key = settingsStorageKey(deviceId);
    const record = { schemaVersion: 1, deviceId: uuid(deviceId), body: settingsBody(body) };
    const encoded = JSON.stringify(record);
    if (encoded.length > MAX_STORAGE_BYTES) throw guidance("This settings change is too large to save safely.");
    try {
      storage.setItem(key, encoded);
      if (storage.getItem(key) !== encoded) throw new Error("storage did not retain exact value");
    } catch (_) {
      throw guidance("This browser could not save the settings change, so no request was sent.");
    }
    return JSON.parse(encoded).body;
  }

  function loadPendingSettings(storage, deviceId) {
    let encoded;
    try { encoded = storage.getItem(settingsStorageKey(deviceId)); }
    catch (_) { throw guidance("This browser could not read its saved settings change. No request was sent."); }
    if (encoded === null) return null;
    if (encoded.length > MAX_STORAGE_BYTES) throw guidance("The saved settings change is invalid. No request was sent.");
    let decoded;
    try { decoded = JSON.parse(encoded); }
    catch (_) { throw guidance("The saved settings change is invalid. No request was sent."); }
    const record = object(decoded, "The saved settings change is invalid. No request was sent.");
    exactKeys(record, ["schemaVersion", "deviceId", "body"],
      "The saved settings change is invalid. No request was sent.");
    if (record.schemaVersion !== 1 || uuid(record.deviceId) !== uuid(deviceId)) {
      throw guidance("The saved settings change belongs to a different server. No request was sent.");
    }
    return settingsBody(record.body);
  }

  function clearPendingSettings(storage, deviceId) {
    const key = settingsStorageKey(deviceId);
    try {
      storage.removeItem(key);
      if (storage.getItem(key) !== null) throw new Error("storage did not clear value");
    } catch (_) {
      throw guidance("This server has the settings change, but the browser could not clear its saved copy.");
    }
  }

  function runBody(value) {
    const body = object(value, "This Run Now request is invalid.");
    exactKeys(body, ["folderId", "requestId", "expectedGeneration", "settingsRevision"],
      "This Run Now request is invalid.");
    const requestId = uuid(body.requestId, "This Run Now request has an invalid identifier.");
    if (requestId === NIL_UUID) throw guidance("This Run Now request has an invalid identifier.");
    return Object.freeze({
      folderId: uuid(body.folderId),
      requestId,
      expectedGeneration: unsigned(body.expectedGeneration, "This Run Now request is based on invalid link status."),
      settingsRevision: unsigned(body.settingsRevision, "This Run Now request is based on invalid settings."),
    });
  }

  function savePendingRun(storage, deviceId, body) {
    const key = runStorageKey(deviceId);
    const record = { schemaVersion: 1, deviceId: uuid(deviceId), body: runBody(body) };
    const encoded = JSON.stringify(record);
    if (encoded.length > MAX_STORAGE_BYTES) throw guidance("This Run Now request is too large to save safely.");
    try {
      storage.setItem(key, encoded);
      if (storage.getItem(key) !== encoded) throw new Error("storage did not retain exact value");
    } catch (_) {
      throw guidance("This browser could not save the Run Now request, so no request was sent.");
    }
    return JSON.parse(encoded).body;
  }

  function loadPendingRun(storage, deviceId) {
    let encoded;
    try { encoded = storage.getItem(runStorageKey(deviceId)); }
    catch (_) { throw guidance("This browser could not read its saved Run Now request. No request was sent."); }
    if (encoded === null) return null;
    if (encoded.length > MAX_STORAGE_BYTES) throw guidance("The saved Run Now request is invalid. No request was sent.");
    let decoded;
    try { decoded = JSON.parse(encoded); }
    catch (_) { throw guidance("The saved Run Now request is invalid. No request was sent."); }
    const record = object(decoded, "The saved Run Now request is invalid. No request was sent.");
    exactKeys(record, ["schemaVersion", "deviceId", "body"], "The saved Run Now request is invalid. No request was sent.");
    if (record.schemaVersion !== 1 || uuid(record.deviceId) !== uuid(deviceId)) {
      throw guidance("The saved Run Now request belongs to a different server. No request was sent.");
    }
    return runBody(record.body);
  }

  function clearPendingRun(storage, deviceId) {
    const key = runStorageKey(deviceId);
    try {
      storage.removeItem(key);
      if (storage.getItem(key) !== null) throw new Error("storage did not clear value");
    } catch (_) {
      throw guidance("This server accepted the Run Now request, but the browser could not clear its saved copy.");
    }
  }

  function coordinator(options) {
    if (!options || typeof options.api !== "function" || !options.storage) {
      throw new TypeError("folder coordinator requires api and session storage");
    }
    const onStatus = typeof options.onStatus === "function" ? options.onStatus : () => {};
    const onLockChange = typeof options.onLockChange === "function" ? options.onLockChange : () => {};
    const randomUuid = typeof options.randomUuid === "function" ? options.randomUuid
      : () => globalThis.crypto.randomUUID();
    let deviceId = null;
    let unlocked = false;
    let pollingEnabled = false;
    let mutationLocked = false;
    let generation = 0;
    let accessEpoch = 0;
    let currentStatus = null;
    let pendingAddressRefresh = null;

    function setAccess(value) {
      const next = object(value, "Folder access context is invalid.");
      const nextDeviceId = next.deviceId === null ? null : uuid(next.deviceId, "The server identity is invalid.");
      generation += 1;
      accessEpoch += 1;
      currentStatus = null;
      pendingAddressRefresh = null;
      deviceId = nextDeviceId;
      unlocked = next.unlocked === true && deviceId !== null;
    }

    function setPollingEnabled(enabled) {
      pollingEnabled = enabled === true;
      if (!pollingEnabled) generation += 1;
    }

    function requireMutationAvailable() {
      if (!unlocked || deviceId === null) throw guidance("Unlock this console before changing a link.");
      if (mutationLocked) throw guidance("Another change is still in progress.");
    }

    async function refresh() {
      if (!unlocked || !pollingEnabled || mutationLocked) return Object.freeze({ applied: false, status: null });
      const requestGeneration = ++generation;
      let response;
      try {
        response = await options.api("/api/v1/sync/status");
      } catch (error) {
        // Status can contend with an active run. Keep the last observation and
        // let the existing poll retry; mutation failures still propagate.
        if (error?.code !== "folder_sync_busy") throw error;
        return Object.freeze({
          applied: false,
          status: null,
          busy: requestGeneration === generation && unlocked && pollingEnabled && !mutationLocked,
        });
      }
      const decoded = validateLocalLinkSettings(requireStatus(response), deviceId);
      if (requestGeneration !== generation || !unlocked || !pollingEnabled || mutationLocked) {
        return Object.freeze({ applied: false, status: decoded });
      }
      currentStatus = decoded;
      if (pendingAddressRefresh
        && !decoded.peers.some((peer) => peer.peerId === pendingAddressRefresh.peerId)) {
        pendingAddressRefresh = null;
      }
      onStatus(decoded);
      return Object.freeze({ applied: true, status: decoded });
    }

    async function mutate(
      path,
      body,
      expectedDeviceId = deviceId,
      staleMessage = "This change finished for a previous server. Its result was not applied; refresh before continuing.",
      confirm = null,
    ) {
      requireMutationAvailable();
      if (expectedDeviceId === null || deviceId !== expectedDeviceId) {
        throw guidance("The server changed before this request started. Refresh before trying again.");
      }
      if (mutationLocked) throw guidance("Another change is still in progress.");
      mutationLocked = true;
      generation += 1;
      onLockChange(true);
      try {
        const result = mutationResponse(await options.api(path, { method: "POST", body: JSON.stringify(body) }));
        if (!unlocked || deviceId !== expectedDeviceId) {
          throw guidance(staleMessage);
        }
        if (confirm !== null) await confirm(result, expectedDeviceId);
        return result;
      } finally {
        mutationLocked = false;
        onLockChange(false);
      }
    }

    async function sendOffer(body) {
      if (!unlocked || deviceId === null) throw guidance("Unlock this console before creating a link.");
      const offerDeviceId = deviceId;
      const existing = loadPending(options.storage, offerDeviceId);
      const candidate = offerBody(body);
      if (existing !== null && JSON.stringify(existing) !== JSON.stringify(candidate)) {
        throw guidance("Send or discard the saved invitation before creating another one.");
      }
      const retained = existing ?? savePending(options.storage, offerDeviceId, candidate);
      const staleMessage = "This invitation finished for a previous server. Its exact retry copy was retained.";
      const result = await mutate("/api/v1/sync/folders", retained, offerDeviceId, staleMessage);
      if (!unlocked || deviceId !== offerDeviceId) {
        throw guidance("This invitation finished for a previous server. Its exact retry copy was retained.");
      }
      clearPending(options.storage, offerDeviceId);
      return result;
    }

    async function retryPendingOffer() {
      if (!unlocked || deviceId === null) throw guidance("Unlock this console before sending an invitation again.");
      const pending = loadPending(options.storage, deviceId);
      if (pending === null) throw guidance("There is no saved invitation to send again.");
      return sendOffer(pending);
    }

    async function accept(offerId, rootPath) {
      const id = uuid(offerId);
      const share = currentStatus?.shares.find((item) => item.offerId === id);
      if (!share || !share.incoming || share.phase !== "offered") {
        throw guidance("That invitation is no longer available. Refresh first.");
      }
      if (share.expired) throw guidance("That invitation has expired and cannot be accepted.");
      return mutate("/api/v1/sync/accept", { offerId: id, selectedRoot: selectedRoot(rootPath) });
    }

    async function renew(offerId) {
      const id = uuid(offerId);
      const share = currentStatus?.shares.find((item) => item.offerId === id);
      if (!share || share.incoming || !share.expired
        || !["offered", "paused"].includes(share.phase)) {
        throw guidance("Only an expired invitation you sent can be sent again. Refresh first.");
      }
      // Retrying the expired ID returns the same durable replacement. Keep any
      // unrelated new-folder draft intact, including after a lost response.
      const result = await mutate("/api/v1/sync/renew", { offerId: id });
      if (result.offerId === null || result.offerId === id) {
        throw guidance("This server did not identify the new invitation. Refresh before trying again.");
      }
      return result;
    }

    function pause(offerId, paused) {
      if (typeof paused !== "boolean") throw guidance("The pause request is invalid.");
      const id = uuid(offerId);
      const share = currentStatus?.shares.find((item) => item.offerId === id);
      if (!share) throw guidance("That link is no longer available. Refresh first.");
      if (share.linkSettings === null) return mutate("/api/v1/sync/pause", { offerId: id, paused });
      return requestLinkSettings(share.folderId, {
        deletionPolicy: share.linkSettings.settings.deletionPolicy,
        paused,
        cadence: share.linkSettings.settings.cadence,
        androidConditions: share.linkSettings.settings.androidConditions,
      });
    }

    function link(folderId) {
      const id = uuid(folderId);
      const shares = currentStatus?.shares.filter((item) => item.folderId === id
        && item.linkSettings !== null && item.phase !== "removed") ?? [];
      if (shares.length === 0) throw guidance("That one-way link is no longer available. Refresh first.");
      if (!shares[0].linkSettings.confirmed) {
        throw guidance("Wait for the source to confirm this link before changing its settings.");
      }
      return shares[0];
    }

    function settingsObservation(body) {
      const state = link(body.folderId).linkSettings;
      if (state.changeId === body.changeId && state.changedBy === deviceId
        && body.expectedRevision + 1 === state.revision && sameSettings(state.settings, body.settings)) return "applied";
      if (state.pendingChange && sameSettings(requestFromState(state.pendingChange), body)) return "pending";
      if (state.conflictedChange && sameSettings(requestFromState(state.conflictedChange), body)) return "conflict";
      if (state.revision !== body.expectedRevision) return "stale";
      return "unknown";
    }

    async function sendLinkSettings(body) {
      const retained = savePendingSettings(options.storage, deviceId, body);
      const observed = settingsObservation(retained);
      if (observed === "applied" || observed === "pending") {
        clearPendingSettings(options.storage, deviceId);
        return Object.freeze({ outcome: observed, mutation: null });
      }
      if (observed === "conflict" || observed === "stale") {
        if (observed === "conflict") clearPendingSettings(options.storage, deviceId);
        throw guidance("This saved settings change is outdated. Check the current settings before saving again.");
      }
      try {
        const mutation = await mutate("/api/v1/sync/settings", retained);
        clearPendingSettings(options.storage, deviceId);
        return Object.freeze({ outcome: "submitted", mutation });
      } catch (error) {
        throw guidance(error?.code === "link_settings_conflict"
          ? "Link settings changed on another device. Refresh, then check the current settings before saving again."
          : "The result of this settings change is uncertain. Send the same saved change again before making a different one.");
      }
    }

    function requestLinkSettings(folderId, settings) {
      requireMutationAvailable();
      const share = link(folderId);
      const candidate = folderLinkSettings(settings);
      const saved = loadPendingSettings(options.storage, deviceId);
      if (saved !== null) {
        if (saved.folderId !== share.folderId || !sameSettings(saved.settings, candidate)) {
          throw guidance("Send or discard the saved settings change before making a different one.");
        }
        return sendLinkSettings(saved);
      }
      const state = share.linkSettings;
      if (state.pendingChange !== null) {
        if (!sameSettings(state.pendingChange.settings, candidate)) {
          throw guidance("A settings change is already waiting for the source. Wait for it before making another change.");
        }
        return sendLinkSettings(requestFromState(state.pendingChange));
      }
      return sendLinkSettings({
        folderId: share.folderId,
        changeId: randomUuid(),
        expectedRevision: state.revision,
        settings: candidate,
      });
    }

    function updateLinkSettings(folderId, settings) {
      const share = link(folderId);
      return requestLinkSettings(share.folderId, settings);
    }

    function updateDeletionPolicy(folderId, policy) {
      const share = link(folderId);
      return updateLinkSettings(share.folderId, {
        ...share.linkSettings.settings,
        deletionPolicy: linkPolicy(policy),
      });
    }

    async function sendRunNow(body) {
      const expectedDeviceId = deviceId;
      const retained = savePendingRun(options.storage, expectedDeviceId, body);
      try {
        const mutation = await mutate(
          "/api/v1/sync/run",
          retained,
          expectedDeviceId,
          "This Run Now request finished for a previous server. Its exact retry copy was retained.",
        );
        clearPendingRun(options.storage, expectedDeviceId);
        return mutation;
      } catch (error) {
        if (["link_run_conflict", "link_run_pending"].includes(error?.code)) {
          clearPendingRun(options.storage, expectedDeviceId);
          throw guidance(error.code === "link_run_pending"
            ? "Another Run Now request is waiting for the source. Refresh before trying again."
            : "The link changed before Run Now started. Refresh, then choose Run Now again.");
        }
        throw guidance("The result of this Run Now is uncertain. Send the same saved request again before starting another run.");
      }
    }

    function runNow(folderId) {
      requireMutationAvailable();
      const share = link(folderId);
      const saved = loadPendingRun(options.storage, deviceId);
      if (saved !== null) {
        if (saved.folderId !== share.folderId) {
          throw guidance("Send or discard the saved Run Now request before running a different link.");
        }
        return sendRunNow(saved);
      }
      if (share.linkSettings.settings.paused) throw guidance("Resume this link before starting a run.");
      if (share.linkRun === null) throw guidance("Refresh this link before starting a run.");
      if (share.linkRun.pendingRequest !== null) {
        throw guidance("A Run Now request is already waiting for the source.");
      }
      if (["preparing", "running"].includes(share.linkRun.phase)) {
        throw guidance("This link is already running.");
      }
      return sendRunNow({
        folderId: share.folderId,
        requestId: randomUuid(),
        expectedGeneration: share.linkRun.generation,
        settingsRevision: share.linkSettings.revision,
      });
    }

    function retryPendingRun() {
      requireMutationAvailable();
      const saved = loadPendingRun(options.storage, deviceId);
      if (saved === null) throw guidance("There is no saved Run Now request to send again.");
      return sendRunNow(saved);
    }

    function discardPendingRun() {
      requireMutationAvailable();
      clearPendingRun(options.storage, deviceId);
    }

    function retryPendingLinkSettings() {
      requireMutationAvailable();
      const saved = loadPendingSettings(options.storage, deviceId);
      if (saved === null) throw guidance("There is no saved settings change to send again.");
      return sendLinkSettings(saved);
    }

    function discardPendingLinkSettings() {
      requireMutationAvailable();
      clearPendingSettings(options.storage, deviceId);
    }

    function remove(offerId) {
      return mutate("/api/v1/sync/remove", { offerId: uuid(offerId) });
    }

    function retryService() {
      return mutate("/api/v1/sync/retry", {});
    }

    async function sendPeerAddressRefresh(request) {
      const expectedDeviceId = deviceId;
      const expectedAccessEpoch = accessEpoch;
      const staleMessage = "Console access changed while this address update was running. Refresh before continuing.";
      try {
        const result = await mutate(
          "/api/v1/sync/peers/refresh-address",
          request,
          expectedDeviceId,
          staleMessage,
          async () => {
            if (accessEpoch !== expectedAccessEpoch) throw guidance(staleMessage);
            const decoded = validateLocalLinkSettings(requireStatus(await options.api("/api/v1/sync/status")), deviceId);
            if (!unlocked || deviceId !== expectedDeviceId || accessEpoch !== expectedAccessEpoch) {
              throw guidance(staleMessage);
            }
            currentStatus = decoded;
            onStatus(decoded);
            const peer = decoded.peers.find((item) => item.peerId === request.peerId);
            if (!peer || peer.address !== request.candidateAddress) {
              throw guidance("The address update finished, but the saved address is not confirmed yet. Try the same address again, or cancel it.");
            }
          },
        );
        if (accessEpoch !== expectedAccessEpoch) throw guidance(staleMessage);
        if (pendingAddressRefresh === request) pendingAddressRefresh = null;
        return result;
      } catch (error) {
        if (error?.code !== "peer_address_changed") throw error;
        if (accessEpoch !== expectedAccessEpoch) throw guidance(staleMessage);
        // The server authoritatively rejected the old-address comparison, so
        // this exact request is not ambiguous and must not be retried forever.
        if (pendingAddressRefresh === request) pendingAddressRefresh = null;
        currentStatus = null;
        const conflictGeneration = ++generation;
        try {
          const decoded = validateLocalLinkSettings(requireStatus(await options.api("/api/v1/sync/status")), deviceId);
          if (unlocked && deviceId === expectedDeviceId && accessEpoch === expectedAccessEpoch
            && generation === conflictGeneration && !mutationLocked) {
            currentStatus = decoded;
            onStatus(decoded);
          }
        } catch (_) {
          // Preserve the fixed conflict result below. A later normal poll can
          // reload the current address without exposing transport diagnostics.
        }
        if (accessEpoch !== expectedAccessEpoch) throw guidance(staleMessage);
        throw guidance("That paired device's saved address changed. Review its current address, then enter a new update.");
      }
    }

    function refreshPeerAddress(peerId, candidateAddress) {
      const id = uuid(peerId, "Choose a currently paired device.");
      const candidate = peerAddress(candidateAddress);
      if (pendingAddressRefresh !== null) {
        if (pendingAddressRefresh.peerId !== id
          || pendingAddressRefresh.candidateAddress !== candidate) {
          throw guidance("Try the saved address again, or cancel it, before entering a different address.");
        }
        return sendPeerAddressRefresh(pendingAddressRefresh);
      }
      const peer = currentStatus?.peers.find((item) => item.peerId === id);
      if (!peer) throw guidance("That paired device is no longer available. Refresh first.");
      if (peer.address === null) {
        throw guidance("This server version cannot safely update that paired device's address.");
      }
      if (peer.address === candidate) throw guidance("Enter a different address for this paired device.");
      requireMutationAvailable();
      pendingAddressRefresh = Object.freeze({
        peerId: id,
        expectedAddress: peer.address,
        candidateAddress: candidate,
      });
      return sendPeerAddressRefresh(pendingAddressRefresh);
    }

    function retryPeerAddressRefresh(peerId) {
      const id = uuid(peerId, "Choose a currently paired device.");
      if (pendingAddressRefresh === null || pendingAddressRefresh.peerId !== id) {
        throw guidance("There is no saved address update to try again for that device.");
      }
      return sendPeerAddressRefresh(pendingAddressRefresh);
    }

    function cancelPeerAddressRefresh(peerId) {
      const id = uuid(peerId, "Choose a currently paired device.");
      if (pendingAddressRefresh?.peerId === id) pendingAddressRefresh = null;
    }

    function discardPendingOffer() {
      if (!unlocked || deviceId === null) throw guidance("Unlock this console before discarding a saved invitation.");
      clearPending(options.storage, deviceId);
    }

    return Object.freeze({
      accept,
      current: () => currentStatus,
      discardPendingOffer,
      isMutationLocked: () => mutationLocked,
      loadPending: () => deviceId === null ? null : loadPending(options.storage, deviceId),
      pendingLinkSettings: () => deviceId === null ? null : loadPendingSettings(options.storage, deviceId),
      pendingRun: () => deviceId === null ? null : loadPendingRun(options.storage, deviceId),
      pause,
      pendingPeerAddressRefresh: () => pendingAddressRefresh,
      refresh,
      refreshPeerAddress,
      remove,
      renew,
      retryPendingOffer,
      retryPendingLinkSettings,
      retryPendingRun,
      retryPeerAddressRefresh,
      retryService,
      sendOffer,
      runNow,
      updateDeletionPolicy,
      updateLinkSettings,
      setAccess,
      setPollingEnabled,
      cancelPeerAddressRefresh,
      discardPendingLinkSettings,
      discardPendingRun,
    });
  }

  return Object.freeze({
    MAX_COLLECTION,
    MAX_RESPONSE_BYTES,
    coordinator,
    guidance,
    lazySessionStorage,
    offerBody,
    cadence,
    androidConditions,
    policyExplanation,
    deletionConfirmation,
    settingsExplanation,
    peerAddress,
    pending: Object.freeze({ clear: clearPending, load: loadPending, save: savePending, storageKey }),
    pendingSettings: Object.freeze({
      clear: clearPendingSettings,
      load: loadPendingSettings,
      save: savePendingSettings,
      storageKey: settingsStorageKey,
    }),
    pendingRun: Object.freeze({
      clear: clearPendingRun,
      load: loadPendingRun,
      save: savePendingRun,
      storageKey: runStorageKey,
    }),
    requireStatus,
    readJson,
    runFailureCopy,
    runFailures,
    shareView,
    statusSummary,
    groupShares,
    shareRecipients,
  });
});
