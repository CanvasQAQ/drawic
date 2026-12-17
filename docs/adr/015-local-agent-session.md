# ADR 015: Local Agent editing session

The renderer owns a synchronous editor session. Both UI operations and Agent edits publish the same immutable document history. The session checks the expected version and validates a candidate before publishing it in one synchronous call. History changes advance revision, including undo and redo. A project replacement invalidates receipts and replaces the session ID.

An optional stdio MCP adapter communicates with main over an OS-local authenticated endpoint. Main validates requests and sends only typed editing requests through preload to the active renderer. Main never holds a writable mirror of the document. The renderer keeps its offline sandbox. Closing the window or disabling the endpoint releases its connections.

Reads may inspect any page, including its electrical connectivity and optional ERC. Writes begin on the active page. A new or duplicated page becomes the target for the rest of that batch without changing the user's active page. Existing inactive pages are read-only sources for circuit copies. Device placement embeds required user definitions in the same edit. The bridge has no operation to save files, edit library definitions or delete pages.

Both preview and commit build and validate the entire candidate, then report changed objects, open ends and ERC differences. Preview publishes no history and consumes no request ID. Generated IDs are provisional until commit. Receipt replay reports the original result, even after undo. Agent undo requires the most recent committed Agent request ID, its unchanged revision and its originating active page. It cannot traverse other entries in shared history.

Device workspace Save and Undo belong to the active editor. Save in the device editor writes that device to the local library while preserving unrelated pending changes in memory. Save in the manager persists the entire library draft. Native Save-before-close must persist outstanding workspace edits and a dirty drawing before allowing close.

See [Local Agent editing](../LOCAL_AGENT.md) for setup, retry semantics and capability limits.
