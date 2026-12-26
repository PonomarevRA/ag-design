# Linked map and extension workspaces

Import `createLinkedMapWorkspace`, `createWorkspaceShell` and the shared stylesheet from `@ag-design/components`. The catalogue example uses a fictional map and registers dispatch alongside a core overview.

## Linked selection

Pass `items` with unique stable `id` and nonempty `label` values. Supply `mountMap({document, signal, select})` and `mountDetails({document, signal})`. Each factory returns an `element`, an `update({items, selectedId, selected})` method and optional `dispose`. The map calls `select(id)` when a marker is activated. Use snapshots as read-only inputs. Render missing coordinates in the inspector and leave those records accessible from the list.

`select(id)` returns true when the selection changes. A missing or repeated ID leaves state unchanged. Mount initializes the requested selection or the first item. `setItems` preserves the current ID when present, otherwise selects the first item or clears selection. Initial mount is silent. `onSelect` reports subsequent changes with origin `list`, `map`, `api` or `data`. The component keeps both adapters mounted across selection changes. Call `dispose` when unmounting the workspace.

## Extension registration

The host registers its core entry first, then calls `register({id, label, mount})` for each enabled workspace. Use a stable namespaced ID such as `fleet.dispatch`. Pass `show(id)` the initial workspace ID or the ID resolved by the host router. Mount returns a fresh, detached element from the shell document and optional `dispose`. Bind asynchronous work to the supplied signal. Store durable workspace state outside the mounted view and restore it in the next mount.

`register` returns an unregister function. Removing the active workspace attempts to open the first remaining one. A destination mount error leaves the existing workspace visible during a normal switch. The host can surface errors through `onError` and synchronize routing through `onChange`. Shell disposal aborts the active signal and releases the view. Authorization, dependencies, loading extensions and deep links belong to the host.

See the `workspace-extensions` section in the AG design book for layout and verification guidance.
