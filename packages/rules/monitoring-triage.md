# Triage dashboard

Lead with a signal the reader can act on and the freshness of the data behind it. Group each signal with the shortest route to its evidence. The Grafana profile allocates one row to the problem and freshness, and a second row to the corresponding diagnostic plots. It uses the dashboard's 24-column grid.

- Show a real zero when observations exist and no problem is measured. Show a separate textual state when measurements are stale, unavailable or absent.
- State what each time window represents. Detail links carry the current time range and relevant source or operation filters.
- Use the host palette and a textual label for status. Check focus, link names, contrast and long titles in the actual host theme and responsive layout.

`@ag-design/rules/monitoring-triage.json` exports the portable layout. Its `x`, `y`, `w` and `h` coordinates use grid cells. The consumer owns queries, dashboard and panel IDs, titles and link destinations.
