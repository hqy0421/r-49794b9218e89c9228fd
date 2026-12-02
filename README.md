# TrailKind

TrailKind is a small Expo app for planning and following accessible walks on a locally saved street network. The areas, field conditions and coordinates are synthetic. The app replays local metre-based fixes through the same projection and routing logic used by the location controls. It does not request device GPS permissions.

## Run

Use Node 22.14 or later.

```sh
npm install
npm run typecheck
npm test
npm run build
npm start
```

Scan the Expo QR code on a device with a matching SDK 54 client or start an emulator. `npm run web` runs the same screen in a browser. `npm run build` exports the web bundle to `dist`. Dependency installation uses the npm registry. After installation, the route tests need no service or network.

## Try a walk

1. Download Riverside from the sample catalogue. Select the Tram stop and Library with the Manual wheelchair profile. The initial route should show Platform walk, East ramp and Library walk, for 109 m; every grade interval is confirmed inside the wheelchair limits. Switch to Gentler slopes: East ramp is a confirmed grade block (6% > 4% uphill), and Meadow walk's measured 3% with ±1.5 pp error gives the interval 1.5–4.5%, which crosses the 4% uphill limit. No route is fully confirmed, so the app shows the Meadow bend / signal crossing candidate (via Meadow walk, Greenway and Library crossing, 173 m) in a separate amber risk panel with the interval, crossed limit and survey basis. Choose **Adopt this route** to start it, or **Do not use** to keep it dismissed. Selecting Library → Tram stop with Gentler slopes re-judges the reverse traversal: the same Meadow walk is a −3% downhill reading with interval −4.5…−1.5%, inside the 5% downhill limit, so the reverse route is confirmed. The **Grade confidence** card lists every segment in both permitted directions with its confirmed / uncertain / blocked verdict.
2. Select Work offline, return to Manual wheelchair, and start the walk. Pick Midpoint · East ramp in Location samples. Guidance should show the remaining half of East ramp toward Upper landing and then Library walk.
3. In Field closures, choose East ramp, enter a reason, select 15 min, and record it. The route stops at the current position and shows the closure reason. The map and route list give no reverse guidance. Use the Upper landing fix to verify a new legal start. Alternatively, stay at the midpoint and advance the clock 15 minutes so the closure expires and forward guidance resumes.
4. Return to the Tram stop fix with the closure still active to use the meadow detour. Withdraw the closure to restore the ramp route. End the walk, download Pine Grove after re-enabling the catalogue, and reopen both saved areas offline.

The source is embedded for repeatable download and connection-loss demonstrations. Work offline gates that source. Downloaded maps and field records are stored in AsyncStorage. The active walk and controlled clock reset when the app restarts, and stored closure windows continue to refer to the same synthetic clock timeline. The default clock is June 16, 2025 at 10:00 UTC.

## Routing contracts

- Grades are signed in the mapped forward direction and negate on permitted reverse arcs. Surface, signal, physical breaks and closures are hard restrictions. The shortest legal distance wins.
- Grade measurements carry an optional symmetric error (`slopeError`, percentage points; explicit `slopeLow`/`slopeHigh` intervals and common aliases are also accepted). An arc's measurement interval is transformed into travel-direction coordinates (negated and swapped on reverse). Against the profile's allowed signed interval `[-maxDownhill, +maxUphill]`: the whole interval inside the limits is `confirmed`; an interval that crosses or touches a limit is `uncertain`; an interval wholly beyond a limit is `blocked` (a hard grade block). Reverse arcs are always re-classified from the reversed grade with the profile's uphill/downhill limits.
- Planning is confidence-tiered. `planJourney` returns the shortest all-`confirmed` route as `confirmed`; only when none exists does it return the shortest tolerant candidate as `uncertain`, with per-leg risk evidence (`Route.risks`). The app never starts an uncertain route until the user explicitly adopts it; an adopted walk plans with the tolerant graph across relocations. `plan` keeps the original single-result contract and annotates the returned `Route` with `confidence` and `risks`; `Leg.grade` carries the `GradeVerdict`.
- Field closures have half-open windows, begin inclusive and end exclusive. The baseline evaluates the whole route at the current clock reading and recomputes on location, profile and observation changes.
- A fix can locate a junction, a fraction inside a segment, or an unconfirmed position. Interior starts can only use legally traversable remaining portions, including direction restrictions. Full closures at the current segment suspend directions until there is a valid position or the closure ends.
- Saved areas are self-contained. Observations are attached to a particular area revision and segment ID. Field records survive region removal.
